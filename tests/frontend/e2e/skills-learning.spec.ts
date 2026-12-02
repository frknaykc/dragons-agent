import { test, expect, _electron as electron, type Page } from "@playwright/test";
import { createHash, randomUUID } from "node:crypto";
import { access, mkdir, mkdtemp, readFile, readdir, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

// The fixture injects only the isolated profile and credential-free local transport.
// Reads and mutations go through the shipped renderer, preload, bridge and file services.
test("Skill learning: pinned review, restart, dismissal and confirmed USER archive", async () => {
  test.setTimeout(90_000);
  const root = await realpath(await mkdtemp(join(tmpdir(), "dragons-learning-e2e-")));
  const profile = `e2e-${randomUUID()}`, home = join(root, "home"), profileDir = join(root, "settings", "profiles", profile);
  const skillDir = join(root, "workspace", ".dragons", "skills", "fixture-note"), skill = join(skillDir, "SKILL.md");
  const evidence = join(profileDir, "skill-learning.json"), control = join(profileDir, "skill-learning-control.json");
  const first = "---\nname: Fixture note\ndescription: A local review fixture\n---\nOnly review this note.\n", second = `${first}Second revision.\n`;
  const digest = createHash("sha256").update(second).digest("hex");
  const env: Record<string, string> = { HOME: home, USERPROFILE: home, XDG_CONFIG_HOME: join(home, ".config"), XDG_CACHE_HOME: join(home, ".cache"),
    DRAGONS_REAL_HOST_CHAT_ONLY: "1", DRAGONS_REAL_HOST_ROOT: root, DRAGONS_REAL_HOST_PROFILE: profile, DRAGONS_REAL_HOST_ENDPOINT: "http://127.0.0.1:1/v1" };
  for (const key of ["PATH", "TMPDIR", "TMP", "TEMP", "SystemRoot", "DISPLAY", "XAUTHORITY"]) if (process.env[key]) env[key] = process.env[key]!;
  let app: Awaited<ReturnType<typeof electron.launch>> | undefined;
  let page: Page;
  const errors: string[] = [];
  const launch = async () => {
    app = await electron.launch({ args: [resolve("tests/fixtures/desktop-real-host-app.mjs")], env }); page = await app.firstWindow();
    page.on("pageerror", e => errors.push(e.message)); await expect(page.locator("#create")).toBeEnabled();
  };
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  const learning = async () => {
    await page.getByRole("navigation", { name: "Desktop navigation" }).getByRole("button", { name: "Tools", exact: true }).click();
    await button("Manage skills").click(); await page.getByRole("tab", { name: "Learning", exact: true }).click();
  };
  const countProviderCalls = () => app!.evaluate(() => (globalThis as unknown as { fixtureChatRequests: unknown[] }).fixtureChatRequests.length);
  const store = async () => JSON.parse(await readFile(evidence, "utf8"));
  try {
    await mkdir(home); await mkdir(skillDir, { recursive: true }); await writeFile(skill, first);
    await launch(); await page!.locator("#create").click(); await expect(page!.locator("#send")).toBeEnabled();
    const sessions = join(profileDir, "sessions"); const [file] = (await readdir(sessions)).filter(f => f.endsWith(".json"));
    const saved = async () => JSON.parse(await readFile(join(sessions, file!), "utf8"));
    const id = (await saved()).id;
    await learning(); await expect(page!.getByText(/No learning store/)).toBeVisible();
    await expect(access(control)).rejects.toHaveProperty("code", "ENOENT"); await expect(access(evidence)).rejects.toHaveProperty("code", "ENOENT");
    await button("Enable recording").click(); await button("Cancel").click(); await expect(access(control)).rejects.toHaveProperty("code", "ENOENT");
    await button("Enable recording").click(); await button("Confirm enable").click(); await expect(button("Disable recording")).toBeVisible();
    await button("View usage").click(); await expect(page!.getByText(/No retained observations in this window/)).toBeVisible();
    await button("View suggestions").click(); await button("Dismiss suggestion").click(); await writeFile(skill, second);
    await button("Confirm dismiss").click(); await expect(page!.getByRole("alert")).toContainText("CONFLICT");
    expect((await store()).dismissals).toEqual([]); await button("Refresh status").click(); await button("View suggestions").click();
    await button("Review in editor").click(); await expect(page!.getByRole("textbox", { name: "Skill document" })).toHaveValue(second);
    await button("Cancel editing").click(); await page!.getByRole("tab", { name: "Learning", exact: true }).click();
    await button("View suggestions").click(); await button("Dismiss suggestion").click(); await button("Confirm dismiss").click();
    await expect(page!.getByText(/No current suggestions/)).toBeVisible(); expect((await store()).dismissals[0].suggestion.target.digest).toBe(digest);
    expect((await saved()).skills ?? []).toEqual([]); expect(await readFile(skill, "utf8")).toBe(second); expect(await countProviderCalls()).toBe(0);
    await app!.close(); app = undefined;
    await launch(); await button(`Resume session ${id}`).click(); await expect(page!.locator("#send")).toBeEnabled();
    await learning(); await expect(button("Disable recording")).toBeVisible(); await button("View suggestions").click(); await expect(page!.getByText(/No current suggestions/)).toBeVisible();
    // Seed a dated, valid evidence row in the disposable store, not a claim about a live run.
    const historical = await store(), target = historical.dismissals[0].suggestion.target;
    const commitId = randomUUID(), committedAt = new Date(Date.now() - 181 * 86_400_000).toISOString();
    await writeFile(evidence, JSON.stringify({ ...historical, revision: randomUUID(), lastCommittedAt: committedAt, observations: [{ commitId, committedAt, target }] }));
    await button("View usage").click(); const usage = page!.getByRole("region", { name: "Observed usage" });
    await expect(usage).toContainText(digest); await expect(usage).toContainText(committedAt);
    await button("View suggestions").click(); await button("Preview archive candidate").click();
    await expect(page!.getByRole("dialog")).toContainText(second); await expect(button("Archive this revision")).toHaveCount(0); await button("Close review").click();
    // Same id and bytes: the USER decision must not move the PROJECT skill or change the ledger.
    const installed = join(profileDir, "skills", target.id), userFile = join(installed, "SKILL.md");
    const archived = join(profileDir, "skills", ".archive", target.id);
    await mkdir(installed, { recursive: true }); await writeFile(userFile, second);
    const ledger = await store(); ledger.revision = randomUUID();
    ledger.observations.push({ commitId: randomUUID(), committedAt, target: { ...target, scope: "USER", workspace: null } });
    const retained = JSON.stringify(ledger); await writeFile(evidence, retained);
    await button("View suggestions").click();
    const candidate = page!.getByRole("article").filter({ has: page!.getByRole("heading", { name: "Archive candidate" }) })
      .filter({ has: page!.getByText("USER", { exact: true }) });
    const prepare = async () => {
      await candidate.getByRole("button", { name: "Preview archive candidate" }).click();
      const preview = page!.getByRole("dialog", { name: "Archive candidate preview" });
      await expect(preview.locator("pre")).toHaveText(second); await expect(preview).toContainText(digest);
      await preview.getByRole("button", { name: "Archive this revision" }).click();
    };
    await prepare(); await button("Cancel").click(); expect(await readFile(userFile, "utf8")).toBe(second);
    await expect(access(archived)).rejects.toHaveProperty("code", "ENOENT");
    await prepare(); await button("Confirm archive").click(); await expect(candidate).toHaveCount(0);
    await expect(access(userFile)).rejects.toHaveProperty("code", "ENOENT");
    const versions = await readdir(archived); expect(versions).toHaveLength(1);
    expect(await readFile(join(archived, versions[0]!, "SKILL.md"), "utf8")).toBe(second);
    expect(await readFile(evidence, "utf8")).toBe(retained); expect(await readFile(skill, "utf8")).toBe(second);
    await button("Disable recording").click(); await button("Confirm disable").click(); await expect(button("Enable recording")).toBeVisible();
    expect((await store()).observations).toHaveLength(2); expect(await readFile(skill, "utf8")).toBe(second); expect((await saved()).skills ?? []).toEqual([]);
    expect(await countProviderCalls()).toBe(0);
    await page!.getByRole("tab", { name: "Installed" }).click();
    await page!.getByRole("region", { name: "PROJECT skills" }).getByRole("button", { name: /fixture-note/ }).click();
    await button("Use in this session").click(); await expect(page!.getByText("Skill selected for this session.")).toBeVisible();
    const send = async (turn: number) => {
      await page!.getByRole("navigation", { name: "Desktop navigation" }).getByRole("button", { name: "Home", exact: true }).click();
      await page!.locator("#prompt").fill(`Fixture learning turn ${turn}`); await page!.locator("#send").click();
      await expect.poll(countProviderCalls).toBe(turn); await expect(page!.locator("#send")).toBeEnabled();
      const included = await app!.evaluate((_, body) => {
        const requests = (globalThis as unknown as { fixtureChatRequests: { messages: { content: unknown }[] }[] }).fixtureChatRequests;
        return requests.at(-1)?.messages.some(message => typeof message.content === "string" && message.content.includes(body));
      }, "Only review this note.\nSecond revision.");
      expect(included).toBe(true); await learning();
    };
    await send(1); expect((await store()).observations).toEqual(ledger.observations);
    await button("Enable recording").click(); await button("Confirm enable").click(); await expect(button("Disable recording")).toBeVisible();
    await send(2); await button("View usage").click();
    const projectUsage = usage.getByRole("article").filter({ hasText: "PROJECT" });
    await expect(projectUsage).toContainText(digest); await expect(projectUsage).toContainText("2 inclusions");
    const observations = (await store()).observations;
    expect(observations).toHaveLength(3); expect(observations.at(-1).target).toEqual(target);
    await writeFile(evidence, "{broken"); await button("Refresh status").click(); await expect(page!.getByText(/Learning store: corrupt/)).toBeVisible();
    expect(await readFile(evidence, "utf8")).toBe("{broken"); await expect(button("View usage")).toHaveCount(0);
    const beforeDisable = await readFile(control, "utf8"); expect(JSON.parse(beforeDisable).enabled).toBe(true);
    await expect(button("Disable recording")).toBeVisible(); await button("Disable recording").click(); await button("Cancel").click();
    expect(await readFile(control, "utf8")).toBe(beforeDisable);
    await button("Disable recording").click(); await button("Confirm disable").click();
    await expect.poll(async () => JSON.parse(await readFile(control, "utf8")).enabled).toBe(false);
    expect(await readFile(evidence, "utf8")).toBe("{broken");
    await expect(button("Enable recording")).toHaveCount(0);
    expect(await countProviderCalls()).toBe(2); expect(errors).toEqual([]);
  } finally { await app?.close(); await rm(root, { recursive: true, force: true }); }
});
