import { test, expect, _electron as electron } from "@playwright/test";
import { mkdtemp, mkdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { ElectronEnvironment } from "./electron-environment.js";

test("reference inspector fits existing widths with inert populated presentation fixtures", async ({}, testInfo) => {
  const root = await mkdtemp(join(tmpdir(), "dragons-inspector-e2e-"));
  await mkdir(join(root, "home"));
  const env: Record<string, string> = { DRAGONS_FRONTEND_FIXTURE: root, HOME: join(root, "home"), USERPROFILE: join(root, "home") };
  for (const key of ["PATH", "TMPDIR", "TMP", "TEMP", "SystemRoot", "DISPLAY", "XAUTHORITY"]) if (process.env[key]) env[key] = process.env[key]!;
  let application: Awaited<ReturnType<typeof electron.launch>> | undefined;
  let environment: ElectronEnvironment | undefined;
  try {
    application = await electron.launch({ args: [resolve("tests/fixtures/desktop-react-app.mjs")], env });
    const page = await application.firstWindow();
    environment = new ElectronEnvironment(application, page, testInfo);
    await environment.start();
    await environment.resize("content", 1680, 900);
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await expect(page.locator("#provider option")).toHaveText(["Connect a provider in Settings…"]);
    await page.locator("#create").click();
    await expect(page.locator("#send")).toBeEnabled();
    await page.locator("#prompt").fill("Keep this draft");
    await page.getByRole("button", { name: "Open right sidebar" }).click();
    await environment.requireWideInspector();
    const inspector = page.locator("#workspace-inspector");
    await expect(page.locator("#files-status")).toContainText("unavailable");
    // Presentation-only fixtures: no host request, personal workspace or real-file acceptance claimed.
    await page.evaluate(() => {
      const names = ["src", "tests", "desktop", "docs", "scripts", "AGENTS.md", "README.md", "package.json", "tsconfig.json", "screenshot.png"];
      window.dragonsWorkspace.rows("files-list", names.map(name => ({
        key: name, title: name, text: name, fileKind: name.includes(".") ? "file" : "directory",
        activate() {
          window.dragonsWorkspace.notice("preview-status", "default", `${name} · text/markdown · 188 bytes`);
          window.dragonsWorkspace.preview({ path: name, text: "# Fixture workspace\n\nThese notes demonstrate the compact, read-only preview.\n\n## Project overview\nLocal content stays inert. No embedded links or images are loaded." });
        },
      })));
      window.dragonsWorkspace.notice("files-status", "default", "10 entries · presentation fixture");
    });
    await expect(inspector.getByRole("radio", { name: "All 10", exact: true })).toBeVisible();
    await page.locator('[data-file-name="AGENTS.md"]').click();
    await expect(inspector.locator(".preview-text-heading").first()).toHaveText("Fixture workspace");
    await inspector.getByRole("radio", { name: "Docs 2", exact: true }).click();
    await expect(page.locator('[data-file-name="package.json"]')).toBeHidden();
    await inspector.getByRole("radio", { name: "All 10", exact: true }).click();
    const firstFileRow = inspector.locator('[data-file-name="src"]');
    const icon = (await firstFileRow.locator("svg").boundingBox())!;
    const name = (await firstFileRow.getByText("src", { exact: true }).boundingBox())!;
    const badge = (await firstFileRow.locator('[data-slot="badge"]').boundingBox())!;
    expect(Math.abs(icon.y + icon.height / 2 - name.y - name.height / 2)).toBeLessThan(1);
    expect(name.x).toBeGreaterThanOrEqual(icon.x + icon.width);
    expect(badge.x).toBeGreaterThan(name.x + name.width);
    await inspector.screenshot({ path: testInfo.outputPath("inspector-files.png") });
    const searchbox = inspector.getByRole("searchbox");
    await searchbox.focus();
    const searchGroup = inspector.locator('[data-slot="input-group"]:has([data-slot="input-group-control"]:focus-visible)');
    await expect(searchGroup).toHaveCSS("outline-style", "solid");
    await expect(searchGroup).toHaveCSS("outline-width", "2px");
    const handle = page.getByRole("separator", { name: "Resize inspector" });
    for (const width of [280, 340, 520]) {
      if (width === 340) await handle.dblclick();
      else await handle.press(width === 280 ? "End" : "Home");
      await expect.poll(() => inspector.evaluate(element => element.clientWidth)).toBe(width);
      expect(await inspector.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
      const bounds = (await inspector.boundingBox())!;
      const search = (await inspector.getByRole("searchbox").boundingBox())!;
      const searchFrame = (await inspector.locator(".inspector-file-search").boundingBox())!;
      const searchIcon = (await inspector.locator(".inspector-file-search svg").boundingBox())!;
      expect(search.width).toBeGreaterThan(80);
      expect(search.x + search.width).toBeLessThan(bounds.x + bounds.width);
      expect(search.y).toBeGreaterThanOrEqual(searchFrame.y);
      expect(search.y + search.height).toBeLessThanOrEqual(searchFrame.y + searchFrame.height);
      expect(Math.abs(searchIcon.y + searchIcon.height / 2 - search.y - search.height / 2)).toBeLessThan(1);
    }
    await handle.dblclick();
    await inspector.getByRole("radio", { name: "Raw", exact: true }).click();
    await expect(page.locator("#file-preview")).toBeVisible();
    await inspector.getByRole("radio", { name: "Info", exact: true }).click();
    await expect(inspector.locator(".inspector-info")).toContainText("188 bytes");
    await inspector.getByRole("tab", { name: "Review", exact: true }).click();
    await expect(page.locator("#git-status")).toContainText("unavailable");
    await page.evaluate(() => {
      const names = ["src/agent.ts", "src/config.ts", "desktop/src/Workspace.tsx", "README.md"];
      window.dragonsWorkspace.rows("git-list", names.map(name => ({ key: name, text: `M ${name}`, gitStatus: "M", activate() {} })));
      window.dragonsWorkspace.notice("git-status", "default", "4 changed paths · presentation fixture");
      window.dragonsWorkspace.notice("git-diff-status", "default", "src/agent.ts");
      window.dragonsWorkspace.diff("--- a/src/agent.ts\n+++ b/src/agent.ts\n@@ -12,5 +12,5 @@\n export function runAgent() {\n-  const timeout = 30;\n-  const retries = 3;\n+  const timeout = config.timeout;\n+  const retries = config.retries;\n   return execute();\n }");
    });
    await expect(inspector.locator(".diff-added")).toHaveCount(2);
    await expect(inspector.getByRole("button", { name: "Commit changes", exact: true })).toBeDisabled();
    await expect(inspector.getByRole("button", { name: "Discard", exact: true })).toBeDisabled();
    await inspector.screenshot({ path: testInfo.outputPath("inspector-review.png") });
    await environment.resize("outer", 640, 720);
    expect(await inspector.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await inspector.getByRole("tab", { name: "Files", exact: true }).click();
    await expect(page.locator("#files-pane")).toBeVisible();
    expect(await inspector.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
    await page.getByRole("button", { name: "Close right sidebar" }).click();
    await expect(page.locator("#prompt")).toHaveValue("Keep this draft");
    expect(errors).toEqual([]);
  } catch (error) {
    await environment?.failure(error);
    throw error;
  } finally {
    await environment?.stop();
    await application?.close();
    await rm(root, { recursive: true, force: true });
  }
});
