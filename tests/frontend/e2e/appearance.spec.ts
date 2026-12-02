import { test, expect, _electron as electron, type ElectronApplication, type Locator } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { mkdtemp, mkdir, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { getDragonsConfigPath, saveDragonsConfig } from "../../../dist/config.js";
import { createDragonsProfileStore } from "../../../dist/profiles.js";

// Sample opaque primary fills after Chromium resolves variables, hover and color-mix().
async function expectReadableDragonButton(button: Locator, fill: string) {
  await expect(button).toBeEnabled();
  await expect(button).toHaveCSS("background-color", fill);
  const contrast = () => button.evaluate((element) => {
    const style = getComputedStyle(element);
    const ctx = document.createElement("canvas").getContext("2d", { willReadFrequently: true })!;
    const luminance = (color: string) => {
      ctx.clearRect(0, 0, 1, 1); ctx.fillStyle = color; ctx.fillRect(0, 0, 1, 1);
      const [r, g, b, a] = ctx.getImageData(0, 0, 1, 1).data;
      if (a !== 255) throw new Error("Expected an opaque primary color");
      const linear = (byte: number) => { const c = byte / 255; return c <= .04045 ? c / 12.92 : ((c + .055) / 1.055) ** 2.4; };
      return .2126 * linear(r!) + .7152 * linear(g!) + .0722 * linear(b!);
    };
    const a = luminance(style.color), b = luminance(style.backgroundColor);
    return (Math.max(a, b) + .05) / (Math.min(a, b) + .05);
  });
  await expect.poll(contrast).toBeGreaterThanOrEqual(4.5);
  // Verify pointer hit-testing, then pin Chromium's actual hover style for the
  // color measurement: the native desktop pointer can leave between samples.
  await button.hover({ trial: true });
  const page = button.page();
  const cdp = await page.context().newCDPSession(page);
  try {
    await cdp.send("DOM.enable"); await cdp.send("CSS.enable");
    const { root } = await cdp.send("DOM.getDocument");
    const selector = await button.evaluate((node) => node.id ? `#${CSS.escape(node.id)}` : ".settings-page .settings-primary");
    await expect(page.locator(selector)).toHaveCount(1);
    const { nodeId } = await cdp.send("DOM.querySelector", { nodeId: root.nodeId, selector });
    await cdp.send("CSS.forcePseudoState", { nodeId, forcedPseudoClasses: ["hover"] });
    await expect(button).not.toHaveCSS("background-color", fill);
    await button.evaluate((node) => Promise.all(node.getAnimations().map((animation) => animation.finished)).then(() => {}));
    await expect.poll(contrast).toBeGreaterThanOrEqual(4.5);
  } finally { await cdp.detach(); }
}

test("real conversation auto direction, light contrast and scaled sidebar drag remain correct", async () => {
  const root = await mkdtemp(join(tmpdir(), "dragons-appearance-behavior-"));
  const home = join(root, "home"); await mkdir(home);
  const env: Record<string, string> = { HOME: home, USERPROFILE: home, DRAGONS_FRONTEND_FIXTURE: root };
  for (const key of ["PATH", "TMPDIR", "TMP", "TEMP", "SystemRoot", "DISPLAY", "XAUTHORITY"]) if (process.env[key]) env[key] = process.env[key]!;
  let app: ElectronApplication | undefined;
  try {
    app = await electron.launch({ args: [resolve("tests/fixtures/desktop-react-app.mjs")], env });
    const page = await app.firstWindow();
    await expect(page.locator("#provider option")).toHaveText(["Connect a provider in Settings…"]);
    await page.locator("#create").click(); await expect(page.locator("#send")).toBeEnabled();
    await expect(page.locator("html")).toHaveAttribute("data-appearance-theme", "dragon");
    const activeHome = page.getByRole("button", { name: "Home", exact: true });
    await expect(activeHome).toHaveAttribute("aria-current", "page");
    await expect(activeHome).toHaveCSS("color", "rgb(255, 84, 52)");
    await expect(activeHome).not.toHaveCSS("background-color", "rgb(36, 32, 20)");
    await expectReadableDragonButton(page.locator("#send"), "rgb(255, 40, 0)");
    await page.locator("#prompt").fill("مرحبا بالعالم\n```js\nconst greeting = 'hello'; // note\nconst count = 42;\n```");
    await page.locator("#send").click();
    const prose = page.locator(".chat-message.user .rich-message-text");
    await expect(prose).toHaveCSS("direction", "rtl");
    await expect(prose.locator(".conversation-code")).toHaveCSS("direction", "ltr");
    await expect(page.locator("#send")).toBeEnabled();
    const checkMessageLayout = async () => {
      const user = page.locator(".chat-message.user").first();
      const assistant = page.locator(".chat-message.assistant").first();
      await expect(assistant).toBeVisible();
      await expect(assistant).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
      await expect(assistant).toHaveCSS("border-inline-start-width", "0px");
      const bubble = user.locator('[data-slot="bubble-content"]');
      await expect(bubble).toHaveCSS("border-radius", "9px");
      await expect(bubble).not.toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
      const column = (await page.locator("#messages").boundingBox())!;
      const box = (await user.boundingBox())!;
      expect(box.width).toBeLessThanOrEqual(column.width * .88 + 1);
      expect(Math.abs(box.x + box.width - column.x - column.width)).toBeLessThan(1);
      await expect(page.locator("#prompt")).toHaveCount(1);
    };
    const checkMessageFocus = async (accent: string) => {
      // Enter keyboard modality, then focus the real, programmatically focusable message.
      await page.keyboard.press("Tab");
      const message = page.locator(".chat-message.user").first();
      await message.focus();
      await expect(message).toBeFocused();
      await expect(message).toHaveCSS("outline-style", "solid");
      await expect(message).toHaveCSS("outline-color", accent);
    };
    await checkMessageLayout();
    await checkMessageFocus("rgb(255, 84, 52)");
    await page.getByRole("link", { name: "Settings", exact: true }).click();
    await page.getByRole("button", { name: "Appearance", exact: true }).click();
    const nav = page.getByRole("navigation", { name: "Settings navigation" });
    await nav.getByRole("button", { name: "Theme", exact: true }).click();
    await page.getByRole("radio", { name: "Light", exact: true }).click();
    await page.getByRole("button", { name: "Home", exact: true }).click();
    await expect(page.locator("html")).toHaveAttribute("data-appearance-mode", "light");
    await expectReadableDragonButton(page.locator("#send"), "rgb(178, 33, 9)");
    await checkMessageLayout();
    await checkMessageFocus("rgb(178, 33, 9)");
    // Evaluate production-rendered prose/code/outline, not a fabricated DOM fixture.
    for (const selector of [".conversation-outline [data-slot=collapsible-trigger]", ".syntax-string", ".syntax-keyword", ".syntax-number", ".syntax-comment"]) {
      await expect(page.locator(selector).first()).toBeVisible();
      await expect.poll(() => page.locator(selector).first().evaluate((element) => {
        const luminance = (rgb: string) => {
          const channels = rgb.match(/[\d.]+/g)!.slice(0, 3).map(Number).map((c) => c / 255).map((c) => c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
          return channels[0]! * 0.2126 + channels[1]! * 0.7152 + channels[2]! * 0.0722;
        };
        let parent: Element | null = element; let background = "rgb(255, 255, 255)";
        while (parent) {
          const color = getComputedStyle(parent).backgroundColor;
          if (color !== "rgba(0, 0, 0, 0)" && color !== "transparent") { background = color; break; }
          parent = parent.parentElement;
        }
        const a = luminance(getComputedStyle(element).color); const b = luminance(background);
        return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
      })).toBeGreaterThanOrEqual(4.5);
    }
    for (const scale of [90, 175]) {
      await page.getByRole("link", { name: "Settings", exact: true }).click();
      await nav.getByRole("button", { name: "Appearance", exact: true }).click();
      await nav.getByRole("button", { name: "Typography", exact: true }).click();
      await page.getByRole("radiogroup", { name: "UI Scale", exact: true }).getByRole("radio", { name: `${scale}%` }).click();
      await page.getByRole("button", { name: "Home", exact: true }).click();
      const handle = page.getByRole("separator", { name: "Resize sidebar" });
      const before = parseFloat((await handle.getAttribute("aria-valuetext"))!); const box = (await handle.boundingBox())!;
      const x = box.x + box.width / 2; const y = box.y + Math.min(50, box.height / 2);
      await page.mouse.move(x, y); await page.mouse.down(); await page.mouse.move(x + 36, y); await page.mouse.up();
      await expect.poll(async () => Math.abs(parseFloat((await handle.getAttribute("aria-valuetext"))!) - before - 36 / (scale / 100))).toBeLessThan(2);
      await expect.poll(async () => Math.abs((await handle.boundingBox())!.x - box.x - 36)).toBeLessThan(2);
    }
  } finally { await app?.close(); await rm(root, { recursive: true, force: true }); }
});

test("Appearance pages preview live, remain usable at scale and persist through a real Electron restart", async ({}, testInfo) => {
  const root = await realpath(await mkdtemp(join(tmpdir(), "dragons-appearance-e2e-")));
  const home = join(root, "home"); await mkdir(home);
  const env: Record<string, string> = { HOME: home, USERPROFILE: home, DRAGONS_E2E_ROOT: root };
  for (const key of ["PATH", "TMPDIR", "TMP", "TEMP"]) if (process.env[key]) env[key] = process.env[key]!;
  const profiles = createDragonsProfileStore({ configPath: getDragonsConfigPath({ homeDirectory: home, platform: process.platform }) });
  const profile = await profiles.select(`e2e-${randomUUID()}`);
  await saveDragonsConfig({ provider: "local", model: "fixture-appearance", localEndpoint: "http://127.0.0.1:1/v1" }, profile.configPath);
  let app: ElectronApplication | undefined;
  try {
    app = await electron.launch({ args: [resolve("tests/fixtures/desktop-home-app.mjs")], env });
    let page = await app.firstWindow();
    const errors: string[] = []; page.on("pageerror", (error) => errors.push(error.message));
    await page.getByRole("link", { name: "Settings", exact: true }).click();
    await page.getByRole("button", { name: "Appearance", exact: true }).click();
    const nav = page.getByRole("navigation", { name: "Settings navigation" });
    for (const label of ["General", "Theme", "Typography", "Window & layout", "Chat display", "Pet"]) await expect(nav.getByRole("button", { name: label, exact: true })).toBeVisible();
    await nav.getByRole("button", { name: "General", exact: true }).click();
    const wordmark = page.getByRole("switch", { name: "Show conversation wordmark" });
    const thumb = wordmark.locator('[data-slot="switch-thumb"]');
    await expect(wordmark).toBeChecked();
    const trackBox = (await wordmark.boundingBox())!;
    const thumbBox = (await thumb.boundingBox())!;
    expect(thumbBox.x + thumbBox.width / 2).toBeGreaterThan(trackBox.x + trackBox.width / 2);
    expect(thumbBox.x + thumbBox.width).toBeLessThanOrEqual(trackBox.x + trackBox.width);
    await expect(thumb).toHaveCSS("transform", "none");
    await wordmark.press("Space");
    await expect(wordmark).not.toBeChecked();
    await wordmark.press("Space");
    await expect(wordmark).toBeChecked();
    await expect(wordmark).toHaveCSS("background-color", "rgb(255, 40, 0)");
    await page.getByRole("radiogroup", { name: "Pixel background motion" }).getByRole("radio", { name: "Animated", exact: true }).click();
    await nav.getByRole("button", { name: "Theme", exact: true }).click();
    await page.getByRole("radio", { name: "Light", exact: true }).click();
    const save = page.getByRole("button", { name: "Save appearance" });
    await expectReadableDragonButton(save, "rgb(178, 33, 9)");
    await nav.getByRole("button", { name: "General", exact: true }).click();
    await expect(wordmark).toHaveCSS("background-color", "rgb(178, 33, 9)");
    await nav.getByRole("button", { name: "Theme", exact: true }).click();
    await page.getByRole("radio", { name: "Dark", exact: true }).click();
    await page.getByRole("radio", { name: "Dragons Blue theme" }).click();
    await expect(page.locator("html")).toHaveAttribute("data-appearance-theme", "dragons-blue");
    await expect(page.locator(".settings-page")).toHaveCSS("background-color", "rgb(16, 40, 96)");
    await page.screenshot({ path: testInfo.outputPath("appearance-theme-dark.png"), animations: "disabled" });
    await page.getByRole("radio", { name: "Light", exact: true }).click();
    await expect(page.locator("html")).toHaveAttribute("data-appearance-mode", "light");
    await expect(page.getByRole("radio", { name: "Light", exact: true })).toHaveAttribute("aria-checked", "true");
    await expect(page.getByRole("radio", { name: "Dragon theme", exact: true })).toHaveCSS("background-color", "rgb(255, 255, 255)");
    await page.screenshot({ path: testInfo.outputPath("appearance-theme-light.png"), animations: "disabled" });
    await nav.getByRole("button", { name: "Typography", exact: true }).click();
    await page.getByRole("radiogroup", { name: "Chat Text Size", exact: true }).getByRole("radio", { name: "125%" }).click();
    await page.getByRole("textbox", { name: "Chat Font", exact: true }).fill("Georgia");
    await page.getByRole("radiogroup", { name: "UI Scale", exact: true }).getByRole("radio", { name: "175%" }).click();
    await expect(page.getByRole("button", { name: "Save appearance" })).toBeEnabled();
    await page.getByRole("button", { name: "Save appearance" }).scrollIntoViewIfNeeded();
    const horizontalOverflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
    expect(horizontalOverflow).toBe(false);
    expect(await page.evaluate(() => window.scrollY)).toBe(0);
    expect((await page.locator(".window-titlebar").boundingBox())!.y).toBeGreaterThanOrEqual(0);
    await page.screenshot({ path: testInfo.outputPath("appearance-large-scale.png"), animations: "disabled" });
    await page.keyboard.press("Control+0");
    await nav.getByRole("button", { name: "Pet", exact: true }).click();
    await page.getByRole("radio", { name: "Dragon pet" }).click();
    await expect(page.getByRole("button", { name: "Dragon companion: idle" })).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath("appearance-pet.png"), animations: "disabled" });
    await page.getByRole("button", { name: "Save appearance" }).click();
    await expect(page.getByText(/Saved to this profile/)).toBeVisible();
    await app.close(); app = undefined;
    app = await electron.launch({ args: [resolve("tests/fixtures/desktop-home-app.mjs")], env });
    page = await app.firstWindow(); page.on("pageerror", (error) => errors.push(error.message));
    await expect(page.locator("html")).toHaveAttribute("data-appearance-theme", "dragons-blue");
    await expect(page.locator("html")).toHaveAttribute("data-appearance-mode", "light");
    await expect(page.locator("#prompt")).toHaveCSS("font-family", /Georgia/);
    await expect(page.locator("#prompt")).toHaveCSS("font-size", "17.5px");
    await expect(page.getByRole("button", { name: "Dragon companion: idle" })).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath("appearance-workspace-restored.png"), animations: "disabled" });
    await page.emulateMedia({ reducedMotion: "reduce" });
    const image = () => page.locator(".workspace .pixel-background").evaluate((el) => (el as HTMLCanvasElement).toDataURL());
    const restored = await image(); await expect.poll(image).not.toBe(restored);
    await page.getByRole("link", { name: "Settings", exact: true }).click();
    await page.getByRole("button", { name: "Appearance", exact: true }).click();
    await page.getByRole("navigation", { name: "Settings navigation" }).getByRole("button", { name: "General", exact: true }).click();
    await expect(page.getByRole("radiogroup", { name: "Pixel background motion" }).getByRole("radio", { name: "Animated", exact: true })).toHaveAttribute("aria-checked", "true");
    expect(errors).toEqual([]);
  } finally { await app?.close(); await rm(root, { recursive: true, force: true }); }
});
