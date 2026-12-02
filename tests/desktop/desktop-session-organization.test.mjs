import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { createSessionStore, isSessionOrganization } from "../../dist/session-store.js";
import { createDesktopSessionService } from "../../dist/desktop/session-service.js";
import { createDragonsRuntime } from "../../dist/runtime.js";
import { DesktopBridge } from "../../dist/desktop/bridge.js";

async function fixture(run, storeOptions = {}) {
  const root = await realpath(await mkdtemp(join(tmpdir(), "dragons-session-organization-")));
  const workspace = join(root, "workspace");
  await mkdir(join(workspace, "src"), { recursive: true });
  const sessions = createSessionStore(join(root, "profile-a", "sessions"), storeOptions);
  const runtime = await createDragonsRuntime({ workingDirectory: workspace, sessionStore: sessions, tools: [] });
  const service = createDesktopSessionService({ sessions, runtime, workingDirectory: workspace });
  const unsupported = async () => { throw new Error("Unsupported fixture operation."); };
  const bridge = new DesktopBridge(runtime, () => {}, { sessionManagement: service, sessionList: service.list,
    sessions: unsupported, auth: unsupported, login: unsupported, logout: unsupported, profiles: unsupported,
    createProfile: unsupported, selectProfile: unsupported, close: async () => {} });
  try { await run({ root, workspace, sessions, runtime, service, bridge }); }
  finally { await bridge.close(); service.close(); await runtime.dispose(); await rm(root, { recursive: true, force: true }); }
}

const create = (sessions, workingDirectory) => sessions.create({ workingDirectory, provider: "local", model: "fixture" });
const organize = (bridge, sessionId, content) => bridge.request({ type: "session_organize", sessionId, content: JSON.stringify(content) });

test("organization survives store reload and rename; projects never change execution scope or transcript", async () => fixture(async ({ root, workspace, sessions, service, bridge }) => {
  const session = await create(sessions, workspace);
  const before = await sessions.load(session.id);
  const organization = { pinned: true, color: "blue", icon: "code", project: { name: "Runtime", folder: "src" } };
  assert.equal((await organize(bridge, session.id, organization)).ok, true);
  assert.equal((await bridge.request({ type: "session_metadata", sessionId: session.id, title: "Renamed", tags: '["review"]' })).ok, true);
  const restarted = createSessionStore(join(root, "profile-a", "sessions"));
  const after = await restarted.load(session.id);
  assert.deepEqual(after.desktop, { title: "Renamed", tags: ["review"], organization, titleProvenance: { kind: "manual" } });
  assert.equal(after.workingDirectory, before.workingDirectory);
  assert.deepEqual(after.messages, before.messages);
  assert.equal(after.updatedAt, before.updatedAt, "organization must not reorder recent conversation activity");
  assert.deepEqual((await service.list())[0].organization, organization);
  assert.equal((await organize(bridge, session.id, { pinned: false, project: null })).ok, true);
  assert.deepEqual((await sessions.load(session.id)).desktop.organization, { ...organization, pinned: false, project: null });
  const legacy = await create(sessions, workspace);
  assert.ok(await restarted.load(legacy.id), "legacy sessions without desktop metadata still load");
}));

test("organization validation rejects unbounded, unsafe, secret-like and authority-bearing metadata", async () => fixture(async ({ workspace, sessions, bridge }) => {
  const session = await create(sessions, workspace);
  for (const input of [null, [], { pinned: "yes" }, { color: "url(file:///etc/passwd)" }, { icon: "shell" },
    { execute: true }, { project: { name: "sk-" + "fixture".repeat(3), folder: "" } }, { project: { name: "", folder: "" } }, { project: { name: "x".repeat(65), folder: "" } },
    { project: { name: " x", folder: "" } }, { project: { name: "x\n", folder: "" } },
    { project: { name: "x", folder: "src", workingDirectory: "/" } },
    ...["../other", "/", "src/../other", "src//child", "src/", "C:\\data", "src\\data", ".dragons", "x".repeat(513)].map((folder) => ({ project: { name: "x", folder } }))]) {
    assert.equal(isSessionOrganization(input), false, JSON.stringify(input));
    const reply = await organize(bridge, session.id, input);
    assert.equal(reply.ok, false, JSON.stringify(input));
    assert.equal(reply.error.code, "INVALID_MESSAGE");
  }
  for (const input of [{ pinned: true }, { color: "default" }, { icon: "star" }, { project: null }, { project: { name: "Root", folder: "" } }]) assert.equal(isSessionOrganization(input), true);
  assert.equal((await sessions.load(session.id)).desktop, undefined);
  assert.equal((await bridge.request({ type: "session_organize", sessionId: session.id, content: "{" })).ok, false);
  assert.equal((await bridge.request({ type: "session_remove", sessionId: session.id, force: "true" })).ok, false);
}));

