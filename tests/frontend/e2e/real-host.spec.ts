import { test, expect, _electron as electron, type Page } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { createServer } from "node:http";
import { access, mkdtemp, mkdir, readFile, readdir, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

type ProviderRequest = { model: string; messages: Array<{ role: string; content?: unknown }>; tools?: Array<{ function: { name: string; parameters: unknown } }> };
type SettingsSnapshot = {
  version: number; revision: string; profile: string;
  appearance: { compactLayout: boolean; sidebarRight: boolean; hudMode: boolean; sidebarWidth: number; inspectorWidth: number };
  defaults: { provider: string; model: string; reasoning: string };
};
async function request<T>(page: Page, command: Record<string, string>) {
  return page.evaluate(async (message) => {
    const bridge = (window as unknown as { dragons: { request(input: unknown): Promise<{ ok: boolean; value?: unknown; error?: unknown }> } }).dragons;
    return bridge.request(message);
  }, command) as Promise<{ ok: boolean; value?: T; error?: unknown }>;
}
async function savedSettings(page: Page): Promise<SettingsSnapshot> {
  const reply = await request<SettingsSnapshot>(page, { type: "settings_read" });
  expect(reply.ok, JSON.stringify(reply)).toBe(true);
  return reply.value!;
}

// This deliberately uses the installed Electron executable and production host,
// sandbox/preload, IPC, Local HTTP adapter, coding tools and profile persistence.
// Only the provider's loopback HTTP responses and disposable workspace are fakes.
test("real trusted host: visible window, bounded Files/context, read-only Git, WRITE consent, cancellation and saved restart defaults", async ({}, testInfo) => {
  test.setTimeout(120_000);
  const root = await realpath(await mkdtemp(join(tmpdir(), "dragons-real-host-e2e-")));
  const profile = `e2e-${randomUUID()}`;
  const workspace = join(root, "workspace");
  const requests: ProviderRequest[] = [];
  const providerErrors: string[] = [];
  let waiting = 0;
  let cancelled = 0;
  const server = createServer(async (incoming, response) => {
    try {
      if (incoming.method !== "POST" || incoming.url !== "/v1/chat/completions" || incoming.headers.authorization !== undefined) {
        throw new Error("Unexpected provider route or authorization header");
      }
      const chunks: Buffer[] = [];
      let bytes = 0;
      for await (const chunk of incoming) {
        bytes += chunk.length;
        if (bytes > 2 * 1024 * 1024) throw new Error("Fixture provider request limit exceeded");
        chunks.push(Buffer.from(chunk));
      }
      const input = JSON.parse(Buffer.concat(chunks).toString("utf8")) as ProviderRequest;
      requests.push(input);
      const latestUser = [...input.messages].reverse().find((message) => message.role === "user");
      const task = typeof latestUser?.content === "string" ? latestUser.content : JSON.stringify(latestUser?.content);
      response.writeHead(200, { "content-type": "text/event-stream" });
      if (task?.includes("fixture-wait")) {
        waiting++;
        response.on("close", () => { if (!response.writableEnded) cancelled++; });
        response.write(": waiting for runtime cancellation\n\n");
        return;
      }
      const write = task?.includes("fixture-write-deny") ? "denied.txt"
        : task?.includes("fixture-write-allow") ? "approved.txt" : undefined;
      const continuing = input.messages.at(-1)?.role === "tool";
      const delta = write && !continuing ? { tool_calls: [{ index: 0, id: `write-${requests.length}`, type: "function",
        function: { name: "write_file", arguments: JSON.stringify({ path: write, content: "real runtime approved\n" }) } }] }
        : { content: "Loopback provider completed." };
      response.end(`data: ${JSON.stringify({ id: `real-host-${requests.length}`, choices: [{ index: 0, delta,
        finish_reason: write && !continuing ? "tool_calls" : "stop" }] })}\n\ndata: [DONE]\n\n`);
    } catch (error) {
      providerErrors.push(String(error));
      response.writeHead(500); response.end("Fixture rejected request");
    }
  });
  let application: Awaited<ReturnType<typeof electron.launch>> | undefined;
  const pageErrors: string[] = [];
  const rendererNetwork: string[] = [];
  try {
    await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("Loopback server has no port");
    await mkdir(join(root, "home"));
    const env: Record<string, string> = {
      DRAGONS_REAL_HOST_ROOT: root, DRAGONS_REAL_HOST_PROFILE: profile,
      DRAGONS_REAL_HOST_ENDPOINT: `http://127.0.0.1:${address.port}/v1`,
      HOME: join(root, "home"), USERPROFILE: join(root, "home"),
      XDG_CONFIG_HOME: join(root, "home", ".config"), XDG_CACHE_HOME: join(root, "home", ".cache"),
      GIT_CONFIG_NOSYSTEM: "1",
    };
    // Never forward provider keys, real profile locations, proxy or NODE_OPTIONS.
    for (const key of ["PATH", "TMPDIR", "TMP", "TEMP", "SystemRoot", "DISPLAY", "XAUTHORITY"]) {
      if (process.env[key]) env[key] = process.env[key]!;
    }
    const launch = async () => {
      application = await electron.launch({ args: [resolve("tests/fixtures/desktop-real-host-app.mjs")], env });
      const page = await application.firstWindow();
      page.on("pageerror", (error) => pageErrors.push(error.message));
      page.on("request", (item) => { if (/^https?:/.test(item.url())) rendererNetwork.push(item.url()); });
      await expect(page.locator("#create")).toBeEnabled();
      await expect.poll(async () => application!.browserWindow(page).then((window) => window.evaluate((win) => win.isVisible()))).toBe(true);
      expect(await application.browserWindow(page).then((window) => window.evaluate((win) => win.isMinimized()))).toBe(false);
      expect(await page.evaluate(() => [typeof (window as unknown as { require?: unknown }).require,
        typeof (window as unknown as { process?: unknown }).process])).toEqual(["undefined", "undefined"]);
      return page;
    };
    let page = await launch();
    const exists = (name: string) => access(join(workspace, name)).then(() => true, () => false);
    const send = async (task: string) => {
      await page.locator("#prompt").fill(task);
      await page.locator("#send").click();
    };
    await page.locator("#create").click();
    await expect(page.locator("#send")).toBeEnabled();
    await expect(page.locator(".status-model")).toHaveText("fixture-before");

    await test.step("real bounded preview, privacy rejection, inert markup and context insertion", async () => {
      await page.getByRole("button", { name: "Open right sidebar", exact: true }).click();
      await expect(page.locator('#files-list button[data-file-name="notes.md"]')).toBeVisible();
      await expect(page.locator('#files-list button[data-file-name=".env"]')).toHaveCount(0);
      await expect(page.locator('#files-list button[data-file-name="outside-link.txt"]')).toHaveCount(0);
      for (const path of [".env", "outside-link.txt", "../outside.txt", "oversized.txt", "binary.txt"]) {
        const reply = await request(page, { type: "workspace_preview", path });
        expect(reply.ok, `Preview must reject ${path}`).toBe(false);
        expect(JSON.stringify(reply)).not.toMatch(/must-not-cross-ipc|OUTSIDE_SENTINEL|FIXTURE_PRIVATE_VALUE/);
        expect(JSON.stringify(reply)).not.toContain(root);
      }
      await page.locator('#files-list button[data-file-name="oversized.txt"]').click();
      await expect(page.locator("#preview-status")).toHaveText("Preview unavailable.");
      await expect(page.locator("#context-file")).toBeDisabled();
      await page.locator('#files-list button[data-file-name="bounded.md"]').click();
      await expect(page.locator("#file-preview")).toContainText("bounded-prefix");
      expect((await page.locator("#file-preview").textContent())!.length).toBeLessThanOrEqual(2048);
      await expect(page.locator("#file-preview")).not.toContainText("NOT_IN_PREVIEW");
      await page.locator('#files-list button[data-file-name="hostile.md"]').click();
      await expect(page.locator("#file-preview")).toContainText("<img src=");
      await expect(page.locator(".inspector-text-preview img")).toHaveCount(0);
      expect(await page.evaluate(() => (globalThis as unknown as { previewExecuted?: boolean }).previewExecuted)).toBeUndefined();
      await page.locator('#files-list button[data-file-name="notes.md"]').click();
      await expect(page.locator("#file-preview")).toHaveText("# Real host notes\nBounded context acceptance.\n");
      await expect(page.locator("#context-file")).toBeEnabled();
      await page.locator("#context-file").click();
      await expect(page.locator("#prompt")).toHaveValue("@file(notes.md) ");
      expect(requests).toHaveLength(0); // Preview/context selection does not send data.
      await page.locator("#prompt").fill("@file(notes.md) fixture-context");
      await page.locator("#send").click();
      await expect(page.locator("#messages")).toContainText("Loopback provider completed.");
      await expect(page.locator("#send")).toBeEnabled();
      expect(requests).toHaveLength(1);
      expect(JSON.stringify(requests[0]!.messages)).toContain("Bounded context acceptance.");
      expect(requests[0]!.model).toBe("fixture-before");
    });

    await test.step("read-only Git status and actual unfiltered worktree diff", async () => {
      const before = await Promise.all([".git/index", ".git/HEAD", "tracked.txt"].map((name) => readFile(join(workspace, name))));
      await page.getByRole("tablist", { name: "Right sidebar" }).getByRole("tab", { name: "Review", exact: true }).click();
      await page.locator('#git-list [title="tracked.txt"]').click();
      await expect(page.locator("#git-diff")).toContainText("-before review");
      await expect(page.locator("#git-diff")).toContainText("+after review");
      await expect(page.getByRole("button", { name: "Commit changes", exact: true })).toBeDisabled();
      await expect(page.locator("#git-pane").getByRole("button", { name: "Discard", exact: true })).toBeDisabled();
      const after = await Promise.all([".git/index", ".git/HEAD", "tracked.txt"].map((name) => readFile(join(workspace, name))));
      expect(after).toEqual(before);
      expect(requests).toHaveLength(1);
      await page.screenshot({ path: testInfo.outputPath("real-host-readonly-review.png") });
      await page.getByRole("button", { name: "Close right sidebar", exact: true }).click();
    });

    await test.step("production write_file is denied before mutation and writes only after approval", async () => {
      await send("fixture-write-deny");
      await expect(page.locator("#approval")).toBeVisible();
      await expect(page.locator("#approval")).toContainText("write_file");
      expect(await exists("denied.txt")).toBe(false);
      await page.locator("#deny").click();
      await expect(page.locator("#send")).toBeEnabled();
      expect(await exists("denied.txt")).toBe(false);
      await expect(page.locator(".tool-summary").last()).toHaveAccessibleName("write_file WRITE Denied");
      await page.locator(".tool-summary").last().click();
      await expect(page.locator("#messages")).toContainText("Authorization denied for write_file.");
      await send("fixture-write-allow");
      await expect(page.locator("#approval")).toBeVisible();
      expect(await exists("approved.txt")).toBe(false);
      await page.locator("#allow").click();
      await expect(page.locator("#send")).toBeEnabled();
      expect(await readFile(join(workspace, "approved.txt"), "utf8")).toBe("real runtime approved\n");
      await expect(page.locator(".tool-summary").last()).toHaveAccessibleName("write_file WRITE Completed");
      // Mutate only the disposable fixture after completion. Opening a historical
      // card must not recompute its bytes from the later worktree.
      await writeFile(join(workspace, "approved.txt"), "later fixture text\n");
      const summary = page.locator(".tool-summary").last();
      await expect(summary).toHaveAttribute("aria-expanded", "false");
      await summary.focus(); await page.keyboard.press("Enter");
      const rows = page.getByRole("region", { name: "Patch rows for approved.txt", exact: true });
      await expect(rows).toBeVisible(); await expect(rows).toContainText("+real runtime approved");
      await expect(rows).not.toContainText("later fixture text");
      await expect(summary).toBeFocused();
      await page.screenshot({ path: testInfo.outputPath("real-host-historical-patch.png") });
      await page.keyboard.press("Space"); await expect(rows).toHaveCount(0);
      await expect(summary).toBeFocused(); await expect(summary).toHaveAttribute("aria-expanded", "false");
      const tool = requests.find((item) => item.tools?.some((candidate) => candidate.function.name === "write_file"))!
        .tools!.find((candidate) => candidate.function.name === "write_file")!;
      expect(tool.function.parameters).toMatchObject({ required: ["path", "content"], additionalProperties: false });
    });

    await test.step("cancel aborts the actual in-flight Local HTTP stream", async () => {
      await send("fixture-wait");
      await expect.poll(() => waiting).toBe(1);
      await expect(page.locator("#cancel")).toBeEnabled();
      await page.locator("#cancel").click();
      await expect.poll(() => cancelled).toBe(1);
      await expect(page.locator("#send")).toBeEnabled();
      await expect(page.locator(".run-indicator")).toHaveText("Idle");
      await expect(page.locator("#approval")).toBeHidden();
      expect(await exists("denied.txt")).toBe(false);
    });

    const appearance = { compactLayout: true, sidebarRight: true, hudMode: true, sidebarWidth: 256, inspectorWidth: 384 };
    await test.step("save actual profile appearance and model defaults through Settings UI", async () => {
      await page.getByRole("navigation", { name: "Desktop navigation" }).getByRole("link", { name: "Settings", exact: true }).click();
      const initial = await savedSettings(page);
      expect(initial.profile).toBe(profile);
      expect(initial.defaults).toMatchObject({ provider: "local", model: "fixture-before", reasoning: "default" });
      await page.getByLabel("Default provider", { exact: true }).selectOption("local");
      const model = page.getByLabel("Default model", { exact: true });
      if (await model.evaluate((element) => element.tagName) === "SELECT") await model.selectOption("qwen2.5-coder:7b");
      else await model.fill("qwen2.5-coder:7b");
      await expect(page.getByLabel("Default reasoning", { exact: true })).toHaveValue("default");
      await page.getByRole("button", { name: "Save profile defaults", exact: true }).click();
      await expect.poll(async () => (await savedSettings(page)).defaults.model).toBe("qwen2.5-coder:7b");
      await expect(page.locator(".status-model")).toHaveText("fixture-before"); // Existing runtime is unchanged.
      await page.getByRole("navigation", { name: "Settings navigation" }).getByRole("button", { name: "Appearance", exact: true }).click();
      await page.getByRole("button", { name: "Window & layout", exact: true }).click();
      await page.getByRole("switch", { name: "Compact workspace spacing", exact: true }).check();
      await page.getByRole("switch", { name: "Sidebar on the right", exact: true }).check();
      await page.getByRole("switch", { name: "HUD mode", exact: true }).check();
      await page.getByRole("spinbutton", { name: "Sidebar width", exact: true }).fill("256");
      await page.getByRole("spinbutton", { name: "Inspector width", exact: true }).fill("384");
      await page.getByRole("button", { name: "Save appearance", exact: true }).click();
      await expect.poll(async () => (await savedSettings(page)).appearance).toEqual(appearance);
      expect((await savedSettings(page)).revision).not.toBe(initial.revision);
      await page.getByRole("spinbutton", { name: "Sidebar width", exact: true }).fill("300");
      await page.getByRole("button", { name: "Discard unsaved changes", exact: true }).click();
      await expect(page.getByRole("spinbutton", { name: "Sidebar width", exact: true })).toHaveValue("256");
    });

    await test.step("native window close and fresh process restore saved profile, appearance and Local model", async () => {
      const closed = application!.waitForEvent("close");
      await application!.browserWindow(page).then((window) => window.evaluate((win) => win.close()));
      await closed;
      application = undefined;
      page = await launch();
      const saved = await savedSettings(page);
      expect(saved.profile).toBe(profile);
      expect(saved.appearance).toEqual(appearance);
      expect(saved.defaults).toEqual({ provider: "local", model: "qwen2.5-coder:7b", reasoning: "default" });
      await expect(page.locator(".desktop-app")).toHaveClass(/\bcompact\b/);
      await expect(page.locator(".conversation-toolbar")).toBeHidden();
      await expect.poll(() => page.evaluate(() => [
        document.documentElement.style.getPropertyValue("--sidebar-width"),
        document.documentElement.style.getPropertyValue("--inspector-width"),
      ])).toEqual(["256px", "384px"]);
      const sidebar = page.getByRole("complementary", { name: "Session navigation" });
      await expect(sidebar).toBeVisible();
      expect((await sidebar.boundingBox())!.width).toBeCloseTo(256, 1);
      expect((await sidebar.boundingBox())!.x).toBeGreaterThan((await page.locator(".conversation").boundingBox())!.x);
      await page.locator("#create").click();
      await expect(page.locator("#send")).toBeEnabled();
      await expect(page.locator(".status-model")).toHaveText("qwen2.5-coder:7b");
      await send("fixture-after-restart");
      await expect(page.locator("#messages")).toContainText("Loopback provider completed.");
      await expect(page.locator("#send")).toBeEnabled();
      expect(requests.at(-1)!.model).toBe("qwen2.5-coder:7b");
      await page.getByRole("navigation", { name: "Desktop navigation" }).getByRole("link", { name: "Settings", exact: true }).click();
      await page.getByRole("navigation", { name: "Settings navigation" }).getByRole("button", { name: "Appearance", exact: true }).click();
      await page.getByRole("button", { name: "Window & layout", exact: true }).click();
      await expect(page.getByRole("switch", { name: "Compact workspace spacing", exact: true })).toBeChecked();
      await expect(page.getByRole("switch", { name: "Sidebar on the right", exact: true })).toBeChecked();
      await expect(page.getByRole("switch", { name: "HUD mode", exact: true })).toBeChecked();
      await expect(page.getByRole("spinbutton", { name: "Inspector width", exact: true })).toHaveValue("384");
      await page.screenshot({ path: testInfo.outputPath("real-host-restored-settings.png") });
      expect(await readFile(join(workspace, "approved.txt"), "utf8")).toBe("later fixture text\n");
      expect(await exists("denied.txt")).toBe(false);
    });
    expect(providerErrors).toEqual([]);
    expect(pageErrors).toEqual([]);
    expect(rendererNetwork).toEqual([]);
  } finally {
    await application?.close();
    server.closeAllConnections();
    await new Promise<void>((done) => server.close(() => done()));
    await rm(root, { recursive: true, force: true });
  }
});

test("real trusted host: confirmed message prefix excludes later turns and preserves source, draft and saved times", async ({}, testInfo) => {
  test.setTimeout(90_000);
  const root = await realpath(await mkdtemp(join(tmpdir(), "dragons-real-prefix-")));
  const profile = `e2e-${randomUUID()}`;
  const home = join(root, "home");
  const sessionDir = join(root, "settings", "profiles", profile, "sessions");
  const sessionFiles = async () => (await readdir(sessionDir)).filter(name => name.endsWith(".json")).sort();
  let app: Awaited<ReturnType<typeof electron.launch>> | undefined;
  try {
    await mkdir(home); await mkdir(join(root, "tmp"));
    const env: Record<string, string> = { HOME: home, USERPROFILE: home, XDG_CONFIG_HOME: join(home, ".config"),
      XDG_CACHE_HOME: join(home, ".cache"), TMPDIR: join(root, "tmp"), TMP: join(root, "tmp"), TEMP: join(root, "tmp"),
      DRAGONS_REAL_HOST_ROOT: root, DRAGONS_REAL_HOST_PROFILE: profile, DRAGONS_REAL_HOST_CHAT_ONLY: "1",
      DRAGONS_REAL_HOST_ENDPOINT: "http://127.0.0.1:9/v1", DRAGONS_REAL_HOST_TRACE: "1", GIT_CONFIG_NOSYSTEM: "1" };
    for (const key of ["PATH", "SystemRoot", "DISPLAY", "XAUTHORITY"]) if (process.env[key]) env[key] = process.env[key]!;
    const errors: string[] = [];
    const launch = async () => {
      app = await electron.launch({ args: [resolve("tests/fixtures/desktop-real-host-app.mjs")], env });
      const page = await app.firstWindow();
      page.on("pageerror", error => errors.push(error.message));
      page.on("request", req => { if (/^https?:/.test(req.url())) errors.push("Unexpected renderer network request"); });
      await expect(page.locator("#create")).toBeEnabled(); return page;
    };
    let page = await launch();
    const captured = () => app!.evaluate(() => (globalThis as unknown as { fixtureChatRequests: ProviderRequest[] }).fixtureChatRequests);
    const branchCommands = () => app!.evaluate(() => (globalThis as unknown as {
      fixtureCommandTrace: { phase: string; type: string }[];
    }).fixtureCommandTrace.filter(item => item.phase === "start" && item.type.startsWith("session_branch")).map(item => item.type));
    const send = async (text: string, reply: number) => {
      await page.locator("#prompt").fill(text); await page.locator("#send").click();
      await expect(page.locator(".chat-message.assistant").last()).toContainText(reply === 2 ? "Violet tunnel" : `Fixture assistant reply ${reply}.`);
      await expect(page.locator("#send")).toBeEnabled();
    };
    await page.locator("#create").click(); await expect(page.locator("#send")).toBeEnabled();
    const first = "Please explain the amber bridge fixture.";
    const later = "Inspect the violet tunnel fixture";
    const next = "Continue in the new chat";
    const sourceId = await page.locator("#resume-id").inputValue();
    const sourceRow = page.getByRole("complementary", { name: "Session navigation" })
      .getByRole("button", { name: `Resume session ${sourceId}`, exact: true });
    const title = sourceRow.locator("strong");
    await expect(title).toHaveText(`Session ${sourceId.slice(0, 8)}`);
    await send(first, 1);
    await expect(sourceRow).toHaveAttribute("aria-current", "true");
    await expect(title).toBeVisible();
    await expect(title).toHaveText("the amber bridge fixture");
    expect(await captured()).toHaveLength(1);
    await send(later, 2);
    await expect(title).toHaveText("the amber bridge fixture");
    expect(await captured()).toHaveLength(2);
    expect(await sessionFiles()).toEqual([`${sourceId}.json`]);
    const sourceFile = join(sessionDir, `${sourceId}.json`);
    const original = await readFile(sourceFile);
    const saved = JSON.parse(original.toString("utf8")) as { desktop: { title: string; titleProvenance: { kind: string } }; messages: {
      content: string; createdAt: string; role: string; timeProvenance: string;
    }[] };
    expect(saved.desktop).toMatchObject({ title: "the amber bridge fixture", titleProvenance: { kind: "auto" } });
    const rows = saved.messages;
    expect(rows.map(r => r.content)).toEqual([first, "Fixture assistant reply 1.", later, expect.stringContaining("## Violet tunnel")]);
    const assertTimes = async () => {
      for (const row of rows) {
        const user = row.role === "user";
        expect(row.timeProvenance).toBe(user ? "host_submission" : "host_completion");
        const time = page.locator(".chat-message").nth(rows.indexOf(row)).locator("time");
        await expect(time).toHaveAttribute("datetime", row.createdAt);
        await expect(time).toHaveAccessibleDescription(user ? /^Submitted:/ : /^Completed:/);
      }
    };
    await assertTimes();
    const selected = page.locator(".chat-message.assistant").filter({ hasText: "Fixture assistant reply 1." });
    const branch = selected.getByRole("button", { name: "Branch from this message", exact: true });
    await expect.soft(branch, "The earlier live row regains a verified branch point after the second commit").toBeVisible();
    await page.getByRole("button", { name: `Resume session ${sourceId}`, exact: true }).click();
    await expect(page.locator("#session")).toContainText("saved conversation restored");
    await assertTimes();
    await expect(branch, "The restored selected row exposes its verified branch point").toBeVisible();
    const draft = "Unsent amber draft";
    await page.locator("#prompt").fill(draft); await branch.click();
    await expect(selected.getByRole("status")).toContainText("Your draft was kept");
    await expect(page.locator("#prompt")).toHaveValue(draft);
    const dialog = page.getByRole("alertdialog", { name: "Create a new chat?" });
    await expect(dialog).toHaveCount(0);
    await page.locator("#prompt").fill(""); await branch.focus(); await branch.press("Enter");
    await expect(dialog).toContainText("Later messages are excluded");
    await expect(dialog).toContainText("The source chat stays unchanged");
    await expect(dialog).toContainText("0 messages omitted · 0 messages truncated · 0 bytes omitted");
    await expect(dialog.getByRole("button", { name: "Cancel" })).toBeFocused();
    await page.screenshot({ path: testInfo.outputPath("real-host-prefix-confirmation.png") });
    await page.keyboard.press("Escape"); await expect(branch).toBeFocused();
    expect(await branchCommands()).toEqual([]);
    expect(await sessionFiles()).toEqual([`${sourceId}.json`]); expect(await captured()).toHaveLength(2);
    await branch.click(); await dialog.getByRole("button", { name: "Create new chat", exact: true }).click();
    const open = page.getByRole("button", { name: "Open new chat", exact: true });
    await expect(open).toBeVisible();
    expect(await branchCommands()).toEqual(["session_branch_prefix"]);
    const targets = (await sessionFiles()).filter(name => name !== `${sourceId}.json`);
    expect(targets).toHaveLength(1);
    const targetId = targets[0]!.slice(0, -5);
    await expect(page.locator("#resume-id")).toHaveValue(sourceId);
    expect(await readFile(sourceFile)).toEqual(original); expect(await captured()).toHaveLength(2);
    await page.locator("#prompt").fill(draft); await open.click();
    await expect(page.locator("#error")).toContainText("Send or clear your draft");
    await expect(page.locator("#prompt")).toHaveValue(draft); await expect(page.locator("#resume-id")).toHaveValue(sourceId);
    await page.locator("#prompt").fill(""); await open.click();
    await expect(page.locator("#resume-id")).toHaveValue(targetId); await expect(page.locator("#send")).toBeEnabled();
    expect(await captured()).toHaveLength(2);
    await send(next, 3);
    const requests = await captured(); expect(requests).toHaveLength(3);
    const wire = JSON.stringify(requests[2]);
    const context = JSON.stringify(requests[2]!.messages);
    for (const retained of [first, "Fixture assistant reply 1.", next]) expect(context).toContain(retained);
    for (const excluded of [later, "## Violet tunnel", draft]) expect(wire).not.toContain(excluded);
    expect(await readFile(sourceFile)).toEqual(original);

    await app!.close(); app = undefined; page = await launch();
    await page.getByRole("button", { name: `Resume session ${sourceId}`, exact: true }).click();
    await expect(page.locator("#resume-id")).toHaveValue(sourceId);
    await assertTimes();
    expect(await captured()).toHaveLength(0); expect(await readFile(sourceFile)).toEqual(original);
    const chat = page.locator(".conversation");
    const answer = chat.locator(".chat-message.assistant").last();
    await expect(answer.getByRole("heading", { name: "Violet tunnel" })).toBeVisible();
    await expect(answer.locator("li code")).toHaveText("fixture.ts");
    await expect(answer.locator("pre")).toContainText('const tunnel = "violet";');
    await expect(chat.getByLabel("Imported historical context")).toHaveCount(0);
    await page.screenshot({ path: testInfo.outputPath("reopened-session.png") });
    expect(errors).toEqual([]);
  } finally {
    try { await app?.close(); } finally { await rm(root, { recursive: true, force: true }); }
  }
});
