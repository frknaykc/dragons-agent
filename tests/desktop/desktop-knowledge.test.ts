import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, readdir, realpath, rm, stat, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import { createDesktopKnowledgeService, type KnowledgeDocument, type KnowledgeListing } from "../../dist/desktop/knowledge-service.js";
import { DesktopBridge, type DesktopLocalControls } from "../../dist/desktop/bridge.js";
import { createDesktopRuntime, desktopLocalControls } from "../../dist/desktop/host.js";
import { createMemoryStore, createProjectMemoryScope, type MemoryStore } from "../../dist/memory.js";
import type { DragonsRuntime } from "../../dist/runtime.js";

const skill = (body = "Review the tests before changing code."): string => `---\nname: Review checklist\ndescription: Local review guidance\n---\n${body}\n`;
async function fixture(t: TestContext) {
  const root = await realpath(await mkdtemp(join(process.env.TMPDIR ?? tmpdir(), "dragons-knowledge-")));
  const workspace = join(root, "workspace"); await mkdir(workspace);
  const memories = createMemoryStore(join(root, "memory"), { now: () => new Date("2026-10-28T12:00:00.000Z") });
  const projectScope = await createProjectMemoryScope(workspace);
  const options = { memories, projectScope, workingDirectory: workspace, skillsDirectory: join(root, "skills") };
  const service = createDesktopKnowledgeService(options);
  t.after(async () => { await service.close(); await rm(root, { recursive: true, force: true }); });
  return { root, workspace, memories, options, service };
}
function document(value: unknown): KnowledgeDocument {
  assert.ok(value && typeof value === "object" && "revision" in value); return value as KnowledgeDocument;
}

test("knowledge reads leave absent stores absent and return no fabricated entries", async (t) => {
  const { root, service } = await fixture(t);
  assert.deepEqual(await service.request({ type: "knowledge_list", kind: "memory" }), { items: [], truncated: false });
  assert.deepEqual(await service.request({ type: "knowledge_list", kind: "skill" }), { items: [], truncated: false });
  assert.deepEqual(await readdir(root), ["workspace"]);
});

test("memory CRUD uses host scopes, real provenance/timestamps and stale revisions", async (t) => {
  const { service, memories, options, root } = await fixture(t);
  const user = document(await service.request({ type: "knowledge_create", kind: "memory", scope: "USER", id: "", content: "Prefer focused tests." }));
  const project = document(await service.request({ type: "knowledge_create", kind: "memory", scope: "PROJECT", id: "", content: "Build this workspace with pnpm." }));
  assert.equal(user.source, "MANUAL"); assert.equal(user.createdAt, "2026-10-28T12:00:00.000Z"); assert.equal(user.modifiedAt, undefined);
  const foreign = await memories.add({ body: "Other workspace note.", scope: { kind: "PROJECT", workspaceId: "f".repeat(64) } });
  const before = await readFile(join(root, "memory", "memories.json"), "utf8");
  const listing = await service.request({ type: "knowledge_list", kind: "memory" }) as KnowledgeListing;
  assert.deepEqual(listing.items.map((item) => item.scope), ["USER", "PROJECT"]);
  assert.ok(!JSON.stringify(listing).includes("workspaceId")); assert.ok(!JSON.stringify(listing).includes(root));
  await assert.rejects(service.request({ type: "knowledge_read", kind: "memory", scope: "PROJECT", id: foreign.id }));
  await assert.rejects(service.request({ type: "knowledge_remove", kind: "memory", scope: "PROJECT", id: user.id, revision: user.revision }));
  assert.equal(await readFile(join(root, "memory", "memories.json"), "utf8"), before);
  const edited = document(await service.request({ type: "knowledge_edit", kind: "memory", scope: "USER", id: user.id, revision: user.revision, content: "Prefer isolated tests." }));
  assert.notEqual(edited.revision, user.revision);
  await assert.rejects(service.request({ type: "knowledge_edit", kind: "memory", scope: "USER", id: user.id, revision: user.revision, content: "Stale edit." }));
  await assert.rejects(service.request({ type: "knowledge_remove", kind: "memory", scope: "USER", id: user.id, revision: user.revision }));
  assert.deepEqual(await service.request({ type: "knowledge_remove", kind: "memory", scope: "PROJECT", id: project.id, revision: project.revision }), { removed: true });
  assert.equal((await memories.get(user.id, { kind: "USER" }))?.body, edited.content);
  assert.equal(await memories.get(project.id, options.projectScope), undefined);
});

