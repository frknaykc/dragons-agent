import { test, expect, _electron as electron, type Page, type TestInfo } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import type { PluginManagementResult } from "../../../src/plugin-management-contracts.js";
import { contrast } from "./plugin-contrast.js";

type Inspection = Extract<PluginManagementResult, { action: "show" }>;
async function harness(testInfo: TestInfo) {
  const root = await realpath(await mkdtemp(join(tmpdir(), "dragons-plugin-boundaries-")));
  for (const name of ["home", "workspace", "tmp"]) await mkdir(join(root, name));
  const configPath = join(root, "settings", "config.json");
  const { createDragonsProfileStore } = await import(pathToFileURL(resolve("dist/profiles.js")).href);
  const { saveDragonsConfig } = await import(pathToFileURL(resolve("dist/config.js")).href);
  const { createPluginManagementService } = await import(pathToFileURL(resolve("dist/plugin-management.js")).href);
  const profiles = createDragonsProfileStore({ configPath });
  const services: Array<{ close(): Promise<void> }> = [];
  let app: Awaited<ReturnType<typeof electron.launch>> | undefined;
  const errors: string[] = [];
  const create = async () => {
    const profile = `e2e-${randomUUID()}`; const info = await profiles.create(profile);
    const profileRoot = join(root, "settings", "profiles", profile);
    await saveDragonsConfig({ provider: "local", model: "fixture", localEndpoint: "http://127.0.0.1:9/v1" }, info.configPath);
    const service = createPluginManagementService(profileRoot);
    services.push(service);
    const request = async (input: unknown) => service.request(input) as Promise<PluginManagementResult>;
    const show = async () => { const result = await request({ action: "show", source: "bundled", scope: "PROFILE", id: "hello", version: "1.1.0" }); expect(result).toMatchObject({ ok: true, action: "show" }); return result as Inspection; };
    const mutate = async (action: "install" | "enable" | "disable") => {
      const current = await show(); const entry = current.entry;
      const result = await request({ action, scope: "PROFILE", target: entry.target, expectedInstalled: entry.installed.state === "installed_unchanged" ? entry.installed.revision : null,
        expectedEnabled: entry.enablement.state === "enabled" || entry.enablement.state === "invalidated" ? entry.enablement.target : null, expectedEnablementRevision: current.enablementRevision, confirmed: true });
      expect(result).toMatchObject({ ok: true, action });
    };
    return { profile, profileRoot, show, mutate, service, installed: join(profileRoot, "plugins", "hello", "plugin.json"), enablement: join(profileRoot, "plugin-enablement.json") };
  };
  const launch = async (profile: string, protocolFixture = false) => {
    await app?.close();
    const env: Record<string, string> = { HOME: join(root, "home"), USERPROFILE: join(root, "home"), XDG_CONFIG_HOME: join(root, "home", "config"), XDG_CACHE_HOME: join(root, "home", "cache"), TMPDIR: join(root, "tmp"), TMP: join(root, "tmp"), TEMP: join(root, "tmp"), GIT_CONFIG_NOSYSTEM: "1", DRAGONS_REAL_HOST_ROOT: root, DRAGONS_REAL_HOST_PROFILE: profile, DRAGONS_REAL_HOST_TRACE: "1", DRAGONS_REAL_HOST_ENDPOINT: "http://127.0.0.1:9/v1" };
    for (const key of ["PATH", "SystemRoot", "DISPLAY", "XAUTHORITY"]) if (process.env[key]) env[key] = process.env[key]!;
    await writeFile(join(root, "initialized"), "ready\n");
    if (protocolFixture) env.DRAGONS_PLUGIN_PROTOCOL_FIXTURE = "1";
    app = await electron.launch({ args: [resolve("tests/fixtures/desktop-plugin-boundary-app.mjs")], env }); const page = await app.firstWindow();
    page.on("pageerror", (error) => errors.push(error.message)); page.on("request", (request) => { if (/^https?:/.test(request.url())) errors.push(`Renderer egress: ${request.url()}`); });
    await expect(page.locator("#create")).toBeEnabled(); await page.locator("#create").click(); await expect(page.locator("#send")).toBeEnabled();
    return page;
  };
  return { root, create, launch, errors, application: () => app!, async close() {
    try {
      if (app) {
        const diagnostic = await app.evaluate(() => ({
          trace: (globalThis as unknown as { fixtureCommandTrace: Array<{ type: string; code?: string }> }).fixtureCommandTrace,
          fetches: (globalThis as unknown as { fixturePluginFetches: number }).fixturePluginFetches,
        }));
        await testInfo.attach("plugin-boundary-command-trace", { body: JSON.stringify(diagnostic), contentType: "application/json" });
        expect(diagnostic.fetches).toBe(0); expect(diagnostic.trace.filter((entry) => entry.code === "BUSY")).toEqual([]);
      }
    } finally { await app?.close(); await Promise.all(services.map((service) => service.close())); await rm(root, { recursive: true, force: true }); }
  } };
}
async function plugins(page: Page) {
  await page.getByRole("navigation", { name: "Desktop navigation" }).getByRole("button", { name: "Tools", exact: true }).click();
  await page.getByRole("button", { name: "Plugins", exact: true }).click();
}
async function inspect(page: Page) {
  await page.getByRole("button", { name: "Inspect hello 1.1.0", exact: true }).click(); await expect(page.getByRole("region", { name: "Verified plugin details" })).toBeVisible();
}
async function appearance(page: Page) {
  await page.getByRole("link", { name: "Settings", exact: true }).click();
  const nav = page.getByRole("navigation", { name: "Settings navigation" });
  await nav.getByRole("button", { name: "Appearance", exact: true }).click(); await nav.getByRole("button", { name: "Theme", exact: true }).click();
}

