import { test, expect, _electron as electron, type ElectronApplication, type Locator } from "@playwright/test";
import { mkdtemp, mkdir, realpath, rm } from "node:fs/promises";
import { createServer } from "node:http";
import { randomUUID } from "node:crypto";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { ElectronEnvironment, sidebarMetrics } from "./electron-environment.js";

test("reference sidebar dimensions stay consistent across destinations and window sizes", async ({}, testInfo) => {
  const root = await realpath(await mkdtemp(join(tmpdir(), "dragons-sidebar-metrics-")));
  const home = join(root, "home"); await mkdir(home);
  const server = createServer((request, response) => {
    request.resume();
    response.writeHead(200, { "content-type": "text/event-stream" });
    response.end(`data: ${JSON.stringify({ id: "sidebar-fixture", choices: [{ index: 0, delta: { content: "Fixture response" }, finish_reason: "stop" }] })}\n\ndata: [DONE]\n\n`);
  });
  const env: Record<string, string> = { HOME: home, USERPROFILE: home, DRAGONS_REAL_HOST_ROOT: root, DRAGONS_REAL_HOST_PROFILE: `e2e-${randomUUID()}` };
  for (const key of ["PATH", "TMPDIR", "TMP", "TEMP", "SystemRoot", "DISPLAY", "XAUTHORITY"]) if (process.env[key]) env[key] = process.env[key]!;
  let app: ElectronApplication | undefined;
  let environment: ElectronEnvironment | undefined;
  try {
    await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("Fixture server has no port");
    env.DRAGONS_REAL_HOST_ENDPOINT = `http://127.0.0.1:${address.port}/v1`;
    app = await electron.launch({ args: [resolve("tests/fixtures/desktop-real-host-app.mjs"), ...(process.platform === "darwin" ? ["-AppleShowScrollBars", "Always"] : [])], env });
    const page = await app.firstWindow();
    environment = new ElectronEnvironment(app, page, testInfo);
    await environment.start();
    const errors: string[] = []; page.on("pageerror", (error) => errors.push(error.message));
    await page.locator("#create").click();
    await expect(page.locator("#send")).toBeEnabled();
    await page.locator("#prompt").fill("Verify a long sidebar session title remains contained without pushing the action button outside its row");
    await page.locator("#send").click();
    await expect(page.locator(".chat-message.assistant")).toContainText("Fixture response");
    await expect(page.locator("#send")).toBeEnabled();
    const sidebar = page.locator(".workspace-sidebar");
    await page.getByRole("button", { name: "Refresh saved sessions", exact: true }).click();
    await sidebar.locator(".session-more").first().click();
    await page.getByRole("menuitem", { name: "Rename", exact: true }).click();
    const longTitle = "A deliberately long saved session title for checking ellipsis and action-button alignment";
    await page.getByLabel("Session title", { exact: true }).fill(longTitle);
    await page.getByRole("button", { name: "Save details", exact: true }).click();
    await expect(sidebar.locator(".session-open strong").first()).toHaveText(longTitle);
    const checkSidebar = async (element: Locator, width = 240) => {
      await expect(element).toBeVisible();
      await environment!.record("sidebar-measurement", await sidebarMetrics(element));
      // Use the integer outer-box API, like clientWidth but including borders/scrollbars.
      // DOMRect retains fractional panel allocation (e.g. 239.9921875); log it without
      // inventing a tolerance or comparing it to the old integer-width contract.
      await expect.poll(async () => (await sidebarMetrics(element)).offsetWidth).toBe(width);
      const metrics = await sidebarMetrics(element);
      expect(metrics.offsetWidth).toBe(width);
      expect(metrics.clientWidth + metrics.borderLeft + metrics.borderRight + metrics.scrollbarWidth).toBe(width);
      for (const side of ["top", "right", "bottom", "left"]) await expect(element).toHaveCSS(`padding-${side}`, "12px");
      expect(await element.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
    };
    await checkSidebar(sidebar);
    const create = sidebar.locator("#create"), imp = sidebar.getByRole("button", {name:"Import session snapshot"}), search = sidebar.getByRole("searchbox", {name:"Search sessions"});
    const a = (await create.boundingBox())!, b = (await imp.boundingBox())!, c = (await search.boundingBox())!;
    expect(b.x).toBeGreaterThanOrEqual(a.x + a.width); expect(c.y).toBeGreaterThanOrEqual(b.y + b.height);
    await create.focus(); await page.keyboard.press("Tab"); await expect(imp).toBeFocused();
    await page.keyboard.press("Tab"); await expect(search).toBeFocused();
    const background = await sidebar.evaluate((el) => getComputedStyle(el).backgroundColor);
    await expect(page.locator("#create")).toHaveCSS("height", "32px");
    await expect(page.locator(".sidebar-search")).toHaveCSS("height", "32px");
    await expect(page.locator(".sidebar-destinations > [data-slot=collapsible-trigger]")).toHaveCSS("height", "40px");
    await expect(page.locator(".sidebar-section").nth(1)).toHaveCSS("margin-top", "8px");
    await page.screenshot({ path: testInfo.outputPath("sidebar-home.png") });
    for (const destination of ["Bots", "Schedules"]) {
      await page.getByRole("button", { name: destination, exact: true }).click();
      await checkSidebar(sidebar);
      await expect(sidebar).toHaveCSS("background-color", background);
      const navigation = sidebar.locator(".contextual-navigation:not([hidden])");
      await expect(navigation).toHaveCSS("gap", "8px");
      await expect(navigation.locator(".new-session")).toHaveCSS("height", "32px");
      if (destination === "Bots") await expect(navigation.locator(".session-search")).toHaveCSS("height", "32px");
    }
    await page.getByRole("button", { name: "Library", exact: true }).click();
    const library = page.locator(".library-sidebar");
    await checkSidebar(library);
    await expect(library).toHaveCSS("background-color", background);
    await expect(library.locator(".library-search")).toHaveCSS("height", "32px");
    for (const item of await library.locator(".library-sidebar-categories button").all()) await expect(item).toHaveCSS("height", "32px");
    await page.screenshot({ path: testInfo.outputPath("sidebar-library.png") });
    await page.getByRole("link", { name: "Settings", exact: true }).click();
    const settings = page.locator(".settings-sidebar");
    await checkSidebar(settings);
    await expect(settings).toHaveCSS("background-color", background);
    for (const item of await settings.locator(".settings-category-group > button").all()) await expect(item).toHaveCSS("height", "32px");
    await page.screenshot({ path: testInfo.outputPath("sidebar-settings.png") });
    await page.getByRole("button", { name: "Appearance", exact: true }).click();
    const nav = page.getByRole("navigation", { name: "Settings navigation" });
    await nav.getByRole("button", { name: "Window & layout", exact: true }).click();
    await page.getByRole("radiogroup", { name: "Session List Density", exact: true }).getByRole("radio", { name: "Compact", exact: true }).click();
    await page.getByRole("button", { name: "Home", exact: true }).click();
    await expect(sidebar.locator(".organized-session").first()).toHaveCSS("height", "32px");
    expect(await sidebar.locator(".organized-session").first().evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
    // Resizing and reset preserve explicit user control rather than forcing 240px.
    const handle = page.getByRole("separator", { name: "Resize sidebar" });
    await handle.focus(); await page.keyboard.press("ArrowRight");
    await expect.poll(async () => (await sidebarMetrics(sidebar)).offsetWidth).toBeGreaterThan(240);
    await handle.dblclick(); await checkSidebar(sidebar);
    await environment.resize("outer", 1050, 680);
    await checkSidebar(sidebar);
    expect(await page.locator(".sidebar-destinations").evaluate((el) => el.getBoundingClientRect().bottom <= innerHeight)).toBe(true);
    await page.getByRole("link", { name: "Settings", exact: true }).click();
    await checkSidebar(settings);
    expect(await page.locator(".settings-page").evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
    expect(errors).toEqual([]);
  } catch (error) {
    await environment?.failure(error);
    throw error;
  } finally {
    await environment?.stop();
    await app?.close();
    server.closeAllConnections();
    await new Promise<void>((done) => server.close(() => done()));
    await rm(root, { recursive: true, force: true });
  }
});
