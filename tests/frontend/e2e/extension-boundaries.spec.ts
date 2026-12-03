import { contrast } from "./rendered-contrast.js";
import { test, expect, _electron as electron, type Page, type TestInfo } from "@playwright/test";
import { createHash, randomUUID } from "node:crypto";
import { execFile } from "node:child_process";
import { createServer } from "node:http";
import { cp, mkdir, mkdtemp, readFile, readdir, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";

// All storage and copied-source corruption are disposable. The real fixture skips
// its unrelated filesystem probes via initialized; no .env fixture is needed here.
async function harness(testInfo: TestInfo) {
  const root = await realpath(await mkdtemp(join(tmpdir(), "dragons-hub-boundaries-")));
  const packageRoot = join(root, "package");
  for (const directory of ["dist", "catalog", "desktop"]) await cp(resolve(directory), join(packageRoot, directory), { recursive: true });
  await mkdir(join(packageRoot, "tests", "fixtures"), { recursive: true });
  await cp(resolve("tests/fixtures/desktop-real-host-app.mjs"), join(packageRoot, "tests", "fixtures", "desktop-real-host-app.mjs"));
  await cp(resolve("package.json"), join(packageRoot, "package.json"));
  await symlink(resolve("node_modules"), join(packageRoot, "node_modules"), "dir");
  const requests: Array<{ messages: Array<{ role: string; content?: unknown }> }> = [];
  const errors: string[] = [];
  const server = createServer(async (request, response) => {
    try {
      if (request.method !== "POST" || request.url !== "/v1/chat/completions" || request.headers.authorization) throw Error("Unexpected route/auth");
      const chunks: Buffer[] = []; let bytes = 0;
      for await (const chunk of request) { bytes += chunk.length; if (bytes > 2 * 1024 * 1024) throw Error("Oversize request"); chunks.push(Buffer.from(chunk)); }
      requests.push(JSON.parse(Buffer.concat(chunks).toString("utf8")));
      response.writeHead(200, { "content-type": "text/event-stream" });
      response.end(`data: ${JSON.stringify({ id: `boundary-${requests.length}`, choices: [{ index: 0, delta: { content: "Fixture done." }, finish_reason: "stop" }] })}\n\ndata: [DONE]\n\n`);
    } catch (error) { errors.push(String(error)); response.writeHead(500); response.end(); }
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const address = server.address(); if (!address || typeof address === "string") throw Error("Missing loopback address");
  let app: Awaited<ReturnType<typeof electron.launch>> | undefined;
  const create = async (label: string) => {
    const storage = join(root, label); const home = join(storage, "home"); const workspace = join(storage, "workspace");
    await mkdir(home, { recursive: true }); await mkdir(workspace);
    const profile = `e2e-${randomUUID()}`; const config = join(storage, "settings", "config.json");
    const profileRoot = join(storage, "settings", "profiles", profile);
    const env: Record<string, string> = { HOME: home, USERPROFILE: home, XDG_CONFIG_HOME: join(home, ".config"), XDG_CACHE_HOME: join(home, ".cache"),
      GIT_CONFIG_NOSYSTEM: "1", DRAGONS_REAL_HOST_ROOT: storage, DRAGONS_REAL_HOST_PROFILE: profile,
      DRAGONS_REAL_HOST_TRACE: "1", DRAGONS_REAL_HOST_ENDPOINT: `http://127.0.0.1:${address.port}/v1` };
    for (const key of ["PATH", "TMPDIR", "TMP", "TEMP", "SystemRoot", "DISPLAY", "XAUTHORITY"]) if (process.env[key]) env[key] = process.env[key]!;
    const cli = async (...args: string[]) => {
      const script = `import { main } from ${JSON.stringify(pathToFileURL(join(packageRoot, "dist", "cli.js")).href)};
        globalThis.fetch = () => { throw Error("Management network forbidden"); };
        await main(JSON.parse(process.argv[2]), { configPath: process.argv[3] });`;
      return (await promisify(execFile)(process.execPath, ["--input-type=module", "-e", script, resolve("tests/frontend/e2e/extension-boundaries.spec.ts"), JSON.stringify(args), config],
        { cwd: workspace, env, timeout: 15_000, maxBuffer: 1024 * 1024 })).stdout;
    };
    await cli("profile", "select", profile);
    // Host-selected config only, written through the production serializer.
    const { saveDragonsConfig } = await import(pathToFileURL(join(packageRoot, "dist", "config.js")).href);
    await saveDragonsConfig({ provider: "local", model: "fixture", localEndpoint: env.DRAGONS_REAL_HOST_ENDPOINT }, join(profileRoot, "config.json"));
    await writeFile(join(storage, "initialized"), "ready\n");
    const saved = async () => {
      const directory = join(profileRoot, "sessions");
      const files = (await readdir(directory)).filter((name) => name.endsWith(".json")); expect(files).toHaveLength(1);
      return JSON.parse(await readFile(join(directory, files[0]!), "utf8")) as { id: string; skills?: Array<{ id: string; scope?: string; digest: string }> };
    };
    const launch = async () => {
      await app?.close();
      app = await electron.launch({ args: [join(packageRoot, "tests", "fixtures", "desktop-real-host-app.mjs")], env });
      const page = await app.firstWindow();
      page.on("pageerror", (error) => errors.push(error.message));
      page.on("request", (request) => { if (/^https?:/.test(request.url())) errors.push(`Renderer egress: ${request.url()}`); });
      await expect(page.locator("#create")).toBeEnabled(); await page.locator("#create").click(); await expect(page.locator("#send")).toBeEnabled();
      return page;
    };
    return { cli, saved, launch, profileRoot, workspace, skillPath: join(profileRoot, "skills", "quick-notes", "SKILL.md") };
  };
  return { root, packageRoot, requests, errors, create, async close() {
    if (app) {
      const trace = await app.evaluate(() => (globalThis as unknown as { fixtureCommandTrace: unknown }).fixtureCommandTrace).catch(() => undefined);
      await testInfo.attach("boundary-host-command-order", { body: JSON.stringify(trace ?? []), contentType: "application/json" });
      await app.close();
    }
    server.closeAllConnections(); await new Promise<void>((done) => server.close(() => done())); await rm(root, { recursive: true, force: true });
  } };
}
async function skills(page: Page) {
  await page.getByRole("navigation", { name: "Desktop navigation" }).getByRole("button", { name: "Tools", exact: true }).click();
  await page.getByRole("button", { name: "Manage skills", exact: true }).click();
}
async function preview(page: Page, version: string) {
  await page.getByRole("tab", { name: "Hub", exact: true }).click();
  await page.getByRole("button", { name: `Preview quick-notes ${version}`, exact: true }).click();
  await expect(page.getByRole("region", { name: "Verified skill preview" })).toBeVisible();
}
async function select(page: Page, scope: "USER" | "PROJECT") {
  await page.getByRole("tab", { name: "Installed", exact: true }).click();
  await page.getByRole("region", { name: `${scope} skills`, exact: true }).getByRole("button", { name: /Quick Notes/ }).click();
  await page.getByRole("button", { name: "Use in this session", exact: true }).click();
  await expect(page.getByRole("status").filter({ hasText: "Skill selected for this session." })).toBeVisible();
}

// WCAG 2.x relative luminance; composite computed RGBA backgrounds and group
// opacity through the ancestor chain. Disabled controls are explicitly excluded.
test("Hub computed text and keyboard-focus contrast in every supported light/dark palette", async ({}, testInfo) => {
  test.setTimeout(180_000);
  const h = await harness(testInfo);
  const measurements: Array<{ theme: string; mode: string; region: string; samples: Awaited<ReturnType<typeof contrast>> }> = [];
  try {
    const owner = await h.create("contrast"); const page = await owner.launch();
    const source = join(h.packageRoot, "catalog", "skills", "quick-notes", "1.1.0", "SKILL.md");
    const validSource = await readFile(source, "utf8");
    await page.getByRole("link", { name: "Settings", exact: true }).click();
    const nav = page.getByRole("navigation", { name: "Settings navigation" });
    await nav.getByRole("button", { name: "Appearance", exact: true }).click(); await nav.getByRole("button", { name: "Theme", exact: true }).click();
    // Enumerate actual supported controls, not a second hardcoded palette table.
    const themes = await page.locator(".appearance-theme-card").evaluateAll((nodes) => nodes.map((node) => node.getAttribute("aria-label")!));
    expect(themes).toHaveLength(13);
    for (const theme of themes) for (const mode of ["Dark", "Light"]) {
      await page.getByRole("radio", { name: theme, exact: true }).click(); await page.getByRole("radio", { name: mode, exact: true }).click();
      const save = page.getByRole("button", { name: "Save appearance", exact: true });
      if (await save.isEnabled()) { await save.click(); await expect(save).toBeDisabled(); }
      await expect(page.locator("html")).toHaveAttribute("data-appearance-mode", mode.toLowerCase());
      await writeFile(source, validSource);
      await skills(page); await preview(page, "1.0.0");
      await page.getByRole("button", { name: "Refresh Hub", exact: true }).focus(); await page.keyboard.press("Tab");
      measurements.push({ theme, mode, region: "panel", samples: await contrast(page, ".hub-panel") });
      await page.getByRole("button", { name: "Install skill", exact: true }).click(); await page.keyboard.press("Tab");
      measurements.push({ theme, mode, region: "modal", samples: await contrast(page, ".hub-dialog") });
      await page.keyboard.press("Escape");
      await writeFile(source, "corrupt contrast fixture\n");
      await page.getByRole("button", { name: "Preview quick-notes 1.1.0", exact: true }).click();
      await expect(page.getByRole("alert").filter({ hasText: "source no longer matches its verified pin" })).toBeVisible();
      await page.getByRole("button", { name: "Refresh Hub", exact: true }).focus(); await page.keyboard.press("Tab");
      measurements.push({ theme, mode, region: "error", samples: await contrast(page, ".hub-panel") });
      await page.getByRole("link", { name: "Settings", exact: true }).click();
      await nav.getByRole("button", { name: "Appearance", exact: true }).click(); await nav.getByRole("button", { name: "Theme", exact: true }).click();
    }
    await writeFile(testInfo.outputPath("hub-contrast.json"), JSON.stringify(measurements, null, 2));
    await testInfo.attach("hub-contrast", { path: testInfo.outputPath("hub-contrast.json"), contentType: "application/json" });
    const failures = measurements.flatMap(({ theme, mode, region, samples }) => samples.filter((sample) => sample.ratio < sample.minimum).map((sample) => ({ theme, mode, region, ...sample })));
    expect(failures.map(({ theme, mode, region, text, ratio }) => ({ theme, mode, region, text, ratio }))).toEqual([]);
    expect(h.requests).toHaveLength(0); expect(h.errors).toEqual([]);
  } finally { await h.close(); }
});

test("real CLI/Desktop scope isolation and stale/modified/source-pin confirmations preserve bytes", async ({}, testInfo) => {
  test.setTimeout(120_000);
  const h = await harness(testInfo);
  try {
    const a = await h.create("alpha"); const b = await h.create("beta");
    const documents = await Promise.all(["1.0.0", "1.1.0"].map((version) => readFile(join(h.packageRoot, "catalog", "skills", "quick-notes", version, "SKILL.md"), "utf8")));
    const hashes = documents.map((text) => createHash("sha256").update(text).digest("hex"));
    const projectBytes = (marker: string) => `---\nname: Quick Notes project\ndescription: Isolated project fixture\n---\n${marker}\n`;
    for (const [owner, marker] of [[a, "ALPHA_PROJECT_ONLY"], [b, "BETA_PROJECT_ONLY"]] as const) {
      const directory = join(owner.workspace, ".dragons", "skills", "quick-notes"); await mkdir(directory, { recursive: true });
      await writeFile(join(directory, "SKILL.md"), projectBytes(marker));
    }
    const install = (owner: typeof a) => owner.cli("skills", "hub", "install", "bundled", "quick-notes", "1.0.0", "--sha256", hashes[0]!, "--yes");
    const remove = (owner: typeof a, version: string, hash: string) => owner.cli("skills", "hub", "remove", "bundled", "quick-notes", version, "--sha256", hash, "--yes");
    expect(await install(a)).toContain("install committed");
    let page = await a.launch();
    await skills(page); await select(page, "USER"); await select(page, "PROJECT");
    const references = (await a.saved()).skills!;
    expect(references.map((item) => item.scope ?? "USER").sort()).toEqual(["PROJECT", "USER"]);
    expect(new Set(references.map((item) => item.digest)).size).toBe(2);
    const send = async (page: Page, marker: string) => {
      await page.getByRole("navigation", { name: "Desktop navigation" }).getByRole("button", { name: "Home", exact: true }).click();
      const count = h.requests.length; await page.locator("#prompt").fill(marker); await page.locator("#send").click();
      await expect.poll(() => h.requests.length).toBe(count + 1); await expect(page.locator("#send")).toBeEnabled();
      await expect(page.locator("#error")).toHaveText("");
      return JSON.stringify(h.requests.at(-1)!.messages.filter((item) => item.role === "system"));
    };
    let context = await send(page, "both-scopes");
    expect(context).toContain("ALPHA_PROJECT_ONLY"); expect(context).toContain("Do not invent sources."); expect(context).not.toContain("BETA_PROJECT_ONLY");
    await skills(page); await preview(page, "1.1.0"); await page.getByRole("button", { name: "Update skill", exact: true }).click();
    // A different real CLI process commits after the Desktop preview, before consent.
    expect(await a.cli("skills", "hub", "update", "bundled", "quick-notes", "1.1.0", "--sha256", hashes[1]!, "--expected-version", "1.0.0", "--expected-sha256", hashes[0]!, "--yes")).toContain("update committed");
    await page.getByRole("dialog").getByRole("button", { name: "Confirm update", exact: true }).click();
    await expect(page.getByRole("alert").filter({ hasText: "The inspected revision changed" })).toBeVisible();
    expect(await readFile(a.skillPath, "utf8")).toBe(documents[1]); expect((await a.saved()).skills).toEqual(references);
    context = await send(page, "stale-user-still-project"); expect(context).toContain("ALPHA_PROJECT_ONLY"); expect(context).not.toContain("State uncertainty rather than inventing sources.");
    await skills(page); await select(page, "USER");
    context = await send(page, "explicit-reselection"); expect(context).toContain("ALPHA_PROJECT_ONLY"); expect(context).toContain("State uncertainty rather than inventing sources.");
    const selected = (await a.saved()).skills;
    await skills(page); await preview(page, "1.1.0"); await page.getByRole("button", { name: "Remove installed skill", exact: true }).click();
    const edited = documents[1] + "\nExternal author edit must survive.\n"; await writeFile(a.skillPath, edited);
    await page.getByRole("dialog").getByRole("button", { name: "Confirm remove", exact: true }).click();
    await expect(page.getByRole("alert").filter({ hasText: "Local changes are protected" })).toBeVisible();
    expect(await readFile(a.skillPath, "utf8")).toBe(edited); expect((await a.saved()).skills).toEqual(selected);
    await expect(remove(a, "1.1.0", hashes[1]!)).rejects.toThrow(/MODIFIED_INSTALLATION/);
    expect(await readFile(a.skillPath, "utf8")).toBe(edited);
    // Restore only disposable fixture bytes, then prove Hub removal never removes PROJECT.
    await writeFile(a.skillPath, documents[1]!); expect(await remove(a, "1.1.0", hashes[1]!)).toContain("remove committed");
    context = await send(page, "removed-user-still-project"); expect(context).toContain("ALPHA_PROJECT_ONLY"); expect(context).not.toContain("State uncertainty rather than inventing sources.");
    expect(await readFile(join(a.workspace, ".dragons", "skills", "quick-notes", "SKILL.md"), "utf8")).toBe(projectBytes("ALPHA_PROJECT_ONLY"));
    expect((await a.saved()).skills).toEqual(selected);
    // Preview verified source, corrupt only its disposable package copy, confirm.
    await install(a); await skills(page); await preview(page, "1.1.0"); await page.getByRole("button", { name: "Update skill", exact: true }).click();
    const source = join(h.packageRoot, "catalog", "skills", "quick-notes", "1.1.0", "SKILL.md"); await writeFile(source, "corrupt fixture source\n");
    await page.getByRole("dialog").getByRole("button", { name: "Confirm update", exact: true }).click();
    await expect(page.getByRole("alert").filter({ hasText: "source no longer matches its verified pin" })).toBeVisible();
    expect(await readFile(a.skillPath, "utf8")).toBe(documents[0]); expect(await readFile(source, "utf8")).toBe("corrupt fixture source\n");
    await expect(a.cli("skills", "hub", "show", "bundled", "quick-notes", "1.1.0")).rejects.toThrow(/SOURCE_CHANGED/);
    const alphaSession = (await a.saved()).id;
    expect(await b.cli("skills", "hub", "list")).toContain("not_installed");
    page = await b.launch();
    await expect(page.getByRole("button", { name: `Resume session ${alphaSession}`, exact: true })).toHaveCount(0);
    expect((await b.saved()).skills ?? []).toEqual([]);
    await skills(page); await expect(page.getByRole("region", { name: "USER skills", exact: true })).toContainText("No items in this scope.");
    await select(page, "PROJECT");
    context = await send(page, "beta-isolation"); expect(context).toContain("BETA_PROJECT_ONLY"); expect(context).not.toContain("ALPHA_PROJECT_ONLY"); expect(context).not.toContain("Do not invent sources.");
    expect(await install(b)).toContain("install committed"); expect(await remove(b, "1.0.0", hashes[0]!)).toContain("remove committed");
    expect(await readFile(a.skillPath, "utf8")).toBe(documents[0]); expect((await a.saved()).skills).toEqual(selected);
    await expect(b.cli("skills", "activate", "quick-notes", "--session", alphaSession)).rejects.toThrow();
    expect(h.requests).toHaveLength(5); expect(h.errors).toEqual([]);
  } finally { await h.close(); }
});