test("Plugins computed effective text and focus contrast: 13 palettes in light/dark", async ({}, testInfo) => {
  test.setTimeout(180_000);
  const h = await harness(testInfo);
  const measurements: Array<{ theme: string; mode: string; region: string; samples: Awaited<ReturnType<typeof contrast>> }> = [];
  try {
    const owner = await h.create(); await owner.mutate("install"); const page = await h.launch(owner.profile);
    await appearance(page);
    const themes = await page.locator(".appearance-theme-card").evaluateAll((nodes) => nodes.map((node) => node.getAttribute("aria-label")!)); expect(themes).toHaveLength(13);
    for (const theme of themes) for (const mode of ["Dark", "Light"]) {
      await page.getByRole("radio", { name: theme, exact: true }).click(); await page.getByRole("radio", { name: mode, exact: true }).click();
      const save = page.getByRole("button", { name: "Save appearance", exact: true }); if (await save.isEnabled()) { await save.click(); await expect(save).toBeDisabled(); }
      await expect(page.locator("html")).toHaveAttribute("data-appearance-mode", mode.toLowerCase());
      await plugins(page); await inspect(page);
      await page.getByRole("button", { name: "Stage layout default" }).click(); await expect(page.getByRole("status").filter({ hasText: "Layout staged, not saved" })).toBeVisible();
      await page.getByRole("button", { name: "Refresh plugins" }).focus(); await page.keyboard.press("Tab");
      measurements.push({ theme, mode, region: "panel-inspection-contribution-draft", samples: await contrast(page, ".plugins-panel") });
      if (theme === themes[0]) {
        await page.getByRole("button", { name: "Stage layout default" }).scrollIntoViewIfNeeded();
        await page.screenshot({ path: testInfo.outputPath(`plugins-contribution-draft-${mode}.png`) });
      }
      await page.getByRole("button", { name: "Enable plugin", exact: true }).click(); await page.keyboard.press("Tab");
      measurements.push({ theme, mode, region: "consent", samples: await contrast(page, ".hub-dialog") });
      if (theme === themes[0] || theme === themes[themes.length - 1]) await page.screenshot({ path: testInfo.outputPath(`plugins-consent-${themes.indexOf(theme)}-${mode}.png`) });
      // Real external mutation makes this consent stale; no forged error DTO.
      await owner.mutate("enable");
      await page.getByRole("dialog").getByRole("button", { name: "Confirm enable", exact: true }).click(); await expect(page.getByRole("alert")).toContainText("CONFLICT");
      await page.getByRole("button", { name: "Refresh plugins" }).focus(); await page.keyboard.press("Tab");
      measurements.push({ theme, mode, region: "actionable-error", samples: await contrast(page, ".plugins-panel") });
      if (theme === themes[0]) await page.screenshot({ path: testInfo.outputPath(`plugins-error-${mode}.png`) });
      await expect(page.locator("#error")).toHaveText(""); await owner.mutate("disable"); await appearance(page);
      const discard = page.getByRole("button", { name: "Discard unsaved changes" }); if (await discard.isEnabled()) await discard.click();
    }
    await writeFile(testInfo.outputPath("plugins-contrast.json"), JSON.stringify(measurements, null, 2));
    await testInfo.attach("plugins-contrast", { path: testInfo.outputPath("plugins-contrast.json"), contentType: "application/json" });
    const failures = measurements.flatMap(({ theme, mode, region, samples }) => samples.filter((sample) => sample.ratio < sample.minimum).map((sample) => ({ theme, mode, region, ...sample })));
    expect(failures.map(({ theme, mode, region, text, ratio }) => ({ theme, mode, region, text, ratio }))).toEqual([]); expect(h.errors).toEqual([]);
  } finally { await h.close(); }
});

