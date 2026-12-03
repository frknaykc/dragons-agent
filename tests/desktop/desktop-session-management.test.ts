import assert from "node:assert/strict";
import fs, { appendFile, mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { syncBuiltinESMExports } from "node:module";
import { readSkill } from "../../dist/skills.js";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { createDesktopSessionService } from "../../dist/desktop/session-service.js";
import { createDragonsRuntime } from "../../dist/runtime.js";
import { createProviderRegistry } from "../../dist/provider/registry.js";
import { createSessionStore } from "../../dist/session-store.js";

test("session views bound/redact output, persist tags, branch complete continuation without changing source", async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), "dragons-session-view-")));
  const providers = createProviderRegistry([{ id: "fixture", label: "Fixture", defaultModel: "fixture-1", credentialRequirement: "none",
    capabilities: { streaming: false, toolCalls: true, toolResultContinuation: true, usageMetadata: false },
    createModel: () => ({ async respond() { return { responseId: "test-response", text: "done", toolCalls: [] }; } }),
  }]);
  const sessions = createSessionStore(join(root, "sessions"), { providerIds: providers.ids() });
  const runtime = await createDragonsRuntime({ workingDirectory: root, providerRegistry: providers, sessionStore: sessions, tools: [] });
  const service = createDesktopSessionService({ runtime, sessions, workingDirectory: root });
  try {
    const current = await runtime.createSession({ provider: "fixture" });
    await sessions.mutate!(current.id, (session) => ({ ...session, messages: [{ role: "user", content: "Review code\n```ts\nconst x = 1;\n```", createdAt: session.createdAt }], continuation: { responseId: "test-parent", providerState: { messages: ["prior turn"] } } }));
    await service.metadata(current.id, "Code review", ["review", "review"]);
    const list = await service.list(); assert.equal(list[0]?.title, "Code review"); assert.deepEqual(list[0]?.tags, ["review"]);
    assert.deepEqual((await sessions.load(current.id))?.desktop?.titleProvenance, { kind: "manual" });
    const transcript = await service.transcript(current.id);
    assert.match(transcript.messages[0]!.content, /\n```ts\n/);
    assert.equal("continuation" in transcript, false);
    await sessions.mutate!(current.id, (session) => ({ ...session, plan: { version: 1, tasks: [{ id: "00000000-0000-0000-0000-000000000001", title: "Review", description: "Review the current change.", status: "IN_PROGRESS", claimToken: "00000000-0000-0000-0000-000000000002" }] } }));
    const before = await sessions.load(current.id);
    const branch = await service.branch(current.id);
    assert.notEqual(branch.id, current.id);
    assert.deepEqual((await sessions.load(branch.id))?.continuation, before?.continuation);
    assert.equal((await sessions.load(branch.id))?.plan?.tasks[0]?.claimToken, undefined);
    assert.equal((await sessions.load(branch.id))?.plan?.tasks[0]?.status, "TODO");
    assert.deepEqual(await sessions.load(current.id), before);
    const release = await sessions.acquireExecution!(current.id);
    try { await assert.rejects(service.branch(current.id), /busy/); } finally { await release(); }
    const foreign = await sessions.create({ workingDirectory: join(root, "foreign"), provider: "fixture", model: "fixture-1" });
    await assert.rejects(service.transcript(foreign.id), /unavailable/);
    await assert.rejects(service.branch(foreign.id), /unavailable/);
    await assert.rejects(service.metadata(current.id, "x", ["../invalid"]));
    assert.equal((await service.list()).length, 2);
    service.close(); await assert.rejects(service.list(), /closed/);
  } finally { service.close(); await runtime.dispose(); await rm(root, { recursive: true, force: true }); }
});

test("USER session skill activation enforces file bytes and body limits without changing the session", async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), "dragons-session-skills-")));
  const sessions = createSessionStore(join(root, "sessions"));
  const runtime = await createDragonsRuntime({ workingDirectory: root, sessionStore: sessions, tools: [] });
  const skillsDirectory = join(root, "skills");
  const service = createDesktopSessionService({ runtime, sessions, workingDirectory: root, skillsDirectory });
  const header = "---\nname: Review\ndescription: Review changes\n---\n";
  try {
    const session = await sessions.create({ workingDirectory: root, provider: "local", model: "fixture" });
    await mkdir(join(skillsDirectory, "review"), { recursive: true });
    const path = join(skillsDirectory, "review", "SKILL.md");
    const before = await sessions.load(session.id);
    const remaining = 16_384 - Buffer.byteLength(header);
    const byteBoundaryBody = "界".repeat(Math.floor(remaining / 3)) + "x".repeat(remaining % 3);
    for (const body of ["界".repeat(6_000), "x".repeat(12_001), byteBoundaryBody + "x"]) {
      await writeFile(path, header + body);
      await assert.rejects(service.skill(session.id, "review", "USER", "activate"), /maximum file size|invalid metadata or body/);
      assert.deepEqual(await sessions.load(session.id), before);
    }
    await writeFile(path, header + byteBoundaryBody);
    await service.skill(session.id, "review", "USER", "activate");
    assert.equal((await sessions.load(session.id))?.skills?.length, 1);
    await service.skill(session.id, "review", "USER", "deactivate");
    await writeFile(path, header + "x".repeat(12_000));
    await service.skill(session.id, "review", "USER", "activate");
    assert.equal((await sessions.load(session.id))?.skills?.length, 1);
    await service.skill(session.id, "review", "USER", "deactivate");
    assert.deepEqual((await sessions.load(session.id))?.skills, []);
  } finally { service.close(); await runtime.dispose(); await rm(root, { recursive: true, force: true }); }
});

test("bounded skill reads stop at the byte cap even when the file grows after stat and reads are short", async (t) => {
  const root = await realpath(await mkdtemp(join(tmpdir(), "dragons-growing-skill-")));
  const path = join(root, "review", "SKILL.md");
  const openFile = fs.open;
  let bytesRead = 0;
  let reads = 0;
  let closed = false;
  try {
    await mkdir(join(root, "review"));
    await writeFile(path, "---\nname: Review\ndescription: Review changes\n---\nSmall body.");
    t.mock.method(fs, "open", async (...args: Parameters<typeof fs.open>) => {
      const file = await openFile(...args);
      if (args[0] !== path) return file;
      const read = file.read.bind(file);
      const close = file.close.bind(file);
      t.mock.method(file, "read", async (buffer: Buffer, offset: number, length: number, position: number) => {
        assert.ok(buffer.byteLength <= 16_385, "allocation must remain bounded after growth");
        assert.ok(length <= 16_385 - bytesRead, "read budget must shrink, not reset per chunk");
        if (reads++ === 0) await appendFile(path, "x".repeat(100_000));
        const result = await read(buffer, offset, Math.min(length, 1_000), position);
        bytesRead += result.bytesRead;
        return result;
      });
      t.mock.method(file, "close", async () => { await close(); closed = true; });
      return file;
    });
    syncBuiltinESMExports();
    await assert.rejects(readSkill(root, "review", { maximumFileBytes: 16_384, maximumBodyCharacters: 12_000 }), /maximum file size/);
    assert.ok(reads > 1, "short reads must not be mistaken for EOF");
    assert.equal(bytesRead, 16_385);
    assert.equal(closed, true, "rejected reads must close their file handle");
  } finally {
    t.mock.restoreAll(); syncBuiltinESMExports();
    await rm(root, { recursive: true, force: true });
  }
});

test("explicit no-tools mode is per run and excludes generated/nested/inline tools", async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), "dragons-no-tools-")));
  const tools: string[][] = [];
  const providers = createProviderRegistry([{ id: "fixture", label: "Fixture", defaultModel: "fixture-1", credentialRequirement: "none",
    capabilities: { streaming: false, toolCalls: true, toolResultContinuation: true, usageMetadata: false },
    createModel: () => ({ async respond(request) { tools.push(request.tools.map((tool) => tool.name)); return { responseId: "test-response", text: "done", toolCalls: [] }; } }),
  }]);
  const runtime = await createDragonsRuntime({ workingDirectory: root, providerRegistry: providers, sessionStore: createSessionStore(join(root, "sessions"), { providerIds: providers.ids() }), tools: [] });
  try {
    const current = await runtime.createSession({ provider: "fixture" });
    const input = { sessionId: current.id, content: "Explain this task @file:missing.txt", noTools: true };
    const pending = runtime.sendUserInput(input); input.noTools = false;
    await (await pending).result;
    assert.deepEqual(tools[0], []);
    await (await runtime.sendUserInput({ sessionId: current.id, content: "Continue", readOnly: true })).result;
    assert.ok(tools[1]!.length > 0);
  } finally { await runtime.dispose(); await rm(root, { recursive: true, force: true }); }
});

test("legacy topic fallbacks never write on list, refresh or transcript reads", async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), "dragons-title-views-")));
  const directory = join(root, "sessions");
  const sessions = createSessionStore(directory);
  const runtime = await createDragonsRuntime({ workingDirectory: root, sessionStore: sessions, tools: [], memoryDirectory: join(root, "memory"), skillsDirectory: join(root, "skills") });
  const service = createDesktopSessionService({ runtime, sessions, workingDirectory: root });
  try {
    const expected = new Map<string, string>();
    for (const [input, title] of [
      ["Please explain TypeScript generic types?", "TypeScript generic types"],
      ["Merhaba, lütfen React bileşen testleri hakkında bilgi ver.", "React bileşen testleri"],
      ["Hello", ""], ["```ts\nconst x = 1;\n```", ""],
      ["React rendering " + "word ".repeat(30) + "password: fixture-only-value", ""],
    ]) {
      const current = await sessions.create({ workingDirectory: root, provider: "local", model: "fixture" });
      await sessions.mutate!(current.id, session => ({ ...session, messages: [
        { role: "user", content: input!, createdAt: session.createdAt },
        { role: "assistant", content: "A committed answer.", createdAt: session.createdAt },
      ] }));
      expected.set(current.id, title || `Session ${current.id.slice(0, 8)}`);
    }
    const snapshot = async () => Promise.all([...expected.keys()].map(async id => {
      const path = join(directory, `${id}.json`); const stat = await fs.stat(path);
      return { id, bytes: await fs.readFile(path, "utf8"), mtime: stat.mtimeMs, inode: stat.ino };
    }));
    const before = await snapshot(); const entries = await fs.readdir(directory);
    for (let repeat = 0; repeat < 2; repeat++) {
      const listed = await service.list();
      assert.equal(listed.length, expected.size);
      for (const item of listed) { assert.equal(item.title, expected.get(item.id)); await service.transcript(item.id); }
    }
    assert.deepEqual(await snapshot(), before);
    assert.deepEqual(await fs.readdir(directory), entries);
    for (const id of expected.keys()) assert.equal((await sessions.load(id))?.desktop, undefined);
  } finally { service.close(); await runtime.dispose(); await rm(root, { recursive: true, force: true }); }
});

test("rename requires nonblank safe manual text and commits provenance with organization and tags", async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), "dragons-title-rename-")));
  const directory = join(root, "sessions"); const sessions = createSessionStore(directory);
  const runtime = await createDragonsRuntime({ workingDirectory: root, sessionStore: sessions, tools: [], memoryDirectory: join(root, "memory"), skillsDirectory: join(root, "skills") });
  const service = createDesktopSessionService({ runtime, sessions, workingDirectory: root });
  try {
    const current = await sessions.create({ workingDirectory: root, provider: "local", model: "fixture" });
    await service.organize(current.id, { pinned: true, color: "blue" });
    const before = await fs.readFile(join(directory, `${current.id}.json`), "utf8");
    for (const title of ["", " ", " Name", "Name ", "Name\n", "React\u202e", "password: fixture-only-value", "Name ".repeat(21)]) {
      await assert.rejects(service.metadata(current.id, title, ["changed"]), /Invalid session metadata/);
      assert.equal(await fs.readFile(join(directory, `${current.id}.json`), "utf8"), before);
    }
    const title = "Name ".repeat(19) + "Names";
    assert.equal(title.length, 100);
    await service.metadata(current.id, title, ["saved", "saved"]);
    const restarted = createSessionStore(directory);
    assert.deepEqual((await restarted.load(current.id))?.desktop, { title, tags: ["saved"], organization: { pinned: true, color: "blue" }, titleProvenance: { kind: "manual" } });
    assert.equal((await service.list())[0]?.title, title);
  } finally { service.close(); await runtime.dispose(); await rm(root, { recursive: true, force: true }); }
});

test("full-session branches use safe title fallback instead of raw first-prompt truncation", async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), "dragons-title-branch-")));
  const sessions = createSessionStore(join(root, "sessions"));
  const runtime = await createDragonsRuntime({ workingDirectory: root, sessionStore: sessions, tools: [], memoryDirectory: join(root, "memory"), skillsDirectory: join(root, "skills") });
  const service = createDesktopSessionService({ runtime, sessions, workingDirectory: root });
  try {
    const source = await sessions.create({ workingDirectory: root, provider: "local", model: "fixture" });
    await sessions.mutate!(source.id, current => ({ ...current, messages: [
      { role: "user", content: "Review " + "word ".repeat(30) + "password: fixture-only-value", createdAt: current.createdAt },
      { role: "assistant", content: "Done.", createdAt: current.createdAt },
    ] }));
    const before = await fs.readFile(join(root, "sessions", `${source.id}.json`), "utf8");
    const branch = await service.branch(source.id);
    assert.deepEqual((await sessions.load(branch.id))?.desktop, { title: `Branch · Session ${source.id.slice(0, 8)}`, tags: [], titleProvenance: { kind: "manual" } });
    assert.equal(await fs.readFile(join(root, "sessions", `${source.id}.json`), "utf8"), before);
    await service.metadata(source.id, "Name ".repeat(18) + "🐉", []);
    const unicodeBranch = await service.branch(source.id);
    const title = (await sessions.load(unicodeBranch.id))?.desktop?.title;
    assert.equal(title, `Branch · ${"Name ".repeat(18).trimEnd()}`);
    assert.ok(title!.length <= 100 && !/[\p{C}]/u.test(title!));
  } finally { service.close(); await runtime.dispose(); await rm(root, { recursive: true, force: true }); }
});
