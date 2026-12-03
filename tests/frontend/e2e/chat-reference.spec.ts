import { test, expect, _electron as electron, type ElectronApplication, type Locator } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { mkdtemp, mkdir, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { contrast } from "./rendered-contrast.js";
import { ElectronEnvironment } from "./electron-environment.js";

const path = `layout/${"ConversationLayout".repeat(10)}Notes.txt`;
const before = "Before: original layout";
const lines = ["After: full conversation column", `layout=${"bounded-column-".repeat(21)}`,
  ...Array.from({ length: 22 }, (_, i) => `Check ${String(i + 1).padStart(2, "0")}: the composer stays visible.`)];
const prompt = "راجع تخطيط المحادثة. Record the changes and explain how the compact view behaves.\n```ts\nconst compact = true;\n```";
const initial = ["**Conversation layout** now uses the full column. The assistant keeps a *readable* measure.",
  "- Keep `layout` inside the column.\n- Scroll wide code locally.", "1. Read the summary.\n2. Inspect the saved patch.",
  "At a narrow width, a long identifier should wrap without pushing the composer aside: " + "ConversationLayout".repeat(20),
  "```ts\nconst layout = '" + "column-".repeat(52) + "';\n```"].join("\n\n");
const chunks = [initial, ...[1, 2, 3].map(part => Array.from({ length: 8 }, (_, i) =>
  `\n\nLayout check ${part}.${i + 1}: keep the active line in view.`).join(""))];
const markdown = chunks.join("");
type StreamFixture = { nextChunk?: () => void };

async function position(item: Locator) {
  await item.evaluate(node => node.scrollIntoView({ block: "center", behavior: "instant" }));
}
async function dimensions(item: Locator) {
  return item.evaluate(node => ({ w: node.clientWidth, h: node.clientHeight, sw: node.scrollWidth, sh: node.scrollHeight }));
}

test("six chat references retain their geometry, keyboard actions and historical patch across three widths", async ({}, info) => {
  test.setTimeout(120_000);
  const root = await realpath(await mkdtemp(join(tmpdir(), "dragons-chat-visual-")));
  const home = join(root, "home"), tmp = join(root, "tmp");
  const endpoint = "http://127.0.0.1:9/v1";
  const env: Record<string, string> = { HOME: home, USERPROFILE: home, TMPDIR: tmp, TMP: tmp, TEMP: tmp,
    XDG_CONFIG_HOME: join(home, ".config"), XDG_CACHE_HOME: join(home, ".cache"), GIT_CONFIG_NOSYSTEM: "1",
    DRAGONS_REAL_HOST_ROOT: root, DRAGONS_REAL_HOST_PROFILE: `e2e-${randomUUID()}`, DRAGONS_REAL_HOST_CHAT_ONLY: "1",
    DRAGONS_REAL_HOST_ENDPOINT: endpoint };
  for (const key of ["PATH", "SystemRoot", "DISPLAY", "XAUTHORITY"]) if (process.env[key]) env[key] = process.env[key]!;
  let app: ElectronApplication | undefined;
  let environment: ElectronEnvironment | undefined;
  try {
    await Promise.all([mkdir(home), mkdir(tmp)]);
    app = await electron.launch({ args: [resolve("tests/fixtures/desktop-real-host-app.mjs"), ...(process.platform === "darwin" ? ["-AppleShowScrollBars", "Always"] : [])], env });
    const page = await app.firstWindow();
    environment = new ElectronEnvironment(app, page, info);
    await environment.start();
    const errors: string[] = [];
    page.on("pageerror", e => errors.push(e.message));
    page.on("request", req => { if (/^https?:/.test(req.url())) errors.push("Unexpected renderer network request"); });
    // Advance a real Local SSE response between assertions, without timers, DOM injection or sockets.
    await app.evaluate((_, data) => {
      let turn = 0;
      globalThis.fetch = async (input, init) => {
        const req = new Request(input, init);
        if (++turn > 6 || req.url !== data.endpoint + "/chat/completions" || req.method !== "POST" || req.headers.has("authorization")) {
          throw new Error("Unexpected reference fixture request");
        }
        const frame = (delta: object, finish_reason: string | null) => `data: ${JSON.stringify({ id: `reference-${turn}`, choices: [{ index: 0, delta, finish_reason }] })}\n\n`;
        const headers = { "content-type": "text/event-stream" };
        if (turn === 2) return new Response(new ReadableStream({ start(controller) {
          let i = 0;
          const advance = () => {
            const last = i === data.chunks.length - 1;
            controller.enqueue(new TextEncoder().encode(frame({ content: data.chunks[i++] }, last ? "stop" : null) + (last ? "data: [DONE]\n\n" : "")));
            if (last) { controller.close(); delete (globalThis as StreamFixture).nextChunk; }
          };
          (globalThis as StreamFixture).nextChunk = advance; advance();
        } }), { headers });
        const deniedReply = turn === 4 || turn === 6;
        const delta = deniedReply ? { content: "The denied file was not written." } : { tool_calls: [{ index: 0, id: `reference-edit-${turn}`, type: "function",
          function: { name: "write_file", arguments: JSON.stringify({ path: turn === 1 ? data.path : "denied.txt", content: data.content }) } }] };
        return new Response(frame(delta, deniedReply ? "stop" : "tool_calls") + "data: [DONE]\n\n", { headers });
      };
    }, { endpoint, path, content: lines.join("\n") + "\n", chunks });
    // Capture the argument of the actual renderer clipboard write. Never inspect
    // or replace the developer's OS clipboard (HOME isolation does not cover it).
    const copies: string[] = [];
    await page.exposeFunction("recordReferenceCopy", (text: string) => { copies.push(text); });
    await page.evaluate(() => Object.defineProperty(navigator.clipboard, "writeText", {
      value: (window as unknown as { recordReferenceCopy: (text: string) => Promise<void> }).recordReferenceCopy,
    }) && undefined);
    const file = join(root, "workspace", path);
    await mkdir(join(root, "workspace", "layout"));
    await writeFile(file, before + "\n");
    await page.locator("#create").click();
    const resize = async (width: number) => {
      await environment!.resize("content", width, 720);
      await expect.poll(() => page.evaluate(() => [innerWidth, innerHeight]), `Requested native content ${width}×720 CSS px`).toEqual([width, 720]);
    };
    await resize(720);
    // A first-use suggestion is editable input, not permission to start a run.
    const draft = page.locator("#prompt");
    await page.getByRole("button", { name: "Add context and options", exact: true }).press("Enter");
    const suggestion = page.getByText("Summarize this project", { exact: true });
    await expect(suggestion).toBeVisible();
    await expect(suggestion).toBeInViewport({ ratio: 1 });
    await suggestion.press("Enter");
    await expect(draft).toBeFocused();
    await expect(draft).toHaveValue(/summarize/i);
    await expect(page.locator(".chat-message")).toHaveCount(0);
    await expect(page.locator("#allow")).not.toBeVisible();
    await draft.fill(prompt); await page.locator("#send").click();
    const shot = (name: string) => page.screenshot({ path: info.outputPath(name + ".png"), scale: "css", animations: "disabled" });
    const composer = page.locator("#composer");
    const samples: Record<string, Awaited<ReturnType<typeof contrast>>> = {};
    async function sample(key: string, selector: string, borders?: string) {
      const values = await contrast(page, selector, borders);
      samples[key] = values; expect(values.filter(v => v.ratio < v.minimum), key).toEqual([]);
    }
    const approval = page.getByRole("region", { name: "Operation approval" });
    await expect(approval).toBeVisible();
    await page.locator("#deny").press("Tab"); await expect(page.locator("#allow")).toBeFocused();
    await sample("initial-approval", "#approval", "button");
    for (const width of [720, 1100, 1680]) {
      await resize(width);
      await expect(page.locator("#allow")).toBeInViewport({ ratio: 1 });
      await expect(page.locator("#deny")).toBeInViewport({ ratio: 1 });
      await expect(page.locator("#prompt")).toBeInViewport({ ratio: 1 });
      await shot(`${width}-approval`);
    }
    await page.locator("#allow").press("Enter");
    const assistant = page.locator(".chat-message.assistant"), user = page.locator(".chat-message.user");
    const summary = page.getByRole("button", { name: "write_file WRITE Completed", exact: true });
    await expect(assistant.locator("strong")).toHaveText("Conversation layout");
    await expect(user).toHaveCount(1);
    await expect(user).toContainText("راجع تخطيط المحادثة");
    await expect(user.locator(".rich-message-text")).toHaveCSS("direction", "rtl");
    await expect(user.locator("pre")).toHaveCSS("direction", "ltr");
    await expect(summary).toBeVisible();
    expect(await readFile(file, "utf8")).toBe(lines.join("\n") + "\n");
    await writeFile(file, "Later worktree version; not an operation row.\n");
    const log = page.getByRole("log", { name: "Conversation" });
    const details = assistant.getByRole("group", { name: "Message details and actions" });
    const branch = details.getByRole("button", { name: "Branch from this message" });
    const copy = details.getByRole("button", { name: "Copy message" });
    const rows = page.getByRole("region", { name: `Patch rows for ${path}`, exact: true });
    // macOS fixture requests classic scrollbars for this process, not the user's defaults.
    const chat = page.locator(".conversation");
    await expect(page.locator("[data-slot='message-scroller-viewport']")).toHaveCount(1);
    const gap = () => chat.evaluate(el => Math.round(el.scrollHeight - el.clientHeight - el.scrollTop));
    const advance = () => app!.evaluate(() => (globalThis as StreamFixture).nextChunk!());
    await expect.poll(gap).toBeLessThanOrEqual(1);
    await advance(); await expect(assistant).toContainText("Layout check 1.8");
    await expect.poll(gap).toBeLessThanOrEqual(1);
    await position(user); const end = page.getByRole("button", { name: "Scroll to end" });
    await expect(end).toHaveCount(1);
    const at = await chat.evaluate(el => el.scrollTop);
    await advance(); await expect(assistant).toContainText("Layout check 2.8");
    expect(await chat.evaluate(el => el.scrollTop)).toBe(at);
    await shot("stream-detached"); await expect(end).toBeInViewport({ ratio: 1 });
    expect(await end.evaluate(el => { const r = el.getBoundingClientRect(); return el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)); })).toBe(true);
    await end.press("Enter"); await expect(chat).toBeFocused(); await expect(end).toHaveCount(0); await expect.poll(gap).toBeLessThanOrEqual(1);
    await advance(); await expect(assistant).toContainText("Layout check 3.8");
    await expect(page.locator("#send")).toBeEnabled(); await expect.poll(gap).toBeLessThanOrEqual(1);
    if (process.platform === "darwin") await expect.poll(() => chat.evaluate(el => (el as HTMLElement).offsetWidth - el.clientWidth)).toBeGreaterThan(0);
    await page.locator("#prompt").fill("@file(notes.md)");
    const bounds = (await log.boundingBox())!;
    for (const item of [composer, page.locator(".composer-context")]) {
      const box = (await item.boundingBox())!;
      expect(Math.abs(bounds.x - box.x)).toBeLessThanOrEqual(2);
      expect(Math.abs(bounds.x + bounds.width - box.x - box.width)).toBeLessThanOrEqual(2);
    }
    await page.getByRole("button", { name: "Remove file reference notes.md" }).click();
    await expect(page.locator("#prompt")).toHaveValue("");
    const measurements = [];
    const setTheme = async (theme: string, mode: string) => {
      await page.getByRole("link", { name: "Settings", exact: true }).click();
      const nav = page.getByRole("navigation", { name: "Settings navigation" });
      await nav.getByRole("button", { name: "Appearance", exact: true }).click();
      await nav.getByRole("button", { name: "General", exact: true }).click();
      await page.getByRole("radiogroup", { name: "Pixel background motion" }).getByRole("radio", { name: "Static", exact: true }).click();
      await nav.getByRole("button", { name: "Theme", exact: true }).click();
      await page.getByRole("radio", { name: mode, exact: true }).click();
      await page.getByRole("radio", { name: `${theme} theme`, exact: true }).click();
      await page.getByRole("button", { name: "Home", exact: true }).click();
      await expect(page.locator("html")).toHaveAttribute("data-appearance-mode", mode.toLowerCase());
      await expect(page.locator("html")).toHaveAttribute("data-appearance-theme", theme === "Dragon" ? "dragon" : "dragons-blue");
    };
    for (const [theme, mode] of [["Dragon", "Dark"], ["Dragons Blue", "Dark"], ["Dragon", "Light"]] as const) {
      await setTheme(theme, mode);
      for (const width of [720, 1100, 1680]) {
        await resize(width);
        const view = `${width}-${theme === "Dragon" ? "" : "blue-"}${mode.toLowerCase()}`;
        const checkBounds = async () => {
          for (const item of [page.locator("html"), page.locator(".conversation"), log]) {
            const { sw, w } = await dimensions(item); expect(sw).toBeLessThanOrEqual(w + 1);
          }
          await expect(composer).toBeInViewport({ ratio: 1 });
        };
        await position(user); await checkBounds();
        const u = (await user.boundingBox())!, c = (await log.boundingBox())!;
        const input = (await composer.boundingBox())!;
        expect(Math.abs(input.x - c.x)).toBeLessThanOrEqual(2);
        expect(Math.abs(input.x + input.width - c.x - c.width)).toBeLessThanOrEqual(2);
        expect(u.width).toBeLessThan(c.width * .92);
        expect(Math.abs(u.x + u.width - c.x - c.width)).toBeLessThan(1);
        await expect(log.locator(".message-role")).toHaveCount(0);
        await expect(user.locator("[data-slot='bubble-content']")).not.toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
        await expect(assistant).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
        await expect(assistant).toHaveCSS("border-inline-start-width", "0px");
        await expect(summary).toHaveAttribute("aria-expanded", "false");
        const s = (await summary.boundingBox())!, a = (await assistant.boundingBox())!;
        expect(u.y + u.height).toBeLessThanOrEqual(s.y); expect(s.y + s.height).toBeLessThanOrEqual(a.y);
        expect(s.height).toBeLessThanOrEqual(40);
        await shot(`${view}-01-user-03-activity`);
        await position(assistant.locator("strong"));
        await expect(assistant.locator("em")).toHaveText("readable");
        await expect(assistant.locator("ul li")).toHaveCount(2); await expect(assistant.locator("ol li")).toHaveCount(2);
        await expect(assistant.locator("li code")).toHaveText("layout");
        const code = await dimensions(assistant.locator("pre")); expect(code.sw).toBeGreaterThan(code.w);
        const prose = await dimensions(assistant.locator("p").filter({ hasText: "At a narrow width" }));
        expect(prose.sw).toBeLessThanOrEqual(prose.w + 1); await checkBounds();
        await shot(`${view}-02-markdown`);
        await summary.press("Enter"); await expect(summary).toBeFocused();
        await expect(summary).toHaveAttribute("aria-expanded", "true");
        await sample(view, "#messages");
        await expect(rows.locator(".patch-deleted")).toHaveText(`-${before}`);
        await expect(rows.locator(".patch-added")).toHaveCount(lines.length);
        await expect(rows).not.toContainText("Later worktree version");
        const colors = await Promise.all(["added", "deleted"].map(kind => rows.locator(`.patch-${kind}`).first().evaluate(n => getComputedStyle(n).color)));
        expect(colors).toEqual(mode === "Dark" ? ["rgb(155, 231, 178)", "rgb(255, 172, 173)"] : ["rgb(32, 85, 35)", "rgb(141, 26, 37)"]);
        const patch = await dimensions(rows); expect(patch.sh).toBeGreaterThan(patch.h); expect(patch.sw).toBeGreaterThan(patch.w);
        await expect(rows).toHaveCSS("font-family", /monospace/);
        const pathLabel = page.locator(".patch-path"); await expect(pathLabel).toHaveText(path);
        const fileToggle = page.getByRole("button", { name: `Patch details for ${path}` });
        await fileToggle.press("Space"); await expect(rows).toHaveCount(0);
        await fileToggle.press("Space"); await expect(fileToggle).toBeFocused();
        const fileSize = await dimensions(fileToggle); expect(fileSize.sw).toBeLessThanOrEqual(fileSize.w + 1);
        await position(pathLabel); await checkBounds(); await shot(`${view}-04-disclosure-05-patch`);
        await page.getByRole("button", { name: "Copy patch", exact: true }).press("Enter");
        const patchText = await rows.textContent(); expect(copies.at(-1)).toBe(patchText);
        await summary.press("Space"); await expect(summary).toBeFocused(); await expect(rows).toHaveCount(0);
        await branch.press("Enter"); const dialog = page.getByRole("alertdialog", { name: "Create a new chat?" });
        const cancel = dialog.getByRole("button", { name: "Cancel" }); await expect(cancel).toBeFocused();
        await page.keyboard.press("Shift+Tab"); await expect(dialog.getByRole("button").last()).toBeFocused();
        await page.keyboard.press("Tab"); await expect(cancel).toBeFocused(); await page.keyboard.press("Escape");
        await expect(branch).toBeFocused(); await page.keyboard.press("Tab"); await expect(copy).toBeFocused();
        await page.keyboard.press("Enter"); await expect(details.getByRole("status").filter({ hasText: "Copied" })).toBeVisible();
        expect(copies.at(-1)).toBe(markdown);
        await expect(details.locator("time")).toHaveAccessibleDescription(/^Completed:/);
        await expect(details).toHaveCSS("flex-wrap", "wrap");
        // Trigger a real full-width status line; no artificial CSS or viewport narrowing.
        await page.locator("#prompt").fill("Unsent fixture draft"); await branch.press("Enter");
        await expect(details.getByText("Your draft was kept. Clear it before branching.")).toBeVisible();
        const footer = (await details.boundingBox())!;
        const footerRows = await details.evaluate(el => new Set([...el.children].map(child => Math.round(child.getBoundingClientRect().top + child.getBoundingClientRect().height / 2))).size);
        expect(footerRows).toBeGreaterThanOrEqual(2);
        expect((await details.getByText("Your draft was kept. Clear it before branching.", { exact: true }).boundingBox())!.y).toBeGreaterThanOrEqual((await branch.boundingBox())!.y + (await branch.boundingBox())!.height);
        const d = await dimensions(details); expect(d.sw).toBeLessThanOrEqual(d.w + 1);
        await position(details); await checkBounds(); await shot(`${view}-06-footer`);
        await page.locator("#prompt").fill("");
        const usage = page.locator(".status-bar .conversation-usage"); await usage.focus();
        await expect(usage).toHaveAccessibleDescription(/Latest run only/);
        await expect(page.locator(".chat-detail-hint")).toBeInViewport({ ratio: 1 });
        await shot(`${view}-usage`); await page.keyboard.press("Escape"); await expect(usage).toBeFocused();
        await expect(page.locator(".chat-detail-hint")).toHaveCount(0);
        measurements.push({ width, mode, theme, column: c.width, user: u.width, summary: s.height, prose, code, patch, colors,
          footerHeight: footer.height, footerRows, composer: await composer.boundingBox() });
      }
    }
    await resize(720);
    await draft.fill("Do not allow this edit."); await page.locator("#send").click(); await expect(approval).toBeVisible();
    await page.locator("#allow").press("Shift+Tab"); await expect(page.locator("#deny")).toBeFocused();
    await sample("light-approval", "#approval", "button");
    for (const width of [1680, 1100, 720]) {
      await resize(width); await expect(approval).toBeInViewport({ ratio: 1 }); await expect(composer).toBeInViewport({ ratio: 1 });
      await shot(`${width}-light-approval`);
    }
    await page.emulateMedia({ forcedColors: "active", reducedMotion: "reduce" });
    expect(await page.evaluate(() => matchMedia("(forced-colors: active)").matches && matchMedia("(prefers-reduced-motion: reduce)").matches)).toBe(true);
    await expect(page.locator('.chat-progress [data-slot="spinner"]')).toHaveCSS("animation-name", "none");
    await expect(page.locator(".workspace > .pixel-background")).toBeHidden();
    await expect(page.getByRole("button", { name: "write_file WRITE Awaiting approval" })).toBeVisible();
    await sample("forced-approval", "#approval", "button"); await shot("720-forced-approval");
    await page.keyboard.press("Enter"); await expect(page.locator("#send")).toBeEnabled();
    const denied = page.getByRole("button", { name: "write_file WRITE Denied", exact: true });
    await denied.press("Space"); await expect(denied).toBeFocused(); await expect(log).toContainText("Authorization denied for write_file.");
    await sample("forced-denied", "#messages"); await shot("720-forced-denied");
    await expect(readFile(join(root, "workspace", "denied.txt"))).rejects.toMatchObject({ code: "ENOENT" });
    await resize(1100); await page.locator("#create").click(); await expect(denied).toHaveCount(0);
    await expect(approval).toBeHidden(); await expect(end).toHaveCount(0); await expect(page.locator("#prompt")).toHaveValue("");
    await page.emulateMedia({ forcedColors: "none", reducedMotion: "reduce" }); await setTheme("Dragons Blue", "Dark");
    await draft.fill("Check the blue palette decision controls."); await page.locator("#send").click(); await expect(approval).toBeVisible();
    await page.locator("#allow").press("Shift+Tab");
    for (const width of [720, 1100, 1680]) {
      await resize(width); await expect(approval).toBeInViewport({ ratio: 1 }); await expect(composer).toBeInViewport({ ratio: 1 });
      await sample(`${width}-blue-approval`, "#approval", "button"); await shot(`${width}-blue-approval`);
    }
    await page.locator("#deny").press("Enter"); await expect(denied).toBeVisible(); await expect(page.locator("#send")).toBeEnabled();
    await resize(1100); await setTheme("Dragon", "Dark");
    const proof = [user.locator("[data-slot='bubble-content']"), denied, denied.locator("[data-slot='badge']"), assistant.locator("[data-slot='bubble-content']"), composer];
    const boxes = [];
    for (const el of proof) {
      await expect(el).toBeInViewport({ ratio: 1 });
      boxes.push({ slot: await el.getAttribute("data-slot"), box: await el.boundingBox() });
    }
    await shot("chat-proof"); await writeFile(info.outputPath("chat-proof.json"), JSON.stringify(boxes));
    expect(errors).toEqual([]);
    await writeFile(info.outputPath("contrast.json"), JSON.stringify(samples, null, 2));
    await writeFile(info.outputPath("measurements.json"), JSON.stringify(measurements, null, 2));
  } catch (error) {
    await environment?.failure(error);
    throw error;
  } finally { await environment?.stop(); await app?.close(); await rm(root, { recursive: true, force: true }); }
});
