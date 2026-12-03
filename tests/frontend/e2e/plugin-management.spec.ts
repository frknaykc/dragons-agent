import { test, expect, _electron as electron, type Page } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { execFile } from "node:child_process";
import { createServer } from "node:http";
import { mkdir, mkdtemp, readFile, readdir, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";
import type { PluginManagementResult } from "../../../src/plugin-management-contracts.js";
import { ElectronEnvironment } from "./electron-environment.js";

type Inspection = Extract<PluginManagementResult, { action: "show" }>;
type ProviderRequest = { tools?: Array<{ function: { name: string } }>; messages: Array<{ role: string; content?: unknown }> };

// Real CLI main, trusted host/bridge/preload and Local HTTP transport. Only the
// credential-free provider responses and storage are fixtures; no IPC replacement.
test("Plugins real host: CLI/Desktop pins, EXECUTE consent, update, restart, stale consent and removal", async ({}, testInfo) => {
  test.setTimeout(120_000);
  const root = await realpath(await mkdtemp(join(tmpdir(), "dragons-plugins-e2e-")));
  const profile = `e2e-${randomUUID()}`;
  const profileRoot = join(root, "settings", "profiles", profile);
  const config = join(root, "settings", "config.json");
  const installed = join(profileRoot, "plugins", "hello", "plugin.json");
  const enablement = join(profileRoot, "plugin-enablement.json");
  const requests: ProviderRequest[] = []; const errors: string[] = [];
  const server = createServer(async (incoming, response) => {
    try {
      if (incoming.method !== "POST" || incoming.url !== "/v1/chat/completions" || incoming.headers.authorization) throw Error("Unexpected route/auth");
      const chunks: Buffer[] = []; let bytes = 0;
      for await (const chunk of incoming) { bytes += chunk.length; if (bytes > 2 * 1024 * 1024) throw Error("Oversize request"); chunks.push(Buffer.from(chunk)); }
      const input = JSON.parse(Buffer.concat(chunks).toString("utf8")) as ProviderRequest; requests.push(input);
      const task = JSON.stringify([...input.messages].reverse().find((message) => message.role === "user")?.content);
      const turn = input.messages.slice(input.messages.length - [...input.messages].reverse().findIndex((message) => message.role === "user"));
      const outputs = turn.filter((message) => message.role === "tool");
      const discovered = JSON.stringify(outputs[0]?.content ?? "").includes("plugin_hello_greet");
      const call = outputs.length === 0 ? { name: "tool_search", arguments: '{"query":"plugin_hello_greet"}' }
        : outputs.length === 1 && discovered ? { name: "tool_describe", arguments: '{"names":["plugin_hello_greet"]}' }
        : outputs.length === 2 && discovered && task.includes("greet") ? { name: "plugin_hello_greet", arguments: '{"name":"Ada"}' } : undefined;
      const delta = call ? { tool_calls: [{ index: 0, id: `plugin-${requests.length}`, type: "function", function: call }] } : { content: "Plugin fixture completed." };
      response.writeHead(200, { "content-type": "text/event-stream" });
      response.end(`data: ${JSON.stringify({ id: `plugin-${requests.length}`, choices: [{ index: 0, delta, finish_reason: call ? "tool_calls" : "stop" }] })}\n\ndata: [DONE]\n\n`);
    } catch (error) { errors.push(String(error)); response.writeHead(500); response.end(); }
  });
  let app: Awaited<ReturnType<typeof electron.launch>> | undefined; let page!: Page;
  let environment: ElectronEnvironment | undefined;
  try {
    await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
    const address = server.address(); if (!address || typeof address === "string") throw Error("Missing port");
    for (const name of ["home", "workspace", "tmp"]) await mkdir(join(root, name));
    const env: Record<string, string> = { HOME: join(root, "home"), USERPROFILE: join(root, "home"), XDG_CONFIG_HOME: join(root, "home", "config"), XDG_CACHE_HOME: join(root, "home", "cache"), TMPDIR: join(root, "tmp"), TMP: join(root, "tmp"), TEMP: join(root, "tmp"), GIT_CONFIG_NOSYSTEM: "1", DRAGONS_REAL_HOST_ROOT: root, DRAGONS_REAL_HOST_PROFILE: profile, DRAGONS_REAL_HOST_TRACE: "1", DRAGONS_REAL_HOST_ENDPOINT: `http://127.0.0.1:${address.port}/v1` };
    for (const key of ["PATH", "SystemRoot", "DISPLAY", "XAUTHORITY"]) if (process.env[key]) env[key] = process.env[key]!;
    const cli = async (...args: string[]) => (await promisify(execFile)(process.execPath, ["--input-type=module", "-e", `import { main } from ${JSON.stringify(pathToFileURL(resolve("dist/cli.js")).href)}; globalThis.fetch = () => { throw Error("Management network forbidden"); }; await main(JSON.parse(process.argv[2]), {configPath: process.argv[3]});`, resolve("tests/frontend/e2e/plugin-management.spec.ts"), JSON.stringify(args), config], { env, cwd: join(root, "workspace"), timeout: 15_000, maxBuffer: 1024 * 1024 })).stdout;
    const show = async (version = "1.0.0") => JSON.parse(await cli("plugins", "show", "bundled", "hello", version)) as Inspection;
    const mutateCli = async (action: string, version = "1.0.0") => {
      const state = await show(version); const entry = state.entry;
      return cli("plugins", action, "bundled", "hello", version, "--yes", "--sha256", entry.target.sha256,
        "--expected-installed", JSON.stringify(entry.installed.state === "installed_unchanged" ? entry.installed.revision : null),
        "--expected-enabled", JSON.stringify(entry.enablement.state === "enabled" || entry.enablement.state === "invalidated" ? entry.enablement.target : null),
        "--expected-enablement-revision", state.enablementRevision ?? "null");
    };
    const state = async () => JSON.parse(await readFile(enablement, "utf8")) as { revision: string; enabled: unknown[] };
    const saved = async () => { const dir = join(profileRoot, "sessions"); const names = (await readdir(dir)).filter((name) => name.endsWith(".json")); expect(names).toHaveLength(1); return JSON.parse(await readFile(join(dir, names[0]!), "utf8")) as { id: string }; };
    const launch = async (session?: string) => {
      app = await electron.launch({ args: [resolve("tests/fixtures/desktop-real-host-app.mjs")], env }); page = await app.firstWindow();
      if (environment) await environment.restart(app, page);
      else { environment = new ElectronEnvironment(app, page, testInfo); await environment.start(); }
      page.on("pageerror", (error) => errors.push(error.message)); page.on("request", (request) => { if (/^https?:/.test(request.url())) errors.push(`Renderer network: ${request.url()}`); });
      await expect(page.locator("#create")).toBeEnabled();
      await page.evaluate(() => { const node = document.getElementById("error")!; const errors: string[] = []; (globalThis as unknown as { pluginErrors: string[] }).pluginErrors = errors; new MutationObserver(() => { if (node.textContent) errors.push(node.textContent); }).observe(node, { childList: true, characterData: true, subtree: true }); });
      expect(await page.evaluate(() => [typeof (window as unknown as { require?: unknown }).require, typeof (window as unknown as { process?: unknown }).process])).toEqual(["undefined", "undefined"]);
      if (session) await page.getByRole("button", { name: `Resume session ${session}`, exact: true }).click(); else await page.locator("#create").click();
      await expect(page.locator("#send")).toBeEnabled();
    };
    const plugins = async () => { await page.getByRole("navigation", { name: "Desktop navigation" }).getByRole("button", { name: "Tools", exact: true }).click(); await page.getByRole("button", { name: "Plugins", exact: true }).click(); };
    const inspect = async (version = "1.0.0") => { await page.getByRole("button", { name: `Inspect hello ${version}`, exact: true }).click(); await expect(page.getByRole("region", { name: "Verified plugin details" })).toBeVisible(); };
    const mutate = async (action: string) => { await page.getByRole("button", { name: `${action} plugin`, exact: true }).click(); await page.getByRole("dialog").getByRole("button", { name: `Confirm ${action.toLowerCase()}`, exact: true }).click(); await expect(page.getByRole("status").filter({ hasText: `${action} committed` })).toBeVisible(); await expect(page.getByRole("button", { name: "Refresh plugins" })).toBeEnabled(); };
    const send = async (task: string, decision?: "deny" | "allow") => {
      await page.getByRole("navigation", { name: "Desktop navigation" }).getByRole("button", { name: "Home", exact: true }).click();
      const before = requests.length; await page.locator("#prompt").fill(task); await page.locator("#send").click();
      await expect.poll(() => requests.length).toBeGreaterThan(before);
      if (decision) {
        await expect(page.locator("#approval")).toContainText("EXECUTE"); await expect(page.locator("#approval")).toContainText("plugin_hello_greet");
        const current = await saved(); const consent = await show();
        const busy = await page.evaluate(async ({ sessionId, consent }) => window.dragons!.request({ type: "plugins", sessionId, content: JSON.stringify({ action: "disable", scope: "PROFILE", target: consent.entry.target, expectedInstalled: consent.entry.target, expectedEnabled: consent.entry.target, expectedEnablementRevision: consent.enablementRevision, confirmed: true }) }), { sessionId: current.id, consent });
        expect(busy).toMatchObject({ ok: false, error: { code: "BUSY" } });
        expect(requests).toHaveLength(before + 3); expect((await state()).enabled).toEqual([consent.entry.target]);
        await page.locator(`#${decision}`).click(); await expect.poll(() => requests.length).toBe(before + 4);
      }
      await expect(page.locator("#send")).toBeEnabled(); await expect(page.locator("#error")).toHaveText("");
      return requests.slice(before).reverse(); // Final request includes discovered schemas and tool result.
    };
    const toolNames = (input: ProviderRequest) => input.tools?.map((tool) => tool.function.name) ?? [];
    const clean = async (label: string) => {
      expect(await page.evaluate(() => (globalThis as unknown as { pluginErrors: string[] }).pluginErrors)).toEqual([]);
      const trace = await app!.evaluate(() => (globalThis as unknown as { fixtureCommandTrace: Array<{ type: string; code?: string }> }).fixtureCommandTrace);
      await testInfo.attach(label, { body: JSON.stringify(trace, null, 2), contentType: "application/json" });
      expect(trace.filter((entry) => entry.code === "BUSY" && entry.type !== "plugins")).toEqual([]);
    };
    await cli("profile", "select", profile);
    const { saveDragonsConfig } = await import(pathToFileURL(resolve("dist/config.js")).href);
    await saveDragonsConfig({ provider: "local", model: "fixture", localEndpoint: env.DRAGONS_REAL_HOST_ENDPOINT }, join(profileRoot, "config.json"));
    await writeFile(join(root, "initialized"), "ready\n"); // Skip unrelated fixture .env/filesystem probes.
    expect(await mutateCli("install")).toContain("install committed"); const pin1 = (await show()).entry.target;
    expect(JSON.parse(await readFile(installed, "utf8")).version).toBe("1.0.0"); expect((await state()).enabled).toEqual([]);
    await launch(); await plugins(); await inspect(); await expect(page.getByRole("region", { name: "Verified plugin details" })).toContainText(pin1.sha256);
    expect(requests).toHaveLength(0); expect(toolNames((await send("inspect-disabled"))[0]!)).not.toContain("plugin_hello_greet");
    await plugins(); await inspect(); await mutate("Enable"); expect((await state()).enabled).toEqual([pin1]); expect((await show()).entry.enablement).toEqual({ state: "enabled", target: pin1 });
    const denied = await send("greet-deny", "deny"); expect(toolNames(denied[0]!)).toContain("plugin_hello_greet"); expect(JSON.stringify(denied[0]!.messages.at(-1))).toContain("Authorization denied"); expect(JSON.stringify(denied[0]!.messages.at(-1))).not.toContain("Hello, Ada!");
    const allowed = await send("greet-allow", "allow"); expect(JSON.stringify(allowed[0]!.messages.at(-1))).toContain("Hello, Ada!");
    await plugins(); await inspect("1.1.0");
    for (const [width, height] of [[640, 480], [960, 720], [1440, 900]]) {
      await environment!.resize("outer", width!, height!);
      expect(await app!.browserWindow(page).then((win) => win.evaluate((window) => window.getSize()))).toEqual([width, height]);
      await page.getByRole("button", { name: "Update plugin", exact: true }).click(); const dialog = page.getByRole("dialog", { name: "Confirm update", exact: true });
      const cancel = dialog.getByRole("button", { name: "Cancel", exact: true }); const confirm = dialog.getByRole("button", { name: "Confirm update", exact: true });
      await expect(cancel).toBeFocused(); await page.keyboard.press("Shift+Tab"); await expect(confirm).toBeFocused(); await page.keyboard.press("Tab"); await expect(cancel).toBeFocused();
      expect(await dialog.evaluate((node) => { const r = node.getBoundingClientRect(); return node.scrollWidth <= node.clientWidth && r.left >= 0 && r.right <= innerWidth && r.top >= 0 && r.bottom <= innerHeight; })).toBe(true);
      expect(await page.locator(".plugins-panel").evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true); expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
      expect(await page.locator(".dialog-overlay").evaluate((node) => getComputedStyle(node).backdropFilter)).not.toBe("none");
      await expect(dialog).toContainText(pin1.sha256); await expect(dialog).toContainText((await state()).revision);
      await page.screenshot({ path: testInfo.outputPath(`plugins-update-${width}x${height}.png`) }); await page.keyboard.press("Escape"); await expect(page.getByRole("button", { name: "Update plugin", exact: true })).toBeFocused(); expect((await state()).enabled).toEqual([pin1]);
    }
    await mutate("Update"); await expect(page.getByRole("button", { name: "Refresh plugins" })).toBeFocused();
    const pin11 = (await show("1.1.0")).entry.target; expect(JSON.parse(await readFile(installed, "utf8")).version).toBe("1.1.0"); expect((await state()).enabled).toEqual([]);
    expect(toolNames((await send("inspect-update-disabled"))[0]!)).not.toContain("plugin_hello_greet");
    await plugins(); await inspect("1.1.0"); await expect(page.getByRole("region", { name: "Installed plugin contribution" })).toContainText("A reviewed greeting tool is available."); await expect(page.getByRole("region", { name: "Installed plugin contribution" })).toContainText("ACCENT_NOT_SUPPORTED");
    await expect(page.getByRole("region", { name: "Installed plugin contribution" })).toContainText("Hello plugin installed");
    await expect(page.getByRole("region", { name: "Installed plugin contribution" }).locator("script, iframe, img, a, style")).toHaveCount(0);
    // Suggestions use the existing draft, not an implicit settings write.
    const profileConfig = join(profileRoot, "config.json");
    await page.getByRole("link", { name: "Settings", exact: true }).click();
    await page.getByRole("navigation", { name: "Settings navigation" }).getByRole("button", { name: "Appearance", exact: true }).click();
    await expect(page.getByRole("button", { name: "Discard unsaved changes" })).toBeDisabled();
    const initialSettings = await readFile(profileConfig, "utf8");
    await plugins(); await inspect("1.1.0"); await page.getByRole("button", { name: "Stage layout default" }).click();
    await expect(page.getByRole("status").filter({ hasText: "Layout staged, not saved" })).toBeVisible(); expect(await readFile(profileConfig, "utf8")).toBe(initialSettings);
    await page.getByRole("link", { name: "Settings", exact: true }).click(); await page.getByRole("button", { name: "Discard unsaved changes" }).click();
    await expect(page.getByRole("button", { name: "Discard unsaved changes" })).toBeDisabled(); expect(await readFile(profileConfig, "utf8")).toBe(initialSettings);
    await plugins(); await inspect("1.1.0"); await page.getByRole("button", { name: "Stage layout default" }).click();
    await page.getByRole("button", { name: "Open Layout editor" }).click();
    const layout = page.getByRole("dialog", { name: "Layouts", exact: true });
    await layout.getByRole("button", { name: "Save arrangement" }).click();
    await expect.poll(async () => JSON.parse(await readFile(profileConfig, "utf8")).desktop?.appearance?.customization?.layout?.preset).toBe("default");
    await layout.getByRole("button", { name: "Done", exact: true }).click();
    await plugins(); await inspect("1.1.0"); await mutate("Enable"); expect((await state()).enabled).toEqual([pin11]); const session = (await saved()).id;
    await clean("plugin-before-restart"); await environment!.stop(true); await app!.close(); app = undefined; await launch(session);
    expect(toolNames((await send("inspect-restarted"))[0]!)).toContain("plugin_hello_greet"); expect((await state()).enabled).toEqual([pin11]);
    await plugins(); await inspect("1.1.0"); await page.getByRole("button", { name: "Disable plugin", exact: true }).click();
    const oldGeneration = (await state()).revision; expect(await mutateCli("disable", "1.1.0")).toContain("disable committed"); expect((await state()).revision).not.toBe(oldGeneration);
    await page.getByRole("dialog").getByRole("button", { name: "Confirm disable", exact: true }).click(); await expect(page.getByRole("alert")).toContainText("CONFLICT");
    expect((await state()).enabled).toEqual([]); await page.getByRole("button", { name: "Retry refresh" }).click(); await inspect("1.1.0"); await expect(page.getByRole("region", { name: "Verified plugin details" })).toContainText("Disabled for future runs");
    expect(toolNames((await send("inspect-disabled-again"))[0]!)).not.toContain("plugin_hello_greet");
    await plugins(); await inspect("1.1.0");
    await page.getByRole("link", { name: "Settings", exact: true }).click();
    await plugins(); await inspect("1.1.0"); await page.getByRole("button", { name: "Stage layout default" }).click();
    await page.getByRole("button", { name: "Open Layout editor" }).click(); const resumedLayout = page.getByRole("dialog", { name: "Layouts", exact: true }); await resumedLayout.getByRole("radio", { name: "Quad", exact: true }).click(); await resumedLayout.getByRole("button", { name: "Done", exact: true }).click();
    const beforeRemoval = await readFile(profileConfig, "utf8");
    await plugins(); await inspect("1.1.0"); await mutate("Remove"); expect((await show("1.1.0")).entry.installed).toEqual({ state: "not_installed" }); await expect(page.getByRole("region", { name: "Installed plugin contribution" })).toHaveCount(0);
    await page.getByRole("navigation", { name: "Desktop navigation" }).getByRole("button", { name: "Layout editor", exact: true }).click();
    const currentLayout = page.getByRole("dialog", { name: "Layouts", exact: true }); await expect(currentLayout.getByRole("radio", { name: "Quad", exact: true })).toHaveAttribute("aria-checked", "true");
    expect(await readFile(profileConfig, "utf8")).toBe(beforeRemoval); await currentLayout.getByRole("button", { name: "Done", exact: true }).click();
    expect(await readFile(installed).then(() => true, () => false)).toBe(false); expect(toolNames((await send("inspect-removed"))[0]!)).not.toContain("plugin_hello_greet");
    await plugins(); await inspect(); await mutate("Install"); expect((await show()).entry.installed).toEqual({ state: "installed_unchanged", revision: pin1 }); await inspect(); await mutate("Remove"); expect((await show()).entry.installed).toEqual({ state: "not_installed" });
    expect(requests).toHaveLength(19); expect(errors).toEqual([]); await clean("plugin-after-restart");
  } catch (error) {
    await environment?.failure(error);
    await testInfo.attach("plugin-provider-diagnostic", { body: JSON.stringify(requests.map((input) => ({ tools: input.tools?.map((tool) => tool.function.name), last: input.messages.at(-1) })), null, 2), contentType: "application/json" });
    if (app) { const page = await app.firstWindow(); await page.screenshot({ path: testInfo.outputPath("plugins-failure.png") }).catch(() => {}); }
    throw error;
  } finally { await environment?.stop(); await app?.close(); server.closeAllConnections(); await new Promise<void>((done) => server.close(() => done())); await rm(root, { recursive: true, force: true }); }
});
