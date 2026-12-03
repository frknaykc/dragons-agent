import { expect, test, _electron as electron, type Page } from "@playwright/test";
import { mkdir, mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { getDragonsConfigPath, saveDragonsConfig } from "../../../dist/config.js";
import { createDragonsProfileStore } from "../../../dist/profiles.js";

// Production Electron entry, actual picker, no injected runtime, key or provider calls.
test("local profile picker reopens the workspace with demo Statistics and restores the original profile", async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), "dragons-profile-switch-")));
  let app: Awaited<ReturnType<typeof electron.launch>> | undefined;
  try {
    const home = join(root, "home"); const workspace = join(root, "project");
    await Promise.all([home, workspace].map(path => mkdir(path)));
    const env: Record<string, string> = { HOME: home, USERPROFILE: home, APPDATA: join(home, "AppData"), LOCALAPPDATA: join(home, "Local"),
      XDG_CONFIG_HOME: join(home, ".config"), XDG_CACHE_HOME: join(home, ".cache") };
    for (const key of ["PATH", "TMPDIR", "TMP", "TEMP", "SystemRoot", "DISPLAY", "XAUTHORITY"]) if (process.env[key]) env[key] = process.env[key]!;
    const store = createDragonsProfileStore({ configPath: getDragonsConfigPath({ homeDirectory: home, xdgConfigHome: env.XDG_CONFIG_HOME!, appData: env.APPDATA! }) });
    const original = await store.active();
    const demo = await store.create("demo");
    await mkdir(join(dirname(demo.configPath), ".statistics-sample-v1"));
    for (const path of [store.paths(original).configPath, demo.configPath]) {
      await saveDragonsConfig({ provider: "local", model: "test-offline", localEndpoint: "http://127.0.0.1:1/v1" }, path);
    }
    app = await electron.launch({ args: [resolve("desktop/main.mjs"), `--user-data-dir=${join(home, "electron")}`], cwd: workspace, env });
    async function switchTo(page: Page, from: string, to: string) {
      await page.getByLabel(`Active profile: ${from}`, { exact: true }).click();
      const chip = page.getByRole("radio", { name: `Switch to profile ${to}`, exact: true });
      const [next] = await Promise.all([app!.waitForEvent("window", { timeout: 12000 }), chip.click().catch(error => {
        // The real click destroys its own target before Playwright's post-click acknowledgement.
        if (!page.isClosed()) throw error;
      })]);
      await expect(next.getByLabel(`Active profile: ${to}`, { exact: true })).toBeVisible();
      expect(page.isClosed()).toBe(true);
      expect(await app!.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length)).toBe(1);
      expect(await store.active()).toBe(to);
      return next;
    }
    async function statistics(page: Page) {
      await page.getByRole("button", { name: "Statistics", exact: true }).click();
      await expect(page.getByRole("heading", { name: "Statistics", exact: true })).toBeVisible();
      return page.evaluate(async () => {
        const host = (window as unknown as { dragons: { request(command: { type: "statistics_read" }): Promise<{ ok: boolean; value?: { totalTokens: { value: number | null }; demo?: unknown } }> } }).dragons;
        const result = await host.request({ type: "statistics_read" });
        if (!result.ok || !result.value) throw new Error("Statistics read failed");
        return { total: result.value.totalTokens.value, sample: result.value.demo !== undefined };
      });
    }
    const first = await app.firstWindow();
    const prompt = first.getByRole("textbox", { name: "Coding request" });
    await prompt.fill("unsent original draft");
    const menu = first.getByLabel(`Active profile: ${original}`, { exact: true });
    await menu.click();
    await first.getByRole("radio", { name: "Switch to profile demo", exact: true }).click();
    await expect(first.getByText("Profile not switched.", { exact: false }).first()).toBeAttached();
    await expect(prompt).toHaveValue("unsent original draft");
    expect(await store.active()).toBe(original);
    await menu.click(); await prompt.fill("");
    const sample = await switchTo(first, original, "demo");
    expect(await statistics(sample)).toEqual({ total: 395617, sample: true });
    await expect(sample.getByRole("group", { name: "Key measurements" })).toContainText("395,617");
    const restored = await switchTo(sample, "demo", original);
    const totals = await statistics(restored);
    expect(totals.sample).toBe(false);
    expect(totals.total).not.toBe(395617);
    await expect(restored.getByRole("group", { name: "Key measurements" })).not.toContainText("395,617");
  } finally {
    try { await app?.close(); } finally { await rm(root, { recursive: true, force: true }); }
  }
});
