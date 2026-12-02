import { test, expect, _electron as electron } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { mkdtemp, mkdir, realpath, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { getDragonsConfigPath, saveDragonsConfig } from "../../../dist/config.js";
import { createDragonsProfileStore } from "../../../dist/profiles.js";

type RequestWindow = { dragons: { request(input: { type: string }): Promise<{ ok: boolean; value?: unknown }> } };

test("production packaged entry opens the app without project selection", async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), "dragons-home-e2e-")));
  const home = join(root, "home");
  const workspace = join(root, "electron", "workspace");
  await mkdir(home);
  const env: Record<string, string> = { HOME: home, USERPROFILE: home, DRAGONS_E2E_ROOT: root };
  for (const key of ["PATH", "TMPDIR", "TMP", "TEMP"]) if (process.env[key]) env[key] = process.env[key]!;
  const profiles = createDragonsProfileStore({ configPath: getDragonsConfigPath({ homeDirectory: home, platform: process.platform }) });
  const profile = await profiles.select(`e2e-${randomUUID()}`);
  await saveDragonsConfig({ provider: "local", model: "fixture-home", localEndpoint: "http://127.0.0.1:1/v1" }, profile.configPath);
  const app = await electron.launch({ args: [resolve("tests/fixtures/desktop-home-app.mjs")], env });
  try {
    const page = await app.firstWindow();
    await expect(page.getByRole("navigation", { name: "Desktop navigation", exact: true })).toBeVisible();
    await expect(page.locator("#desktop-workspace")).toBeAttached();
    await expect(page.getByRole("button", { name: "Open project", exact: true })).toHaveCount(0);
    expect((await stat(workspace)).isDirectory()).toBe(true);
    expect(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length)).toBe(1);
    const startup = await page.evaluate(() => (window as unknown as RequestWindow).dragons.request({ type: "desktop_startup" }));
    expect(startup).toEqual({ ok: true, value: { mode: "workspace" } });
  } finally {
    await app.close();
    await rm(root, { recursive: true, force: true });
  }
});