for (const operation of ["knowledge_edit", "knowledge_remove"] as const) {
  test(`memory ${operation} rejects a writer racing after Desktop inspection`, async (t) => {
    const { root, memories, options, service } = await fixture(t);
    const original = document(await service.request({ type: "knowledge_create", kind: "memory", scope: "USER", id: "", content: "Original." }));
    const writer = createDesktopKnowledgeService({ ...options, memories: createMemoryStore(join(root, "memory")) });
    t.after(() => writer.close());
    const delayed: MemoryStore = { ...memories, async get(...args) {
      const inspected = await memories.get(...args);
      await writer.request({ type: "knowledge_edit", kind: "memory", scope: "USER", id: original.id, revision: original.revision, content: "Newer durable body." });
      return inspected;
    } };
    const stale = createDesktopKnowledgeService({ ...options, memories: delayed });
    t.after(() => stale.close());
    await assert.rejects(stale.request({ kind: "memory", scope: "USER", id: original.id,
      revision: original.revision, ...(operation === "knowledge_edit" ? { type: operation, content: "Stale overwrite." } : { type: operation }) }), /changed/);
    assert.equal((await memories.get(original.id))?.body, "Newer durable body.");
  });
}

test("USER and PROJECT skill CRUD preserves exact Markdown and reports filesystem time/source", async (t) => {
  const { service, options, workspace } = await fixture(t);
  for (const scope of ["USER", "PROJECT"] as const) {
    const created = document(await service.request({ type: "knowledge_create", kind: "skill", scope, id: "review", content: skill() }));
    const path = join(scope === "USER" ? options.skillsDirectory : join(workspace, ".dragons", "skills"), "review", "SKILL.md");
    assert.equal(created.content, skill()); assert.equal(created.modifiedAt, (await stat(path)).mtime.toISOString());
    assert.equal(created.createdAt, undefined); assert.equal(created.scope, scope);
    assert.equal(created.source, scope === "USER" ? "skills/review/SKILL.md" : ".dragons/skills/review/SKILL.md");
    const updated = document(await service.request({ type: "knowledge_edit", kind: "skill", scope, id: "review", content: skill("Use deterministic fixtures."), revision: created.revision }));
    assert.equal(await readFile(path, "utf8"), updated.content);
    await assert.rejects(service.request({ type: "knowledge_remove", kind: "skill", scope, id: "review", revision: created.revision }));
    assert.deepEqual(await service.request({ type: "knowledge_remove", kind: "skill", scope, id: "review", revision: updated.revision }), { removed: true });
    await assert.rejects(stat(path), { code: "ENOENT" });
  }
});

test("bounded content rejects secrets; installed credential-like skill text is redacted and uneditable", async (t) => {
  const { service, options } = await fixture(t);
  await assert.rejects(service.request({ type: "knowledge_create", kind: "memory", scope: "USER", id: "", content: "x".repeat(4001) }));
  await assert.rejects(service.request({ type: "knowledge_create", kind: "skill", scope: "USER", id: "secret", content: skill("password=fixture-private-value") }));
  await mkdir(join(options.skillsDirectory, "secret"), { recursive: true });
  await writeFile(join(options.skillsDirectory, "secret", "SKILL.md"), skill("authorization: Bearer fixture-private-value\n-----BEGIN PRIVATE KEY-----\nfixture-key-material\n-----END PRIVATE KEY-----"));
  const inspected = document(await service.request({ type: "knowledge_read", kind: "skill", scope: "USER", id: "secret" }));
  assert.equal(inspected.redacted, true); assert.ok(!inspected.content.includes("fixture-private-value")); assert.ok(!inspected.content.includes("fixture-key-material"));
  await assert.rejects(service.request({ type: "knowledge_edit", kind: "skill", scope: "USER", id: "secret", revision: inspected.revision, content: skill() }));
});