test("project folders reuse Files containment including missing paths, files, sensitive directories and symlinks", async () => fixture(async ({ root, workspace, sessions, service, bridge }) => {
  const session = await create(sessions, workspace);
  await mkdir(join(root, "outside"));
  await writeFile(join(workspace, "not-a-folder"), "fixture");
  await symlink(join(root, "outside"), join(workspace, "escape"), "dir");
  for (const folder of ["escape", "missing", "not-a-folder", ".dragons"]) {
    assert.equal((await organize(bridge, session.id, { project: { name: "Unsafe", folder } })).ok, false);
  }
  assert.equal((await sessions.load(session.id)).desktop, undefined);
  const foreign = await create(sessions, join(root, "outside"));
  await assert.rejects(service.organize(foreign.id, { pinned: true }), /unavailable/);
  await assert.rejects(service.remove(foreign.id), /unavailable/);
  const otherProfile = createSessionStore(join(root, "profile-b", "sessions"));
  const isolated = await create(otherProfile, workspace);
  await assert.rejects(service.organize(isolated.id, { pinned: true }), /unavailable/);
  await assert.rejects(service.remove(isolated.id), /unavailable/);
  assert.ok(await otherProfile.load(isolated.id));
  const listed = await service.list(); assert.deepEqual(listed.map(({ id }) => id), [session.id]);
}));

test("case variants cannot bypass attached-session deletion or other session IPC validation", async () => fixture(async ({ root, sessions, bridge }) => {
  const reply = await bridge.request({ type: "create", provider: "local", model: "fixture" });
  assert.equal(reply.ok, true);
  const attached = reply.value;
  const file = join(root, "profile-a", "sessions", `${attached.id}.json`);
  const before = await readFile(file, "utf8");
  for (const sessionId of [attached.id.toUpperCase(), `A${attached.id.slice(1)}`]) {
    for (const command of [
      { type: "session_remove", sessionId },
      { type: "session_organize", sessionId, content: '{"pinned":true}' },
      { type: "session_metadata", sessionId, title: "Changed", tags: "[]" },
      { type: "session_transcript", sessionId },
      { type: "session_branch", sessionId },
      { type: "resume", sessionId },
    ]) {
      const rejected = await bridge.request(command);
      assert.equal(rejected.ok, false, JSON.stringify(command));
      assert.equal(rejected.error.code, "INVALID_MESSAGE");
      assert.equal(await readFile(file, "utf8"), before);
    }
  }
  const blocked = await bridge.request({ type: "session_remove", sessionId: attached.id });
  assert.equal(blocked.ok, false);
  assert.equal(blocked.error.code, "BUSY");
  assert.ok(await sessions.load(attached.id));
}, { createId: () => "abcdefab-cdef-4abc-8def-abcdefabcdef" }));

test("removal requires an exact ID and never falls back to a matching demo title", async () => fixture(async ({ workspace, sessions, bridge }) => {
  const ordinary = await create(sessions, workspace);
  const selected = await create(sessions, workspace);
  for (const id of [ordinary.id, selected.id]) {
    const renamed = await bridge.request({ type: "session_metadata", sessionId: id, title: "Customer demo notes", tags: "[]" });
    assert.equal(renamed.ok, true);
  }
  const original = await sessions.load(ordinary.id);
  for (const command of [{ type: "session_remove" }, { type: "session_remove", sessionId: "" }]) {
    const reply = await bridge.request(command);
    assert.equal(reply.ok, false);
    assert.equal(reply.error.code, "INVALID_MESSAGE");
  }
  assert.deepEqual((await sessions.list()).map(({ id }) => id).sort(), [ordinary.id, selected.id].sort());
  const command = { type: "session_remove", sessionId: selected.id };
  assert.deepEqual(await bridge.request(command), { ok: true, value: true });
  assert.equal((await bridge.request(command)).ok, false, "a stale confirmation must fail");
  assert.equal(await sessions.load(selected.id), undefined);
  assert.deepEqual(await sessions.list(), [original]);
}));

test("delete is workspace-scoped, execution/mutation locked and refuses the attached session", async () => fixture(async ({ workspace, sessions, service, bridge }) => {
  const reply = await bridge.request({ type: "create", provider: "local", model: "fixture" });
  assert.equal(reply.ok, true);
  const attached = reply.value;
  const retained = await sessions.load(attached.id);
  assert.equal((await bridge.request({ type: "session_remove", sessionId: attached.id })).ok, false);
  assert.deepEqual(await sessions.load(attached.id), retained);
  const removable = await create(sessions, workspace);
  const release = await sessions.acquireExecution(removable.id);
  try {
    await assert.rejects(service.remove(removable.id), /busy/);
    await assert.rejects(service.organize(removable.id, { pinned: true }), /busy/);
  } finally { await release(); }
  assert.ok(await sessions.load(removable.id));
  let unlockMutation;
  let mutationEntered;
  const entered = new Promise((resolve) => { mutationEntered = resolve; });
  const mutate = sessions.mutate(removable.id, async (session) => {
    mutationEntered(); await new Promise((resolve) => { unlockMutation = resolve; }); return session;
  });
  await entered;
  try { await assert.rejects(service.remove(removable.id), /busy/); }
  finally { unlockMutation(); await mutate; }
  assert.equal((await bridge.request({ type: "session_remove", sessionId: removable.id })).ok, true);
  assert.equal(await sessions.load(removable.id), undefined);
  assert.ok(await sessions.load(attached.id));
  service.close();
  await assert.rejects(service.organize(attached.id, { color: "blue" }), /closed/);
  await assert.rejects(service.remove(attached.id), /closed/);
}));