test("Plugins Electron renderer protocol fixture: adversarial text is inert and split unsupported", async ({}, testInfo) => {
  const h = await harness(testInfo);
  try {
    const owner = await h.create(); await owner.mutate("install"); const installed = await readFile(owner.installed); const enabled = await readFile(owner.enablement);
    const page = await h.launch(owner.profile, true); await appearance(page);
    const config = await readFile(join(owner.profileRoot, "config.json"));
    // Adversarial data enters only via the explicit test-only protocol wrapper.
    await plugins(page); await inspect(page);
    const contribution = page.getByRole("region", { name: "Installed plugin contribution" });
    await expect(contribution).toContainText("SPLIT_NOT_SUPPORTED"); await expect(contribution).toContainText("ACCENT_NOT_SUPPORTED");
    for (const label of ["Plugin sidebar panels", "Plugin details panels", "Plugin header slot", "Plugin status slot"]) await expect(page.locator(`[aria-label="${label}"]`)).toContainText('<img src="https://invalid.example/plugin-probe"');
    await expect(contribution.locator("img, script, iframe, a, style")).toHaveCount(0); await expect(contribution.getByRole("button", { name: /^Stage/ })).toHaveCount(0);
    expect(await page.evaluate(() => (globalThis as unknown as { pluginExecuted?: boolean }).pluginExecuted)).toBeUndefined();
    expect(await readFile(owner.installed)).toEqual(installed); expect(await readFile(owner.enablement)).toEqual(enabled); expect(await readFile(join(owner.profileRoot, "config.json"))).toEqual(config);
    expect(await owner.service.snapshot()).toMatchObject({ ok: true, snapshot: { tools: [] } });
    await page.screenshot({ path: testInfo.outputPath("plugins-protocol-inert-text.png") }); expect(h.errors).toEqual([]); await expect(page.locator("#error")).toHaveText("");
    await contribution.getByText("Split layout unsupported (SPLIT_NOT_SUPPORTED). No layout applied.", { exact: true }).scrollIntoViewIfNeeded();
    await page.screenshot({ path: testInfo.outputPath("plugins-protocol-unsupported.png") });
    await appearance(page); await expect(page.getByRole("button", { name: "Discard unsaved changes" })).toBeDisabled();
  } finally { await h.close(); }
});

test("Plugins actual host: separate profiles and corrupt enabled pin preserve bytes and reject run admission", async ({}, testInfo) => {
  const h = await harness(testInfo);
  try {
    const alpha = await h.create(); const beta = await h.create(); await alpha.mutate("install"); await alpha.mutate("enable");
    const enabled = await readFile(alpha.enablement); const corrupt = Buffer.from('{"apiVersion":1,"id":"hello","version":"broken"}\n'); await writeFile(alpha.installed, corrupt);
    let page = await h.launch(beta.profile); await plugins(page); await inspect(page);
    await expect(page.getByRole("region", { name: "Verified plugin details" })).toContainText("Not installed (verified absence)");
    await expect(page.getByRole("button", { name: "Install plugin", exact: true })).toBeVisible(); expect((await beta.show()).entry.enablement).toEqual({ state: "disabled" });
    expect(await readFile(alpha.installed)).toEqual(corrupt); expect(await readFile(alpha.enablement)).toEqual(enabled);
    page = await h.launch(alpha.profile); await plugins(page); await inspect(page);
    const detail = page.getByRole("region", { name: "Verified plugin details" }); await expect(detail).toContainText("Installation unavailable"); await expect(detail).toContainText("not absence");
    for (const action of ["Install", "Update", "Enable", "Disable", "Remove"]) await expect(detail.getByRole("button", { name: `${action} plugin`, exact: true })).toHaveCount(0);
    await expect(page.getByRole("region", { name: "Installed plugin contribution" })).toHaveCount(0);
    expect(await alpha.service.snapshot()).toMatchObject({ ok: false, error: { code: "CORRUPT_INSTALLATION" } });
    await page.getByRole("navigation", { name: "Desktop navigation" }).getByRole("button", { name: "Home", exact: true }).click(); await page.locator("#prompt").fill("corrupt-pin-admission"); await page.locator("#send").click();
    await expect(page.locator("#error")).toHaveText("Desktop run failed.");
    expect(await h.application().evaluate(() => (globalThis as unknown as { fixturePluginFetches: number }).fixturePluginFetches)).toBe(0);
    await expect(page.locator("#send")).toBeEnabled(); expect(await readFile(alpha.installed)).toEqual(corrupt); expect(await readFile(alpha.enablement)).toEqual(enabled);
    expect((await beta.show()).entry.installed).toEqual({ state: "not_installed" }); expect(h.errors).toEqual([]);
  } finally { await h.close(); }
});