test("skills refuse traversal, symlink roots and editing/deleting additional files", async (t) => {
  const { service, options, root, workspace } = await fixture(t);
  await assert.rejects(service.request({ type: "knowledge_create", kind: "skill", scope: "USER", id: "../outside", content: skill() }));
  const created = document(await service.request({ type: "knowledge_create", kind: "skill", scope: "USER", id: "review", content: skill() }));
  await writeFile(join(options.skillsDirectory, "review", "reference.md"), "Keep this file.");
  await assert.rejects(service.request({ type: "knowledge_edit", kind: "skill", scope: "USER", id: "review", content: skill("Replacement."), revision: created.revision }));
  await assert.rejects(service.request({ type: "knowledge_remove", kind: "skill", scope: "USER", id: "review", revision: created.revision }));
  const outside = join(root, "outside"); await mkdir(outside); await symlink(outside, join(workspace, ".dragons"), "dir");
  await assert.rejects(service.request({ type: "knowledge_create", kind: "skill", scope: "PROJECT", id: "escape", content: skill() }));
  assert.deepEqual(await readdir(outside), []);
});

test("service serializes admission and close aborts a pending edit before mutation", async (t) => {
  const { options, memories, service: initialService } = await fixture(t);
  const memory = await memories.add({ body: "Original.", scope: { kind: "USER" } });
  const inspected = document(await initialService.request({ type: "knowledge_read", kind: "memory", scope: "USER", id: memory.id }));
  let release!: () => void; const gate = new Promise<void>((resolve) => { release = resolve; });
  let writes = 0;
  const delayed: MemoryStore = { ...memories, async get(...args) { await gate; return memories.get(...args); }, async update(...args) { writes++; return memories.update(...args); } };
  const service = createDesktopKnowledgeService({ ...options, memories: delayed });
  const read = service.request({ type: "knowledge_edit", kind: "memory", scope: "USER", id: memory.id, content: "Must not commit.", revision: inspected.revision });
  const rejected = assert.rejects(read, /closed/);
  await assert.rejects(service.request({ type: "knowledge_list", kind: "memory" }), /busy/);
  const closed = service.close(); release(); await rejected; await closed;
  await assert.rejects(service.request({ type: "knowledge_list", kind: "memory" }), /closed/); assert.equal(writes, 0);
});

