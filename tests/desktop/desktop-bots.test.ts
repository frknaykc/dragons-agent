import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { createDesktopBotService, validDesktopBotInput } from "../../dist/desktop/bot-service.js";
import { createDragonsRuntime } from "../../dist/runtime.js";
import { createProviderRegistry } from "../../dist/provider/registry.js";
import { createSessionStore } from "../../dist/session-store.js";

const definition = { name: "Code reviewer", description: "Review the current project", category: "Coding" as const,
  provider: "fixture", model: "fixture-1", instructions: "Inspect before editing.", skills: [] };
async function fixture() {
  const root = await realpath(await mkdtemp(join(tmpdir(), "dragons-bots-")));
  const providers = createProviderRegistry([{ id: "fixture", label: "Fixture", defaultModel: "fixture-1", credentialRequirement: "none",
    capabilities: { streaming: false, toolCalls: true, toolResultContinuation: true, usageMetadata: false },
    createModel: () => ({ async respond() { throw new Error("Starting a bot must not invoke a model."); } }),
  }]);
  const sessions = createSessionStore(join(root, "sessions"), { providerIds: providers.ids() });
  const runtime = await createDragonsRuntime({ workingDirectory: root, sessionStore: sessions, providerRegistry: providers, tools: [] });
  const options = { directory: join(root, "bots"), workingDirectory: root, skillsDirectory: join(root, "skills"), sessions, runtime };
  const service = createDesktopBotService(options);
  return { root, runtime, sessions, service, options, async close() { await service.close(); await runtime.dispose(); await rm(root, { recursive: true, force: true }); } };
}

test("bot definitions persist without invoking a provider and bind only existing skills", async () => {
  const f = await fixture();
  try {
    assert.deepEqual(await f.service.list(), []);
    const bot = await f.service.save(definition);
    assert.equal((await createDesktopBotService(f.options).list())[0]?.id, bot.id);
    const started = await f.service.start(bot.id);
    assert.equal(started.session.model, definition.model);
    assert.equal(started.session.messageCount, 0, "instructions must be an explicit visible draft, not a fabricated transcript");
    assert.equal((await f.sessions.load(started.session.id))?.workingDirectory, f.root);
    const updated = await f.service.save({ ...definition, name: "Updated" }, bot.id);
    assert.equal(updated.createdAt, bot.createdAt);
    await assert.rejects(f.service.save({ ...definition, provider: "missing" }), /unavailable/);
    const broken = await f.service.save({ ...definition, skills: [{ id: "missing", scope: "USER" }] });
    await assert.rejects(f.service.start(broken.id));
    assert.equal((await f.sessions.list()).length, 1);
    assert.equal(await f.service.remove(bot.id), true);
    assert.equal(await f.service.remove(bot.id), false);
  } finally { await f.close(); }
});


test("bot secret rejection leaves persisted definitions unchanged and fails closed on unsafe stored data", async () => {
  const f = await fixture();
  try {
    const bot = await f.service.save(definition);
    const path = join(f.options.directory, "bots.json");
    const before = await readFile(path, "utf8");
    for (const secret of ["ghp_" + "x".repeat(36), "github_pat_" + "x".repeat(70),
      "-----BEGIN PRIVATE KEY-----\nsynthetic-material\n-----END PRIVATE KEY-----"]) {
      await assert.rejects(f.service.save({ ...definition, instructions: secret }), /Invalid bot/);
      await assert.rejects(f.service.save({ ...definition, instructions: secret }, bot.id), /Invalid bot/);
      assert.equal(await readFile(path, "utf8"), before);
      await writeFile(path, before.replace(definition.instructions, secret.replaceAll("\n", "\\n")));
      await assert.rejects(f.service.list(), /Invalid|corrupt/i);
      await writeFile(path, before);
    }
  } finally { await f.close(); }
});

