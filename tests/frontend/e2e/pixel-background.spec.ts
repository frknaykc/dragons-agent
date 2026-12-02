import { test, expect, _electron as electron, type ElectronApplication } from "@playwright/test";
import { mkdtemp, mkdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

test("theme-aware pixels animate behind real pages without intercepting controls", async ({}, testInfo) => {
  const root = await mkdtemp(join(tmpdir(), "dragons-pixel-background-"));
  const home = join(root, "home"); await mkdir(home);
  const env: Record<string, string> = { HOME: home, USERPROFILE: home, DRAGONS_FRONTEND_FIXTURE: root };
  for (const key of ["PATH", "TMPDIR", "TMP", "TEMP", "SystemRoot", "DISPLAY", "XAUTHORITY"]) if (process.env[key]) env[key] = process.env[key]!;
  let app: ElectronApplication | undefined;
  try {
    app = await electron.launch({ args: [resolve("tests/fixtures/desktop-react-app.mjs")], env });
    const page = await app.firstWindow();
    const errors: string[] = []; page.on("pageerror", (error) => errors.push(error.message));
    const workspaceCanvas = page.locator(".workspace .pixel-background");
    await expect(workspaceCanvas).toBeVisible();
    await expect(workspaceCanvas).toHaveAttribute("aria-hidden", "true");
    await expect(workspaceCanvas).toHaveCSS("pointer-events", "none");
    await expect(page.locator(".status-bar")).not.toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
    const image = () => workspaceCanvas.evaluate((el) => (el as HTMLCanvasElement).toDataURL());
    const first = await image();
    await expect.poll(image).not.toBe(first);
    const opaquePixels = await workspaceCanvas.evaluate((el) => {
      const canvas = el as HTMLCanvasElement;
      const bytes = canvas.getContext("2d")!.getImageData(0, 0, canvas.width, canvas.height).data;
      let count = 0; for (let i = 3; i < bytes.length; i += 4) if (bytes[i]) count++;
      return count;
    });
    expect(opaquePixels).toBeGreaterThan(500);
    await page.screenshot({ path: testInfo.outputPath("pixels-chat-dark.png") });
    const countColor = (dragons: boolean) => workspaceCanvas.evaluate((el, dragons) => {
      const sample = document.createElement("canvas"); sample.width = 1; sample.height = 1;
      const ctx = sample.getContext("2d")!;
      const style = getComputedStyle(document.documentElement);
      const signal = style.getPropertyValue("--color-signal").trim();
      ctx.fillStyle = dragons ? `color-mix(in srgb, ${signal} 76%, ${style.getPropertyValue("--color-muted-foreground")})` : signal;
      ctx.fillRect(0, 0, 1, 1);
      const expected = ctx.getImageData(0, 0, 1, 1).data;
      const canvas = el as HTMLCanvasElement;
      const bytes = canvas.getContext("2d")!.getImageData(0, 0, canvas.width, canvas.height).data;
      let count = 0;
      for (let i = 0; i < bytes.length; i += 4) {
        if (bytes[i + 3]! > 15 && [0, 1, 2].every((channel) => Math.abs(bytes[i + channel]! - expected[channel]!) < 8)) count++;
      }
      return count;
    }, dragons);
    const accentPixels = () => countColor(false);
    expect(await countColor(true)).toBeGreaterThan(500);
    const bounds = (await page.locator(".conversation").boundingBox())!;
    const origin = { x: bounds.x + 32, y: bounds.y + bounds.height * 0.6 };
    await page.mouse.move(origin.x, origin.y);
    await expect.poll(accentPixels).toBeGreaterThan(50);
    await page.mouse.move(5, 5);
    await expect.poll(accentPixels).toBe(0);
    await page.mouse.click(origin.x, origin.y); await page.mouse.move(5, 5);
    await expect.poll(accentPixels).toBeGreaterThan(50);
    await page.screenshot({ path: testInfo.outputPath("pixels-chat-click.png") });
    await expect.poll(accentPixels).toBe(0);
    await page.locator("#create").click();
    await expect(page.locator("#send")).toBeEnabled();
    await page.locator("#prompt").fill("Keep this unsent draft");
    for (const destination of ["Library", "Bots", "Schedules", "Home"]) {
      await page.getByRole("button", { name: destination, exact: true }).click();
      await expect(workspaceCanvas).toBeVisible();
    }
    await expect(page.locator("#prompt")).toHaveValue("Keep this unsent draft");
    // Simple and every preset flatten .workspace-body with display:contents.
    // The canvas must remain attached to a real, measurable surface.
    for (const layout of ["Simple", "Default", "Basic", "Focus", "Terminal deck", "Quad"]) {
      await page.getByRole("button", { name: "Layout editor", exact: true }).click();
      const dialog = page.getByRole("dialog", { name: "Layouts", exact: true });
      await dialog.getByRole("radio", { name: layout === "Simple" ? /^Simple/ : layout, exact: layout !== "Simple" }).click();
      await dialog.getByRole("button", { name: "Done", exact: true }).click();
      await expect(page.locator(".workspace")).toHaveClass(/arranged-workspace/);
      expect(await workspaceCanvas.evaluate((el) => el.parentElement!.clientWidth)).toBeGreaterThan(0);
      const before = await image(); await expect.poll(image).not.toBe(before);
      await expect(page.locator("#prompt")).toHaveValue("Keep this unsent draft");
    }
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.setSize(900, 680));
    const narrow = await image(); await expect.poll(image).not.toBe(narrow);
    await page.screenshot({ path: testInfo.outputPath("pixels-quad-narrow.png") });
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.setSize(1440, 900));
    await page.getByRole("button", { name: "Layout editor", exact: true }).click();
    await page.getByRole("dialog", { name: "Layouts", exact: true }).getByRole("button", { name: "Reset", exact: true }).click();
    await page.getByRole("dialog", { name: "Layouts", exact: true }).getByRole("button", { name: "Done", exact: true }).click();
    await page.getByRole("link", { name: "Settings", exact: true }).click();
    const settingsCanvas = page.locator(".settings-page > .pixel-background");
    await expect(settingsCanvas).toBeVisible();
    await page.getByRole("button", { name: "Appearance", exact: true }).click();
    await page.getByRole("navigation", { name: "Settings navigation" }).getByRole("button", { name: "Theme", exact: true }).click();
    await page.getByRole("radio", { name: "GitHub theme", exact: true }).click();
    await page.getByRole("radio", { name: "Light", exact: true }).click();
    await expect(page.locator("html")).toHaveAttribute("data-appearance-mode", "light");
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.screenshot({ path: testInfo.outputPath("pixels-settings-light.png") });
    await page.getByRole("navigation", { name: "Settings navigation" }).getByRole("button", { name: "General", exact: true }).click();
    const motion = page.getByRole("radiogroup", { name: "Pixel background motion" });
    const settingsImage = () => settingsCanvas.evaluate((el) => (el as HTMLCanvasElement).toDataURL());
    await expect(motion.getByRole("radio", { name: "Follow system", exact: true })).toHaveAttribute("aria-checked", "true");
    const initialReduced = await settingsImage(); await page.waitForTimeout(200); expect(await settingsImage()).toBe(initialReduced);
    await motion.getByRole("radio", { name: "Animated", exact: true }).click();
    const animated = await settingsImage(); await expect.poll(settingsImage).not.toBe(animated);
    await page.getByRole("button", { name: "Home", exact: true }).click();
    const animatedWorkspace = await image(); await expect.poll(image).not.toBe(animatedWorkspace);
    const motionBounds = (await page.locator(".conversation").boundingBox())!;
    const motionOrigin = { x: motionBounds.x + 32, y: motionBounds.y + motionBounds.height * 0.6 };
    await page.mouse.move(motionOrigin.x, motionOrigin.y);
    await expect.poll(accentPixels).toBeGreaterThan(50);
    await page.mouse.move(5, 5); await expect.poll(accentPixels).toBe(0);
    await page.mouse.click(motionOrigin.x, motionOrigin.y); await page.mouse.move(5, 5);
    await expect.poll(accentPixels).toBeGreaterThan(50);
    await page.getByRole("link", { name: "Settings", exact: true }).click();
    await page.getByRole("button", { name: "Appearance", exact: true }).click();
    await motion.getByRole("radio", { name: "Reduce motion", exact: true }).click();
    const reduced = await settingsImage(); await expect.poll(settingsImage).not.toBe(reduced);
    await page.getByRole("button", { name: "Home", exact: true }).click();
    await page.mouse.move(motionOrigin.x, motionOrigin.y); await page.mouse.click(motionOrigin.x, motionOrigin.y);
    await page.waitForTimeout(200); expect(await accentPixels()).toBe(0);
    await page.getByRole("link", { name: "Settings", exact: true }).click();
    await page.getByRole("button", { name: "Appearance", exact: true }).click();
    await motion.getByRole("radio", { name: "Static", exact: true }).click();
    await page.emulateMedia({ reducedMotion: "no-preference" });
    const still = await settingsImage(); await page.waitForTimeout(200); expect(await settingsImage()).toBe(still);
    await motion.getByRole("radio", { name: "Follow system", exact: true }).click();
    const system = await settingsImage(); await expect.poll(settingsImage).not.toBe(system);
    await page.emulateMedia({ reducedMotion: "reduce" });
    const systemReduced = await settingsImage(); await page.waitForTimeout(200); expect(await settingsImage()).toBe(systemReduced);
    await page.getByRole("button", { name: "Home", exact: true }).click();
    await expect(page.locator("#prompt")).toHaveValue("Keep this unsent draft");
    await page.locator("#send").click();
    await expect(page.locator(".chat-message.user")).toContainText("Keep this unsent draft");
    await expect(page.locator("#send")).toBeEnabled();
    await expect(workspaceCanvas).toHaveCSS("opacity", "0.3");
    expect(errors).toEqual([]);
  } finally { await app?.close(); await rm(root, { recursive: true, force: true }); }
});