test("bridge validates flat DTOs and reserves admission against sends/session swaps", async (t) => {
  const { service } = await fixture(t);
  let release!: () => void; const gate = new Promise<void>((resolve) => { release = resolve; });
  let calls = 0;
  const local = { async knowledge(command) { calls++; await gate; return service.request(command); }, close: () => service.close() } as DesktopLocalControls;
  const runtime = { async dispose() {} } as DragonsRuntime;
  const bridge = new DesktopBridge(runtime, () => {}, local);
  for (const input of [
    { type: "knowledge_read", kind: "memory", scope: "PROJECT", id: "ok", path: "/private" },
    { type: "knowledge_create", kind: "skill", scope: "USER", id: "../escape", content: skill() },
    { type: "knowledge_edit", kind: "memory", scope: "USER", id: "ok", content: "Edit.", revision: "stale" },
    { type: "knowledge_list", kind: { nested: "memory" } },
    { type: "knowledge_list", kind: "memory", workspaceId: "f".repeat(64) },
  ]) { const reply = await bridge.request(input); assert.equal(reply.ok, false); if (!reply.ok) assert.equal(reply.error.code, "INVALID_MESSAGE"); }
  assert.equal(calls, 0);
  const pending = bridge.request({ type: "knowledge_list", kind: "memory" });
  for (const input of [{ type: "create" }, { type: "send", content: "Don't send." }, { type: "knowledge_list", kind: "skill" }]) {
    const reply = await bridge.request(input); assert.equal(reply.ok, false); if (!reply.ok) assert.equal(reply.error.code, "BUSY");
  }
  release(); assert.equal((await pending).ok, true); assert.equal(calls, 1);
  const createdReply = await bridge.request({ type: "knowledge_create", kind: "memory", scope: "USER", id: "", content: "Bridge record." });
  assert.ok(createdReply.ok); const created = document(createdReply.value);
  const editCommand = { type: "knowledge_edit", kind: "memory", scope: "USER", id: created.id, content: "Edited through bridge.", revision: created.revision };
  assert.equal(Object.keys(editCommand).length, 6);
  const editedReply = await bridge.request(editCommand); assert.ok(editedReply.ok);
  const edited = document(editedReply.value);
  const removedReply = await bridge.request({ type: "knowledge_remove", kind: "memory", scope: "USER", id: edited.id, revision: edited.revision });
  assert.ok(removedReply.ok); assert.deepEqual(removedReply.value, { removed: true });
  await bridge.close(); const reply = await bridge.request({ type: "knowledge_list", kind: "memory" });
  assert.equal(reply.ok, false); if (!reply.ok) assert.equal(reply.error.code, "CLOSED");
});


test("memory listing includes bounded full-body search text without leaking foreign scopes", async (t) => {
  const { service, memories } = await fixture(t);
  const body = "Opening paragraph. " + "Context. ".repeat(40) + "Searchable ending.";
  const created = document(await service.request({ type: "knowledge_create", kind: "memory", scope: "USER", id: "", content: body }));
  const listed = await service.request({ type: "knowledge_list", kind: "memory" }) as KnowledgeListing;
  assert.equal(listed.items[0]?.id, created.id);
  assert.equal(listed.items[0]?.searchText, body);
  assert.ok(!listed.items[0]?.preview.includes("Searchable ending."));
  assert.ok((listed.items[0]?.searchText?.length ?? 0) <= 4000);
  await memories.add({ body: "Foreign unique text", scope: { kind: "PROJECT", workspaceId: "e".repeat(64) } });
  assert.ok(!JSON.stringify(await service.request({ type: "knowledge_list", kind: "memory" })).includes("Foreign unique text"));
});

test("skill create/edit validates required metadata without committing malformed drafts", async (t) => {
  const { service, options } = await fixture(t);
  const invalid = ["Just markdown", "---\nname: Name only\n---\nBody", "---\ndescription: Description only\n---\nBody", "---\nname: \ndescription: Valid description\n---\nBody"];
  for (const content of invalid) {
    await assert.rejects(service.request({ type: "knowledge_create", kind: "skill", scope: "USER", id: "review", content }));
  }
  const created = document(await service.request({ type: "knowledge_create", kind: "skill", scope: "USER", id: "review", content: skill() }));
  const path = join(options.skillsDirectory, "review", "SKILL.md");
  for (const content of invalid) {
    await assert.rejects(service.request({ type: "knowledge_edit", kind: "skill", scope: "USER", id: "review", revision: created.revision, content }));
    assert.equal(await readFile(path, "utf8"), skill());
  }
});

test("trusted host wires profile-local knowledge and closes its service", async (t) => {
  const { root, workspace } = await fixture(t);
  const runtime = await createDesktopRuntime(workspace, { configPath: join(root, "isolated-config", "config.json"), profileName: "knowledge-fixture" });
  t.after(() => runtime.dispose());
  const controls = desktopLocalControls(runtime); assert.ok(controls?.knowledge);
  const created = document(await controls.knowledge({ type: "knowledge_create", kind: "memory", scope: "PROJECT", id: "", content: "Isolated host record." }));
  assert.equal(created.scope, "PROJECT");
  await controls.close(); await assert.rejects(controls.knowledge({ type: "knowledge_list", kind: "memory" }));
});
