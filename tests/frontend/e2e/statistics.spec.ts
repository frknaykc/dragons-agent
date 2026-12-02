import { test, expect, _electron as electron } from "@playwright/test";
import { contrast } from "./rendered-contrast.js";
import { randomUUID } from "node:crypto";
import { mkdir, mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { getDragonsConfigPath, saveDragonsConfig } from "../../../dist/config.js";
import { createDragonsProfileStore } from "../../../dist/profiles.js";
import { createSessionStore } from "../../../dist/session-store.js";
import { createProfileUsage } from "../../../dist/profile-usage.js";

test("Statistics reads both workspaces through the production bridge and returns to the draft", async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), "dragons-statistics-window-")));
  let app: Awaited<ReturnType<typeof electron.launch>> | undefined;
  try {
    const home = join(root, "home"); await mkdir(home);
    const env: Record<string,string> = {HOME:home, USERPROFILE:home, DRAGONS_E2E_ROOT:root};
    for (const key of ["PATH", "TMPDIR", "TMP", "TEMP"]) if (process.env[key]) env[key] = process.env[key]!;
    const profiles = createDragonsProfileStore({configPath:getDragonsConfigPath({homeDirectory:home, platform:process.platform})});
    const profile = await profiles.select(`stats-${randomUUID()}`);
    await saveDragonsConfig({provider:"local", model:"fixture", localEndpoint:"http://127.0.0.1:1/v1"}, profile.configPath);
    const usage = createProfileUsage(dirname(profile.configPath));
    const at = new Date().toISOString();
    async function assign(directory: string, name: string) {
      const store = createSessionStore(directory);
      const session = await store.create({provider:"local",model:"fixture",workingDirectory:join(root,"workspace-B")});
      await store.mutate!(session.id, s => ({...s,desktop:{title:"",tags:[],organization:{project:{name,folder:"assigned"}}}}));
    }
    await assign(profile.sessionDirectory,"Never run");
    await assign(profiles.paths("other-profile").sessionDirectory,"Foreign membership");
    for (let i = 0; i < 27; i++) await usage.recordRun({key:`run-${i}`, at:i ? at : new Date(Date.parse(at) - 87 * 86_400_000).toISOString(), sessionId:randomUUID(), provider:"local", model:"window-fixture",
      workspace:join(root, i % 2 ? "workspace-A" : "workspace-B"), project:{name:`Project ${i}`, folder:`p${i}`}, tokens:i === 26 ? null : i === 25 ? 0 : 1, used:17, maximum:200});
    app = await electron.launch({args:[resolve("tests/fixtures/desktop-home-app.mjs")],env});
    const page = await app.firstWindow(); const prompt = page.locator("#prompt");
    await page.emulateMedia({ reducedMotion: "reduce" });
    await prompt.fill("unsent statistics fixture");
    const rail = page.getByRole("navigation",{name:"Desktop navigation"});
    const [entryOpacity] = await Promise.all([
      page.evaluate(() => new Promise<string>(resolve => {
        const observer = new MutationObserver(() => {
          const panel = document.querySelector(".statistics-page");
          if (panel) { observer.disconnect(); resolve(getComputedStyle(panel).opacity); }
        });
        observer.observe(document.body, {childList:true, subtree:true});
      })),
      rail.getByRole("button",{name:"Statistics"}).press("Enter"),
    ]);
    expect(entryOpacity).toBe("1"); // No initial fade under reduced motion.
    const stats = page.getByRole("region",{name:"Statistics",exact:true});
    await expect(stats.getByText("local · window-fixture")).toBeVisible();
    await expect(stats.getByRole("region", {name:"Total Tokens", exact:true}).locator("strong")).toHaveText("25");
    const days = stats.getByRole("radiogroup", {name:/Activity by day/}).getByRole("radio");
    await expect(days.last()).toHaveAccessibleName(/26 completed runs/);
    const ranks = stats.getByRole("region", {name:"Projects by Tokens"});
    await expect(ranks.locator("li .stat-segments")).toHaveCount(5);
    await stats.getByRole("button", {name:"Measurement details"}).press("Enter");
    const chart = stats.getByRole("region", {name:"Recorded runs by window"}).locator(".recharts-bar-rectangle path");
    await expect(chart).toHaveCount(3);
    const bar = (await chart.first().boundingBox())!;
    expect(bar.width).toBeGreaterThan(bar.height);
    await expect(stats.getByRole("region", {name:"Recorded runs by window"}).getByRole("listitem").last()).toContainText("27 runs");
    const [first, week] = await days.evaluateAll(cells => [cells[0]!, cells[7]!].map(cell => {
      const {x, y} = cell.getBoundingClientRect(); return {x, y};
    }));
    expect(week.x).toBeGreaterThan(first.x); expect(week.y).toBe(first.y);
    const active = days.last(); await active.focus();
    await expect(stats.locator(".stat-inspection")).toHaveText(/26 completed runs/);
    await expect(active).not.toHaveCSS("background-color", await days.first().evaluate(el => getComputedStyle(el).backgroundColor));
    await active.press("Home"); await expect(days.first()).toBeFocused();
    const contexts = stats.getByRole("region",{name:"Session inventory"});
    await contexts.getByRole("button",{name:"Session inventory"}).press("Enter");
    await expect(contexts.getByText(/No retained measurement date/)).toBeVisible();
    const projects = stats.getByRole("region",{name:"Known projects"});
    await projects.getByRole("button",{name:"Known projects"}).press("Enter");
    await expect(projects.getByRole("listitem")).toHaveCount(25); await projects.getByRole("button",{name:"Next page"}).press("Enter");
    await expect(projects.getByRole("listitem")).toHaveCount(3); await expect(projects.getByText("Page 2")).toBeVisible();
    for (const name of ["Never run", "Project 26"]) await expect(projects.getByRole("listitem").filter({hasText:name})).toContainText("Not measured");
    await expect(projects.getByRole("listitem").filter({hasText:"Project 25"})).toContainText("0 tokens");
    await expect(stats.getByText(/Foreign membership/)).toHaveCount(0);
    const accents = new Set<string>();
    for (const [mode, theme] of [["Dark", "Dragon"], ["Dark", "GitHub"], ["Light", "Nous"]] as const) {
      await rail.getByRole("link", { name: "Settings" }).click();
      const nav = page.getByRole("navigation", { name: "Settings navigation" });
      await nav.getByRole("button", { name: "Appearance", exact: true }).click();
      await nav.getByRole("button", { name: "Theme", exact: true }).click();
      await page.getByRole("radio", { name: mode, exact: true }).click();
      await page.getByRole("radio", { name: `${theme} theme`, exact: true }).click();
      await rail.getByRole("button", { name: "Statistics" }).press("Enter");
      await active.press("Home"); await expect(days.first()).toBeFocused();
      const [accent, ring] = await page.evaluate(() => {
        const probe = document.body.appendChild(document.createElement("span"));
        probe.style.color = "var(--color-signal)";
        probe.style.outlineColor = "var(--color-ring)";
        const style = getComputedStyle(probe);
        const colors = [style.color, style.outlineColor] as const;
        probe.remove();
        return colors;
      });
      accents.add(accent);
      await expect(stats.getByRole("region", {name:"Total Tokens", exact:true})).toHaveCSS("border-inline-start-color", accent);
      await expect(active).toHaveCSS("background-color", accent);
      await expect(days.first()).toHaveCSS("outline-color", ring);
      await expect(ranks.locator('.stat-segments [data-slot="progress-indicator"]').first()).toHaveCSS("background-color", accent);
      await page.screenshot({path: test.info().outputPath(`${mode}-${theme}-calendar.png`)});
      const checkedTextColors = await stats.evaluate(el => [getComputedStyle(el).color, getComputedStyle(el.querySelector(".stat-subtitle")!).color]);
      for (const fill of await stats.locator("svg text").evaluateAll(nodes => [...new Set(nodes.map(n => getComputedStyle(n).fill))])) {
        expect(checkedTextColors).toContain(fill);
      }
      if (theme === "Dragon") {
        for (const name of ["Top AI Models", "Projects by Tokens"]) {
          await stats.getByRole("heading", {name, exact:true}).evaluate(el => el.scrollIntoView({block:"start"}));
          await page.screenshot({path: test.info().outputPath(`${name}.png`)});
        }
      }
      const samples = await contrast(page, ".statistics-page");
      expect(samples.filter(s => s.ratio < s.minimum), `${mode} ${theme}: measured text and keyboard focus`).toEqual([]);
    }
    expect(accents.size).toBe(3);
    const win = await app.browserWindow(page);
    await win.evaluate(w => w.setContentSize(720, 720));
    await expect.poll(() => page.evaluate(() => innerWidth)).toBe(720);
    const contentWidth = (await stats.boundingBox())!.width;
    await expect.poll(() => stats.locator(".stat-rank-grid").evaluate(el => getComputedStyle(el).gridTemplateColumns.split(" ").length)).toBe(contentWidth < 600 ? 1 : 2);
    expect(await stats.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
    await active.press("Home"); await expect(days.first()).toBeFocused();
    await days.first().press("ArrowRight"); await expect(days.nth(7)).toBeFocused();
    await days.first().press("End"); await expect(active).toBeFocused();
    await active.press("Escape");
    await expect(prompt).toBeFocused(); await expect(prompt).toHaveValue("unsent statistics fixture");
    await rail.getByRole("button",{name:"Statistics"}).press("Enter");
    await stats.getByRole("button",{name:"Back to chat"}).press("Enter");
    await expect(prompt).toBeFocused(); await expect(prompt).toHaveValue("unsent statistics fixture");
  } finally { try { await app?.close(); } finally { await rm(root,{recursive:true,force:true}); } }
});

