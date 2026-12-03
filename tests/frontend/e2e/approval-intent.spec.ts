import { test, expect, _electron as electron, type ElectronApplication } from "@playwright/test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

type Recorded = { type: string; sessionId: string; runId: string; approvalId: string; decision: string };
type Stub = { decisions: Recorded[]; next(id: string, browserOrigin?: string): void };

test("an approval gesture cannot spill into the next request in a hidden Electron window", async () => {
  const root = await mkdtemp(join(tmpdir(), "dragons-approval-"));
  const env: Record<string, string> = { HOME: root, USERPROFILE: root, TMPDIR: root, TMP: root, TEMP: root,
    XDG_CONFIG_HOME: root, XDG_CACHE_HOME: root, DRAGONS_APPROVAL_FIXTURE: root };
  for (const key of ["PATH", "SystemRoot", "DISPLAY", "XAUTHORITY"]) if (process.env[key]) env[key] = process.env[key]!;
  let app: ElectronApplication | undefined;
  try {
    app = await electron.launch({ args: [resolve("tests/fixtures/desktop-approval-window.mjs"), `--user-data-dir=${join(root, "electron")}`], env });
    const page = await app.firstWindow(), win = await app.browserWindow(page);
    expect(await win.evaluate(w => w.isVisible())).toBe(false);
    await page.context().addInitScript(() => {
      const events: object[] = [], decisions: Recorded[] = [];
      const scope = { sessionId: "fixture-session", runId: "fixture-run" };
      const next = (id: string, browserOrigin?: string) => events.push({ type: "approval_requested", ...scope, approvalId: id,
        ...(browserOrigin ? { operation: "EXECUTE", toolName: "personal_browser_read", browserOrigin, browserRecipient: { provider: "fixture", model: "local" }, rememberBrowserSite: true }
          : { operation: "WRITE", toolName: `fixture_${id}` }) });
      Object.assign(window, { fixture: { decisions, next }, dragons: {
        events: async () => events.splice(0),
        request: async (c: Recorded) => {
          let value: unknown = [];
          if (c.type === "desktop_startup") value = { mode: "workspace" };
          if (c.type === "providers") value = [{ id: "fixture", label: "Fixture", credentialRequirement: "none", defaultModel: "local" }];
          if (c.type === "create") value = { id: scope.sessionId, provider: "fixture", model: "local" };
          if (c.type === "status") value = { session: { id: scope.sessionId } };
          if (c.type === "send") { value = scope; events.push({ type: "run_started", ...scope }); next("A"); }
          if (c.type === "approve") { decisions.push(c); if (c.approvalId === "A") next("B"); }
          return { ok: true, value };
        },
      } });
    });
    await page.goto(pathToFileURL(resolve("desktop/ui/index.html")).href);
    await page.locator("#create").click(); await page.locator("#prompt").fill("Test inert fixture decisions"); await page.locator("#send").click();
    const label = page.locator("#approval-label"), allow = page.getByRole("button", { name: "Allow once" }), deny = page.getByRole("button", { name: "Deny", exact: true });
    await expect(label).toHaveText("WRITE: fixture_A"); const stale = await allow.elementHandle();
    const box = (await allow.boundingBox())!; const x = box.x + box.width / 2, y = box.y + box.height / 2;
    await page.mouse.click(x, y); await expect(label).toHaveText("WRITE: fixture_B");
    await stale!.evaluate(b => (b as HTMLButtonElement).click());
    await page.mouse.click(x, y, { clickCount: 2 });
    await expect(deny).toBeVisible();
    // Hold Enter across B→C, including a repeat targeted at C's newly focused button.
    await deny.focus(); await page.keyboard.down("Enter");
    const fixture = () => page.evaluate(() => (window as unknown as { fixture: Stub }).fixture.decisions);
    await expect.poll(fixture).toHaveLength(2);
    await page.evaluate(() => (window as unknown as { fixture: Stub }).fixture.next("C"));
    await expect(label).toHaveText("WRITE: fixture_C"); await allow.focus(); await page.keyboard.down("Enter"); await page.keyboard.up("Enter");
    await expect(allow).toBeVisible(); expect(await fixture()).toHaveLength(2);
    // Space activates on release: C's press must not become D's release.
    await page.keyboard.down("Space");
    await page.evaluate(() => (window as unknown as { fixture: Stub }).fixture.next("D"));
    await expect(label).toHaveText("WRITE: fixture_D"); await allow.focus(); await page.keyboard.up("Space");
    await expect(allow).toBeVisible(); expect(await fixture()).toHaveLength(2);
    await allow.press("Space"); await expect.poll(fixture).toEqual([["A", "allow_once"], ["B", "deny"], ["D", "allow_once"]].map(([approvalId, decision]) => ({
      type: "approve", sessionId: "fixture-session", runId: "fixture-run", approvalId, decision,
    })));
    const site = page.getByRole("button", { name: "Remember site" });
    await expect(site).toBeHidden();
    await page.evaluate(() => (window as unknown as { fixture: Stub }).fixture.next("E", "https://one.example.com"));
    await expect(label).toContainText("https://one.example.com with fixture (model: local)"); await expect(site).toBeVisible();
    await site.press("Enter");
    await expect.poll(async () => (await fixture()).at(-1)).toEqual({ type: "approve", sessionId: "fixture-session", runId: "fixture-run", approvalId: "E", decision: "allow_site" });
    await page.evaluate(() => (window as unknown as { fixture: Stub }).fixture.next("F", "https://invalid.example.com/path"));
    await expect.poll(async () => (await fixture()).at(-1)?.decision).toEqual("deny");
    expect(await win.evaluate(w => w.isVisible())).toBe(false);
  } finally { await app?.close(); await rm(root, { recursive: true, force: true }); }
});
