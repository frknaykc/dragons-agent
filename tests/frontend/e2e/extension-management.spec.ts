import { test, expect, _electron as electron, type Page } from "@playwright/test";
import { createHash, randomUUID } from "node:crypto";
import { execFile } from "node:child_process";
import { createServer } from "node:http";
import { access, mkdtemp, mkdir, readFile, readdir, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";

type ProviderRequest = { messages: Array<{ role: string; content?: unknown }> };
type SavedSession = { id: string; skills?: Array<{ id: string; scope?: string; digest: string }>; messages: unknown[] };

// Real CLI main dispatch in a separate process, and the unchanged trusted-host
// fixture: no replacement runtime, controls, IPC, model adapter or skill store.
test("Skills Hub: CLI install, explicit Desktop selection/update/reselection, restart and reverse lifecycle", async ({}, testInfo) => {
  test.setTimeout(120_000);
  const root = await realpath(await mkdtemp(join(tmpdir(), "dragons-hub-e2e-")));
  const profile = `e2e-${randomUUID()}`;
  const configPath = join(root, "settings", "config.json");
  const profileRoot = join(root, "settings", "profiles", profile);
  const skillPath = join(profileRoot, "skills", "quick-notes", "SKILL.md");
  const sessionDirectory = join(profileRoot, "sessions");
  const documents = await Promise.all(["1.0.0", "1.1.0"].map((version) => readFile(resolve(`catalog/skills/quick-notes/${version}/SKILL.md`), "utf8")));
  const hashes = documents.map((text) => createHash("sha256").update(text).digest("hex"));
  const requests: ProviderRequest[] = [];
  const errors: string[] = [];
  const network: string[] = [];
  const server = createServer(async (incoming, response) => {
    try {
      if (incoming.method !== "POST" || incoming.url !== "/v1/chat/completions" || incoming.headers.authorization !== undefined) throw new Error("Unexpected provider route/auth");
      const chunks: Buffer[] = []; let bytes = 0;
      for await (const chunk of incoming) {
        bytes += chunk.length;
        if (bytes > 2 * 1024 * 1024) throw new Error("Request too large");
        chunks.push(Buffer.from(chunk));
      }
      requests.push(JSON.parse(Buffer.concat(chunks).toString("utf8")) as ProviderRequest);
      response.writeHead(200, { "content-type": "text/event-stream" });
      response.end(`data: ${JSON.stringify({ id: `hub-${requests.length}`, choices: [{ index: 0, delta: { content: "Hub fixture completed." }, finish_reason: "stop" }] })}\n\ndata: [DONE]\n\n`);
    } catch (error) { errors.push(String(error)); response.writeHead(500); response.end(); }
  });
  let application: Awaited<ReturnType<typeof electron.launch>> | undefined;
  let page: Page | undefined;
  try {
    await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("Missing loopback port");
    await mkdir(join(root, "home")); await mkdir(join(root, "workspace"));
    const env: Record<string, string> = {
      HOME: join(root, "home"), USERPROFILE: join(root, "home"), XDG_CONFIG_HOME: join(root, "home", ".config"),
      XDG_CACHE_HOME: join(root, "home", ".cache"), GIT_CONFIG_NOSYSTEM: "1",
      DRAGONS_REAL_HOST_ROOT: root, DRAGONS_REAL_HOST_PROFILE: profile,
      DRAGONS_REAL_HOST_TRACE: "1",
      DRAGONS_REAL_HOST_ENDPOINT: `http://127.0.0.1:${address.port}/v1`,
    };
    for (const key of ["PATH", "TMPDIR", "TMP", "TEMP", "SystemRoot", "DISPLAY", "XAUTHORITY"]) if (process.env[key]) env[key] = process.env[key]!;
    const cli = async (...args: string[]) => {
      const script = `import { main } from ${JSON.stringify(pathToFileURL(resolve("dist/cli.js")).href)}; globalThis.fetch = () => { throw new Error("CLI management must not use network"); }; await main(JSON.parse(process.argv[2]), { configPath: process.argv[3] });`;
      return (await promisify(execFile)(process.execPath, ["--input-type=module", "-e", script, resolve("tests/frontend/e2e/extension-management.spec.ts"), JSON.stringify(args), configPath], {
        env, cwd: join(root, "workspace"), timeout: 15_000, maxBuffer: 1024 * 1024,
      })).stdout;
    };
    const saved = async (): Promise<SavedSession> => {
      const files = (await readdir(sessionDirectory)).filter((name) => name.endsWith(".json"));
      expect(files).toHaveLength(1);
      return JSON.parse(await readFile(join(sessionDirectory, files[0]!), "utf8")) as SavedSession;
    };
    const launch = async () => {
      application = await electron.launch({ args: [resolve("tests/fixtures/desktop-real-host-app.mjs")], env });
      page = await application.firstWindow();
      page.on("pageerror", (error) => errors.push(error.message));
      page.on("request", (request) => { if (/^https?:/.test(request.url())) network.push(request.url()); });
      await expect(page.locator("#create")).toBeEnabled();
      await page.evaluate(() => {
        const errors: string[] = [];
        (globalThis as unknown as { fixtureGlobalErrors: string[] }).fixtureGlobalErrors = errors;
        const node = document.getElementById("error")!;
        const capture = () => { if (node.textContent) errors.push(node.textContent); };
        capture(); new MutationObserver(capture).observe(node, { childList: true, characterData: true, subtree: true });
      });
      expect(await application.browserWindow(page).then((window) => window.evaluate((win) => win.isVisible()))).toBe(true);
      expect(await page.evaluate(() => [typeof (window as unknown as { require?: unknown }).require, typeof (window as unknown as { process?: unknown }).process])).toEqual(["undefined", "undefined"]);
    };
    const skills = async () => {
      await page!.getByRole("navigation", { name: "Desktop navigation" }).getByRole("button", { name: "Tools", exact: true }).click();
      await page!.getByRole("button", { name: "Manage skills", exact: true }).click();
    };
    const hub = async () => { await page!.getByRole("tab", { name: "Hub", exact: true }).click(); };
    const assertNoBusy = async (phase: string) => {
      expect(await page!.evaluate(() => (globalThis as unknown as { fixtureGlobalErrors: string[] }).fixtureGlobalErrors)).toEqual([]);
      const trace = await application!.evaluate(() => (globalThis as unknown as { fixtureCommandTrace: Array<{ code?: string }> }).fixtureCommandTrace);
      await testInfo.attach(`host-command-order-${phase}`, { body: JSON.stringify(trace, null, 2), contentType: "application/json" });
      expect(trace.filter((entry) => entry.code === "BUSY")).toEqual([]);
    };
    const preview = async (version: string) => {
      await page!.getByRole("button", { name: `Preview quick-notes ${version}`, exact: true }).click();
      await expect(page!.getByRole("region", { name: "Verified skill preview" })).toBeVisible();
    };
    const select = async () => {
      await page!.getByRole("tab", { name: "Installed", exact: true }).click();
      await page!.getByRole("region", { name: "USER skills", exact: true }).getByRole("button", { name: /Quick Notes/ }).click();
      await page!.getByRole("button", { name: "Use in this session", exact: true }).click();
      await expect(page!.getByRole("status").filter({ hasText: "Skill selected for this session." })).toBeVisible();
    };
    const send = async (task: string) => {
      await page!.getByRole("navigation", { name: "Desktop navigation" }).getByRole("button", { name: "Home", exact: true }).click();
      const before = requests.length;
      await page!.locator("#prompt").fill(task); await page!.locator("#send").click();
      await expect.poll(() => requests.length).toBe(before + 1);
      await expect(page!.locator("#send")).toBeEnabled();
      await expect.poll(async () => (await saved()).messages.length).toBe((before + 1) * 2);
      await expect(page!.locator("#error")).toHaveText("");
      return JSON.stringify(requests.at(-1)!.messages.filter((message) => message.role === "system"));
    };
    await cli("profile", "select", profile);
    expect(await cli("skills", "hub", "install", "bundled", "quick-notes", "1.0.0", "--sha256", hashes[0]!, "--yes")).toContain("install committed");
    expect(await readFile(skillPath, "utf8")).toBe(documents[0]);
    await launch(); await page!.locator("#create").click(); await expect(page!.locator("#send")).toBeEnabled();
    expect((await saved()).skills ?? []).toEqual([]);
    await skills(); await hub(); await preview("1.0.0");
    await expect(page!.locator(".hub-panel .knowledge-content")).toHaveText(documents[0]!);
    await expect(page!.getByRole("region", { name: "Verified skill preview" })).toContainText(hashes[0]!);
    expect(requests).toHaveLength(0);
    expect(await send("fixture-unselected")).not.toContain("When the user asks for notes");
    await skills(); await select();
    const selectedV1 = (await saved()).skills;
    expect(selectedV1).toEqual([expect.objectContaining({ id: "quick-notes", digest: hashes[0] })]);
    expect(await send("fixture-selected-v1")).toContain("Do not invent sources.");
    await skills(); await hub(); await preview("1.1.0");

    // Native supported minimum (640x480), middle and desktop sizes. Scrollable
    // modal content is intentional; no horizontal clipping is permitted.
    for (const [width, height] of [[640, 480], [960, 720], [1440, 900]]) {
      await application!.browserWindow(page!).then((window) => window.evaluate((win, size) => win.setSize(size[0]!, size[1]!), [width!, height!]));
      await page!.screenshot({ path: testInfo.outputPath(`hub-preview-${width}x${height}.png`) });
      await page!.getByRole("button", { name: "Update skill", exact: true }).click();
      const dialog = page!.getByRole("dialog", { name: "Confirm update", exact: true });
      await expect(dialog).toBeVisible();
      const cancel = dialog.getByRole("button", { name: "Cancel", exact: true });
      const confirm = dialog.getByRole("button", { name: "Confirm update", exact: true });
      await expect(cancel).toBeFocused();
      await page!.keyboard.press("Shift+Tab"); await expect(confirm).toBeFocused();
      await page!.keyboard.press("Tab"); await expect(cancel).toBeFocused();
      await page!.keyboard.press("Tab"); await expect(confirm).toBeFocused();
      expect(await dialog.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
      expect(await page!.locator(".hub-panel").evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
      expect(await page!.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
      expect(await dialog.evaluate((element) => {
        const bounds = element.getBoundingClientRect();
        return bounds.left >= 0 && bounds.right <= innerWidth && bounds.top >= 0 && bounds.bottom <= innerHeight;
      })).toBe(true);
      await page!.screenshot({ path: testInfo.outputPath(`hub-update-${width}x${height}.png`) });
      await page!.keyboard.press("Escape"); await expect(dialog).toBeHidden();
      await expect(page!.getByRole("button", { name: "Update skill", exact: true })).toBeFocused();
      expect(await readFile(skillPath, "utf8")).toBe(documents[0]);
    }
    expect(requests).toHaveLength(2);
    await page!.getByRole("button", { name: "Update skill", exact: true }).click();
    await page!.getByRole("dialog").getByRole("button", { name: "Confirm update", exact: true }).click();
    await expect(page!.getByRole("status").filter({ hasText: "Update committed" })).toBeVisible();
    await expect(page!.getByRole("button", { name: "Refresh Hub", exact: true })).toBeFocused();
    expect(await readFile(skillPath, "utf8")).toBe(documents[1]);
    expect((await saved()).skills).toEqual(selectedV1);
    expect(await send("fixture-stale-selection")).not.toContain("When the user asks for notes");
    expect((await saved()).skills).toEqual(selectedV1);
    await skills(); await select();
    const selectedV11 = (await saved()).skills;
    expect(selectedV11).toEqual([expect.objectContaining({ id: "quick-notes", digest: hashes[1] })]);
    expect(await send("fixture-reselected-v11")).toContain("State uncertainty rather than inventing sources.");

    const sessionId = (await saved()).id;
    await assertNoBusy("before-restart");
    const closed = application!.waitForEvent("close");
    await application!.browserWindow(page!).then((window) => window.evaluate((win) => win.close()));
    await closed; application = undefined;
    await launch();
    // Existing visible saved-session control, not a synthetic host resume.
    await page!.getByRole("button", { name: `Resume session ${sessionId}`, exact: true }).click();
    await expect(page!.locator("#send")).toBeEnabled();
    expect((await saved()).skills).toEqual(selectedV11);
    expect(await send("fixture-restart-v11")).toContain("State uncertainty rather than inventing sources.");
    const installedFromCli = async (version: string) => {
      const output = await cli("skills", "hub", "show", "bundled", "quick-notes", version);
      const state = output.split("\n").find((line) => line.startsWith("Installed: "));
      expect(state).toBeDefined();
      return JSON.parse(state!.slice("Installed: ".length)) as unknown;
    };
    expect(await cli("skills", "hub", "list")).toContain("installed=installed_unchanged");
    expect(await installedFromCli("1.1.0")).toEqual({ state: "installed_unchanged", revision: {
      source: "bundled", id: "quick-notes", version: "1.1.0", sha256: hashes[1],
    } });
    expect(await cli("skills", "hub", "remove", "bundled", "quick-notes", "1.1.0", "--sha256", hashes[1]!, "--yes")).toContain("remove committed");
    expect(await access(skillPath).then(() => true, () => false)).toBe(false);
    expect((await saved()).skills).toEqual(selectedV11);
    await skills(); await hub();
    await expect(page!.locator(".hub-card").filter({ has: page!.getByRole("button", { name: "Preview quick-notes 1.0.0", exact: true }) })).toContainText("Not installed (verified absence)");

    // Reverse direction: Desktop creates/removes, CLI observes the exact bytes.
    await preview("1.0.0"); await page!.getByRole("button", { name: "Install skill", exact: true }).click();
    await page!.getByRole("dialog").getByRole("button", { name: "Confirm install", exact: true }).click();
    await expect(page!.getByRole("status").filter({ hasText: "Install committed" })).toBeVisible();
    expect(await readFile(skillPath, "utf8")).toBe(documents[0]);
    expect(await installedFromCli("1.0.0")).toEqual({ state: "installed_unchanged", revision: {
      source: "bundled", id: "quick-notes", version: "1.0.0", sha256: hashes[0],
    } });
    expect((await saved()).skills).toEqual(selectedV11);
    await preview("1.0.0"); await page!.getByRole("button", { name: "Remove installed skill", exact: true }).click();
    await page!.getByRole("dialog").getByRole("button", { name: "Confirm remove", exact: true }).click();
    await expect(page!.getByRole("status").filter({ hasText: "Remove committed" })).toBeVisible();
    expect(await cli("skills", "hub", "list")).toContain("not_installed");
    expect(await installedFromCli("1.0.0")).toEqual({ state: "not_installed" });
    expect(await access(skillPath).then(() => true, () => false)).toBe(false);
    expect((await saved()).skills).toEqual(selectedV11);
    await page!.getByRole("tab", { name: "Installed", exact: true }).click();
    await expect(page!.getByRole("region", { name: "USER skills", exact: true })).toContainText("No items in this scope.");
    expect(requests).toHaveLength(5); expect(errors).toEqual([]); expect(network).toEqual([]);
    await assertNoBusy("after-restart");
  } catch (error) {
    if (page && !page.isClosed()) await page.screenshot({ path: testInfo.outputPath("hub-failure.png") }).catch(() => {});
    if (application) {
      const trace = await application.evaluate(() => (globalThis as unknown as { fixtureCommandTrace: unknown }).fixtureCommandTrace);
      await testInfo.attach("host-command-order", { body: JSON.stringify(trace, null, 2), contentType: "application/json" });
      console.log("HOST_COMMAND_ORDER", JSON.stringify(trace));
    }
    throw error;
  } finally {
    await application?.close(); server.closeAllConnections();
    await new Promise<void>((done) => server.close(() => done()));
    await rm(root, { recursive: true, force: true });
  }
});

test("Manual skill draft: preview, explicit create and separate session selection", async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), "dragons-draft-")));
  const profile = `e2e-${randomUUID()}`, home = join(root, "home"), profileRoot = join(root, "settings", "profiles", profile);
  const projectRoot = join(root, "workspace", ".dragons", "skills"), sourceDir = join(projectRoot, "source-note");
  const source = "---\nname: Source note\ndescription: Manual fixture source\n---\nRead the source note.\n";
  const content = source.replace("Read the source note.", "Review this handwritten checklist.");
  const destination = join(profileRoot, "skills", "manual-copy", "SKILL.md");
  const env: Record<string, string> = { HOME: home, USERPROFILE: home, XDG_CONFIG_HOME: join(home, ".config"), XDG_CACHE_HOME: join(home, ".cache"),
    DRAGONS_REAL_HOST_ROOT: root, DRAGONS_REAL_HOST_PROFILE: profile, DRAGONS_REAL_HOST_ENDPOINT: "http://127.0.0.1:1/v1", DRAGONS_REAL_HOST_CHAT_ONLY: "1" };
  for (const key of ["PATH", "TMPDIR", "TMP", "TEMP", "SystemRoot", "DISPLAY", "XAUTHORITY"]) if (process.env[key]) env[key] = process.env[key]!;
  let application: Awaited<ReturnType<typeof electron.launch>> | undefined;
  try {
    await mkdir(home); await mkdir(sourceDir, { recursive: true }); await writeFile(join(sourceDir, "SKILL.md"), source);
    application = await electron.launch({ args: [resolve("tests/fixtures/desktop-real-host-app.mjs")], env });
    const page = await application.firstWindow(), errors: string[] = []; page.on("pageerror", error => errors.push(error.message));
    const button = (name: string) => page.getByRole("button", { name, exact: true });
    await page.locator("#create").click(); await expect(page.locator("#send")).toBeEnabled();
    const sessions = join(profileRoot, "sessions"), files = (await readdir(sessions)).filter(file => file.endsWith(".json"));
    expect(files).toHaveLength(1); const saved = async (): Promise<SavedSession> => JSON.parse(await readFile(join(sessions, files[0]!), "utf8"));
    await page.getByRole("navigation", { name: "Desktop navigation" }).getByRole("button", { name: "Tools", exact: true }).click();
    await button("Manage skills").click();
    const prepare = async () => {
      await page.getByRole("region", { name: "PROJECT skills" }).getByRole("button", { name: /source-note/ }).click();
      await button("Save as new skill draft").click();
      await expect(page.getByLabel("Skill document")).toHaveValue(source); await expect(page.getByLabel("Skill ID")).toHaveValue("");
      await page.getByRole("region", { name: "Skills details" }).getByRole("combobox", { name: /Scope/ }).selectOption("USER"); await page.getByLabel("Skill ID").fill("manual-copy");
      await page.getByLabel("Skill document").fill(content); await button("Preview draft").click();
      const preview = page.getByRole("region", { name: "New skill preview" }); await expect(preview).toContainText("USER / manual-copy");
      expect(await preview.locator("pre").textContent()).toBe(content);
    };
    await prepare(); await button("Discard draft").click(); await expect(button("Save new skill")).toHaveCount(0);
    await expect(access(destination)).rejects.toHaveProperty("code", "ENOENT"); expect((await saved()).skills ?? []).toEqual([]);
    await prepare(); await expect(access(destination)).rejects.toHaveProperty("code", "ENOENT");
    await button("Save new skill").click(); await expect(page.getByText("Saved.", { exact: true })).toBeVisible();
    expect(await readFile(destination, "utf8")).toBe(content); expect((await saved()).skills ?? []).toEqual([]);
    expect(await readFile(join(sourceDir, "SKILL.md"), "utf8")).toBe(source); expect(await readdir(projectRoot)).toEqual(["source-note"]);
    const changed = `${content}Another manual revision.\n`; await writeFile(destination, changed);
    await button("Use in this session").click(); await expect(page.getByRole("alert")).toContainText("revision changed");
    expect((await saved()).skills ?? []).toEqual([]);
    await button("Refresh skills").click(); await page.getByRole("region", { name: "USER skills" }).getByRole("button", { name: /manual-copy/ }).click();
    await expect(page.locator(".knowledge-detail pre")).toHaveText(changed);
    await button("Use in this session").click(); await expect(page.getByText("Skill selected for this session.")).toBeVisible();
    expect((await saved()).skills).toEqual([expect.objectContaining({ id: "manual-copy", digest: createHash("sha256").update(changed).digest("hex") })]);
    expect(await application.evaluate(() => (globalThis as unknown as { fixtureChatRequests: unknown[] }).fixtureChatRequests.length)).toBe(0);
    for (const file of ["skill-learning.json", "skill-learning-control.json"]) await expect(access(join(profileRoot, file))).rejects.toHaveProperty("code", "ENOENT");
    expect(errors).toEqual([]);
  } finally { await application?.close(); await rm(root, { recursive: true, force: true }); }
});