test("bot start binds actual scoped skills by digest without sending instructions", async () => {
  const f = await fixture();
  try {
    for (const root of [f.options.skillsDirectory, join(f.root, ".dragons", "skills")]) {
      await mkdir(join(root, "review"), { recursive: true });
      await writeFile(join(root, "review", "SKILL.md"), "---\nname: Review\ndescription: Review affected changes\n---\nRun focused tests.\n");
    }
    const bot = await f.service.save({ ...definition, skills: [{ id: "review", scope: "USER" }, { id: "review", scope: "PROJECT" }] });
    const started = await f.service.start(bot.id);
    const saved = await f.sessions.load(started.session.id);
    assert.deepEqual(saved?.messages, []);
    assert.equal(saved?.continuation, undefined);
    assert.deepEqual(saved?.skills?.map(({ id, scope, order }) => ({ id, scope, order })), [
      { id: "review", scope: "USER", order: 1 }, { id: "review", scope: "PROJECT", order: 2 },
    ]);
    assert.ok(saved?.skills?.every(({ digest }) => /^[a-f0-9]{64}$/.test(digest)));
    assert.ok(!JSON.stringify(saved).includes(definition.instructions));
  } finally { await f.close(); }
});

test("bot start rejects oversized USER skills before creating a session", async () => {
  const f = await fixture();
  const header = "---\nname: Review\ndescription: Review changes\n---\n";
  try {
    await mkdir(join(f.options.skillsDirectory, "review"), { recursive: true });
    const path = join(f.options.skillsDirectory, "review", "SKILL.md");
    const bot = await f.service.save({ ...definition, skills: [{ id: "review", scope: "USER" }] });
    const remaining = 16_384 - Buffer.byteLength(header);
    const byteBoundaryBody = "界".repeat(Math.floor(remaining / 3)) + "x".repeat(remaining % 3);
    for (const body of ["界".repeat(6_000), "x".repeat(12_001), byteBoundaryBody + "x"]) {
      await writeFile(path, header + body);
      await assert.rejects(f.service.start(bot.id), /maximum file size|invalid metadata or body/);
      assert.deepEqual(await f.sessions.list(), []);
    }
    await writeFile(path, header + byteBoundaryBody);
    const boundary = await f.service.start(bot.id);
    assert.equal((await f.sessions.load(boundary.session.id))?.skills?.length, 1);
    await writeFile(path, header + "x".repeat(12_000));
    const started = await f.service.start(bot.id);
    assert.equal((await f.sessions.load(started.session.id))?.skills?.length, 1);
  } finally { await f.close(); }
});

test("closing during bot resume rejects the late result and removes its incomplete session", async () => {
  const f = await fixture();
  let release!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  let entered!: () => void;
  const resuming = new Promise<void>((resolve) => { entered = resolve; });
  const service = createDesktopBotService({ ...f.options, runtime: { ...f.runtime, async resumeSession(id) {
    const session = await f.runtime.resumeSession(id); entered(); await gate; return session;
  } } });
  try {
    const bot = await f.service.save(definition);
    const starting = service.start(bot.id);
    const rejected = assert.rejects(starting, /closed/);
    await resuming;
    const closing = service.close(); release();
    await rejected; await closing;
    assert.deepEqual(await f.sessions.list(), []);
  } finally { release(); await service.close(); await f.close(); }
});

test("bot validation rejects credentials, traversal, unknown fields and unbounded input", () => {
  assert.equal(validDesktopBotInput(definition), true);
  assert.equal(validDesktopBotInput({ ...definition, extra: true }), false);
  assert.equal(validDesktopBotInput({ ...definition, instructions: `api_key=${"x".repeat(40)}` }), false);
  assert.equal(validDesktopBotInput({ ...definition, name: "x".repeat(81) }), false);
  assert.equal(validDesktopBotInput({ ...definition, skills: [{ id: "../escape", scope: "USER" }] }), false);
});

test("bot store rejects symlinks and corrupt/oversized storage; close rejects new mutations", async () => {
  const f = await fixture();
  try {
    await f.service.save(definition);
    const path = join(f.options.directory, "bots.json");
    await writeFile(path, "["); await assert.rejects(f.service.list());
    await writeFile(path, " ".repeat(512_001)); await assert.rejects(f.service.list(), /Unsafe/);
    await rm(path); await writeFile(join(f.root, "outside.json"), "[]");
    await symlink(join(f.root, "outside.json"), path); await assert.rejects(f.service.list(), /Unsafe/);
    await f.service.close();
    assert.throws(() => f.service.save(definition), /closed/);
  } finally { await f.close(); }
});
