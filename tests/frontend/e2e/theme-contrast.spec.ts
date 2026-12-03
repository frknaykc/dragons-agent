import { test, expect, _electron as electron } from "@playwright/test";
import { mkdtemp, mkdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

test("every bundled theme has readable semantic text, controls and focus rings in both modes", async () => {
  const root = await mkdtemp(join(tmpdir(), "dragons-theme-contrast-"));
  const home = join(root, "home");
  await mkdir(home);
  const env: Record<string, string> = { HOME: home, USERPROFILE: home, DRAGONS_FRONTEND_FIXTURE: root };
  for (const name of ["PATH", "TMPDIR", "TMP", "TEMP", "SystemRoot", "DISPLAY", "XAUTHORITY"]) {
    if (process.env[name]) env[name] = process.env[name]!;
  }
  const app = await electron.launch({ args: [resolve("tests/fixtures/desktop-react-app.mjs")], env });
  try {
    const page = await app.firstWindow();
    await page.getByRole("link", { name: "Settings", exact: true }).click();
    const navigation = page.getByRole("navigation", { name: "Settings navigation" });
    await navigation.getByRole("button", { name: "Appearance", exact: true }).click();
    await navigation.getByRole("button", { name: "Theme", exact: true }).click();
    const palettes = page.locator(".appearance-theme-card");
    await expect(palettes.first()).toBeVisible();
    const themes = await palettes.all();
    for (const mode of ["Dark", "Light"] as const) {
      await page.getByRole("radio", { name: mode, exact: true }).click();
      for (const card of themes) {
        await card.click();
        await expect(card).toHaveAttribute("aria-checked", "true");
        const failures = await page.evaluate(() => {
          const styles = getComputedStyle(document.documentElement);
          const ctx = document.createElement("canvas").getContext("2d", { willReadFrequently: true })!;
          const luminance = (role: string) => {
            const color = styles.getPropertyValue(`--color-${role}`).trim();
            if (!CSS.supports("color", color)) throw Error(`Missing color role ${role}`);
            ctx.fillStyle = color;
            ctx.fillRect(0, 0, 1, 1);
            const linear = Array.from(ctx.getImageData(0, 0, 1, 1).data).map(byte => {
              const channel = byte / 255;
              return channel <= .04045 ? channel / 12.92 : ((channel + .055) / 1.055) ** 2.4;
            });
            return .2126 * linear[0]! + .7152 * linear[1]! + .0722 * linear[2]!;
          };
          const failures: string[] = [];
          const check = (ink: string, fill: string, minimum: number) => {
            const a = luminance(ink), b = luminance(fill);
            const ratio = (Math.max(a, b) + .05) / (Math.min(a, b) + .05);
            if (ratio < minimum) failures.push(`${ink} on ${fill}: ${ratio.toFixed(2)}`);
          };
          for (const surface of ["background", "card", "popover", "muted"]) {
            for (const ink of ["foreground", "muted-foreground", "accent-ink", "info", "success", "warning", "destructive"]) check(ink, surface, 4.5);
            for (const boundary of ["input", "ring"]) check(boundary, surface, 3);
          }
          for (const fill of ["primary", "secondary", "accent", "destructive"]) check(`${fill}-foreground`, fill, 4.5);
          return failures;
        });
        expect(failures, `${mode}: ${await card.getAttribute("aria-label")}`).toEqual([]);
      }
    }
  } finally {
    await app.close();
    await rm(root, { recursive: true, force: true });
  }
});