test("Empty and measured profiles keep calendar, chart and dial rows legible at three window sizes", async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), "dragons-statistics-layout-")));
  let app: Awaited<ReturnType<typeof electron.launch>> | undefined;
  try {
    const home = join(root, "home"); await mkdir(home);
    const env: Record<string,string> = {HOME:home, USERPROFILE:home, DRAGONS_E2E_ROOT:root};
    for (const key of ["PATH", "TMPDIR", "TMP", "TEMP"]) if (process.env[key]) env[key] = process.env[key]!;
    const profiles = createDragonsProfileStore({configPath:getDragonsConfigPath({homeDirectory:home, platform:process.platform})});
    const profile = await profiles.select("chart-fixture");
    await saveDragonsConfig({provider:"local", model:"fixture", localEndpoint:"http://127.0.0.1:1/v1"}, profile.configPath);
    app = await electron.launch({args:[resolve("tests/fixtures/desktop-home-app.mjs")],env});
    const page = await app.firstWindow(); await page.emulateMedia({reducedMotion:"reduce"});
    const entry = page.getByRole("button", {name:"Statistics",exact:true}); await entry.click();
    const stats = page.getByRole("region", {name:"Statistics",exact:true});
    const calendar = stats.getByRole("region", {name:"Activity Overview"});
    const preview = stats.getByRole("region", {name:"Session Context",exact:true});
    const context = stats.getByRole("region", {name:"Session inventory"});
    await expect(calendar.getByText("No completed runs have been measured.")).toBeVisible();
    await expect(preview.getByText("Context not measured")).toBeVisible();
    await expect(stats.getByText("Awaiting activity", {exact:true})).toBeVisible();
    const ghost = stats.getByRole("region", {name:"Token Consumption"}).locator('svg[aria-hidden="true"]');
    await expect(ghost).toBeVisible();
    await page.emulateMedia({reducedMotion:"no-preference"});
    expect(await stats.evaluate(el => el.getAnimations({subtree:true}).length)).toBe(0);
    await expect(stats.locator(".recharts-bar-rectangle")).toHaveCount(0);
    const tiles = stats.getByRole("group", {name:"Key measurements"});
    expect((await tiles.innerText()).match(/—/g)).toHaveLength(6);
    expect(await tiles.ariaSnapshot()).toContain("Not measured");
    await expect(stats.getByText("— Not measured", {exact:true})).toBeVisible();
    const windows = stats.getByRole("region", {name:"Time Range Comparison"});
    for (const days of [30,60,90]) await expect(windows.getByText(`${days} days`)).toBeVisible();
    await expect(stats.locator(".stat-tile")).toHaveCount(6); await expect(stats.locator(".stat-panel")).toHaveCount(10);
    await page.screenshot({path:test.info().outputPath("empty.png")});
    await stats.getByRole("button", {name:"Back to chat"}).click();

    const sessions = createSessionStore(profile.sessionDirectory), usage = createProfileUsage(dirname(profile.configPath));
    const now = new Date(), start = new Date(now.getFullYear(), now.getMonth() - 1, 0, 12);
    for (let i = 0; i < 26; i++) {
      const workspace = join(root, "workspace-A");
      const session = await sessions.create({provider:"local",model:"fixture",workingDirectory:workspace});
      if (i > 2) continue; // Keep unmeasured rows on both inventory pages.
      const name = ["Navigation", "Documentation", "Desktop chart accessibility review"][i]!;
      await usage.recordRun({key:`layout-${i}`,at:(i ? now : start).toISOString(),sessionId:session.id,provider:"local",model:i ? "editor" : "reviewer",
        workspace,project:{name,folder:`project-${i}`},tokens:[320,870,150][i]!,used:[0,17,265][i]!,maximum:200});
    }
    await entry.click(); await expect(calendar.getByRole("radio").last()).toHaveAccessibleName(/2 completed runs/);
    await expect(stats.getByText("Awaiting activity", {exact:true})).toHaveCount(0);
    await expect(calendar.locator(".stat-calendar-grid")).toHaveCSS("animation-name", "stat-measure-in");
    await expect(ghost).toHaveCSS("animation-name", "none");
    await page.emulateMedia({reducedMotion:"reduce"});
    await expect(calendar.locator(".stat-calendar-grid")).toHaveCSS("animation-name", "none");
    await context.getByRole("button",{name:"Session inventory"}).press("Enter");
    const win = await app.browserWindow(page);
    for (const width of [1280, 960, 640]) {
      await win.evaluate((w, size) => w.setContentSize(size, 800), width);
      await expect.poll(() => page.evaluate(() => innerWidth)).toBe(width);
      const layout = await stats.evaluate(el => {
        let scroll = el.parentElement;
        while (scroll && !/auto|scroll/.test(getComputedStyle(scroll).overflowY)) scroll = scroll.parentElement;
        const columns = (selector: string) => getComputedStyle(el.querySelector(selector)!).gridTemplateColumns.split(" ").length;
        return {window:[innerWidth,innerHeight], content:el.clientWidth, visibleHeight:(scroll ?? document.documentElement).clientHeight,
          tiles:columns(".stat-tiles"), graphs:columns(".stat-pair"), ranks:columns(".stat-rank-grid")};
      });
      await test.info().attach(`statistics-layout-${width}`, {body:JSON.stringify(layout),contentType:"application/json"});
      expect(layout.graphs).toBe(layout.content < 600 ? 1 : 2);
      expect(layout.ranks).toBe(layout.content < 600 ? 1 : layout.content < 800 ? 2 : 4);
      if (layout.content >= 600) expect(layout.tiles).toBe(layout.content < 800 ? 3 : 6);
      const months = await calendar.locator("svg text").evaluateAll(nodes => nodes.slice(7).map(el => {
        const {left,right,top,bottom} = el.getBoundingClientRect(); return {left,right,top,bottom};
      }));
      expect(months.length).toBeGreaterThanOrEqual(3);
      expect(months[0]!.right <= months[1]!.left || months[0]!.bottom <= months[1]!.top).toBe(true);
      const chart = stats.getByRole("region", {name:"Projects by Tokens"});
      const labels = chart.getByRole("listitem"); await expect(labels).toHaveCount(3);
      for (let i = 0; i < 3; i++) {
        const label = (await labels.nth(i).boundingBox())!, bar = (await labels.nth(i).locator(".stat-segments").boundingBox())!;
        expect(bar.width).toBeGreaterThan(0); expect(bar.y).toBeGreaterThanOrEqual(label.y);
        expect(bar.y + bar.height).toBeLessThanOrEqual(label.y + label.height + 1);
      }
      expect(await stats.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
      for (const label of ["0%", "8.5%", "132.5%"]) {
        const row = context.getByRole("listitem").filter({hasText:`${label} of capacity`});
        await expect(row.locator("svg text")).toHaveText(label);
        expect(await row.ariaSnapshot()).toContain(`${label} of capacity`);
      }
      if (width === 1280) {
        await chart.getByRole("heading", {name:"Projects by Tokens",exact:true}).evaluate(el => el.scrollIntoView({block:"start"}));
        await page.screenshot({path:test.info().outputPath("measured-projects.png")});
      } else if (width === 640) {
        await context.getByRole("heading").evaluate(el => el.scrollIntoView({block:"start"}));
        await page.screenshot({path:test.info().outputPath("narrow-context.png")});
      }
    }
    await context.getByRole("button", {name:"Next page"}).click();
    await expect(context.getByRole("listitem")).toHaveCount(1); await expect(context.getByText("Context not measured")).toBeVisible();
  } finally { try { await app?.close(); } finally { await rm(root,{recursive:true,force:true}); } }
});
