import { expect, test, _electron as electron } from "@playwright/test";
import { mkdtemp, mkdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

test("real workspace panels keep widths, focus and scaled pointer movement on either side", async () => {
  const root = await mkdtemp(join(tmpdir(), "dragons-panels-"));
  const home = join(root, "home"); await mkdir(home);
  const env: Record<string, string> = { HOME: home, USERPROFILE: home, DRAGONS_FRONTEND_FIXTURE: root };
  for (const key of ["PATH", "TMPDIR", "TMP", "TEMP", "SystemRoot", "DISPLAY", "XAUTHORITY"]) if (process.env[key]) env[key] = process.env[key]!;
  const app = await electron.launch({ args: [resolve("tests/fixtures/desktop-react-app.mjs")], env });
  try {
    const page = await app.firstWindow();
    const browserWindow = await app.browserWindow(page);
    await browserWindow.evaluate(win => win.setContentSize(1580, 800));
    await expect(page.locator("#provider option")).toHaveText(["Connect a provider in Settings…"]);
    const problems: string[] = [];
    page.on("pageerror", error => problems.push(error.message));
    const sidebar = page.locator("#session-sidebar");
    const inspector = page.locator("#workspace-inspector");
    const handle = page.getByRole("separator", { name: "Resize sidebar" });
    const rightHandle = page.getByRole("separator", { name: "Resize inspector" });

    for (const right of [false, true]) {
      for (const scale of [0.9, 1.75]) {
        await page.getByRole("link", { name: "Settings", exact: true }).click();
        const nav = page.getByRole("navigation", { name: "Settings navigation" });
        await nav.getByRole("button", { name: "Appearance", exact: true }).click();
        await nav.getByRole("button", { name: "Window & layout", exact: true }).click();
        const side = page.getByRole("switch", { name: "Sidebar on the right" });
        if (await side.isChecked() !== right) await side.click();
        await nav.getByRole("button", { name: "Typography", exact: true }).click();
        await page.getByRole("radiogroup", { name: "UI Scale", exact: true }).getByRole("radio", { name: `${scale * 100}%` }).click();
        await page.getByRole("button", { name: "Home", exact: true }).click();
        if (!await inspector.isVisible()) await page.getByRole("button", { name: "Open right sidebar" }).click();
        for (const [divider, panel, widening] of [[handle, sidebar, right ? -1 : 1], [rightHandle, inspector, -1]] as const) {
          await expect(divider).toBeVisible();
          await divider.dblclick();
          const initial = await panel.evaluate(element => element.clientWidth);
          const rect = (await divider.boundingBox())!;
          const x = rect.x + rect.width / 2, y = rect.y + Math.min(80, rect.height / 2);
          await page.mouse.move(x, y);
          await page.mouse.down();
          await page.mouse.move(x + widening * 36, y, { steps: 6 });
          await page.mouse.up();
          await expect.poll(async () => Math.abs(await panel.evaluate(element => element.clientWidth) - initial - 36 / scale)).toBeLessThan(2);
          await expect.poll(async () => Math.abs((await divider.boundingBox())!.x - rect.x - widening * 36)).toBeLessThan(2);
          await divider.press(widening > 0 ? "ArrowRight" : "ArrowLeft");
          await expect(divider).toBeFocused();
          await expect.poll(() => panel.evaluate(element => element.clientWidth)).toBeGreaterThan(initial + 36 / scale);
          await divider.dblclick();
          await expect.poll(() => panel.evaluate(element => element.clientWidth)).toBe(initial);
        }
      }
    }
    expect(problems).toEqual([]);
  } finally {
    await app.close();
    await rm(root, { recursive: true, force: true });
  }
});
