import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdir, mkdtemp, readFile, readdir, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { DesktopBridge } from "../../dist/desktop/bridge.js";
import { createDesktopRuntime, desktopLocalControls } from "../../dist/desktop/host.js";
import { createDragonsProfileStore } from "../../dist/profiles.js";

const command = (sessionId, request) => ({ type: "skills_learning", sessionId, content: JSON.stringify(request) });
const value = reply => { assert.equal(reply.ok, true, JSON.stringify(reply)); return reply.value; };
const domain = reply => { const result = value(reply); assert.equal(result.ok, true, JSON.stringify(result)); return result; };
const error = (reply, code) => { assert.equal(reply.ok, false); assert.equal(reply.error.code, code); };
async function fixture(t) {
  const root = await realpath(await mkdtemp(join(tmpdir(), "dragons-learning-host-")));
  const configPath = join(root, "profiles", "config.json");
  const profileName = "learning-fixture";
  const paths = createDragonsProfileStore({ configPath }).paths(profileName);
  const bridges = [];
  t.after(async () => { try { await Promise.all(bridges.map(b => b.close())); } finally { await rm(root, { recursive: true, force: true }); } });
  async function host(name = "workspace", profile = profileName) {
    const workspace = join(root, name); await mkdir(workspace, { recursive: true });
    const runtime = await createDesktopRuntime(workspace, { configPath, profileName: profile });
    const controls = desktopLocalControls(runtime);
    const events = [];
    const bridge = new DesktopBridge(runtime, event => events.push(event), controls); bridges.push(bridge);
    const create = async () => value(await bridge.request({ type: "create", provider: "local", model: "local-fixture" })).id;
    const learn = (id, req) => bridge.request(command(id, req));
    return { workspace, controls, bridge, create, learn, events };
  }
  return { paths, host, ...await host() };
}
const doc = "---\nname: Fixture\ndescription: Included fixture.\n---\nA private fixture instruction.\n";
async function skill(dir) { await mkdir(dir, { recursive: true }); await writeFile(join(dir, "SKILL.md"), doc); }

async function sendAndReadUsage(t, host, sessionId, options = {}) {
  const { runId } = value(await host.bridge.request({ type: "send", sessionId, content: "Fixture request", ...options }));
  await t.waitFor(() => assert.ok(host.events.some(event => event.type === "run_completed" && event.runId === runId)), { timeout: 10000 });
  // The terminal event can precede release of the foreground reservation.
  const usage = await t.waitFor(async () => {
    const reply = await host.learn(sessionId, { action: "usage" }); assert.notEqual(reply.error?.code, "BUSY"); return reply;
  });
  return domain(usage).entries;
}

test("real host learning: exact admission, fresh attachment pins, busy and late read/precommit revocation", async t => {
  const f = await fixture(t);
  error(await f.learn(randomUUID(), { action: "status" }), "NO_SESSION");
  const a = await f.create();
  const expected = domain(await f.learn(a, { action: "status" })).status.pin;
  for (const req of [{ ...command(a, { action: "status" }), path: f.workspace }, command(a, { action: "status", commitId: randomUUID() }),
    command(a, { action: "enable", expected, confirmed: false }), { ...command(a, {}), content: " ".repeat(4096) + "{}" }]) {
    error(await f.bridge.request(req), "INVALID_MESSAGE");
  }
  const b = await f.create();
  error(await f.learn(a, { action: "status" }), "STALE_SESSION");
  const enable = { action: "enable", confirmed: true, expected };
  assert.equal(value(await f.learn(b, enable)).code, "CONFLICT");
  value(await f.bridge.request({ type: "resume", sessionId: a }));
  assert.equal(value(await f.learn(a, enable)).code, "CONFLICT");
  const owner = f.controls.skillLearning;
  for (const action of ["status", "enable"]) {
    const pin = domain(await f.learn(a, { action: "status" })).status.pin;
    const entered = Promise.withResolvers(); const proceed = Promise.withResolvers();
    const request = owner.request;
    const mock = t.mock.method(owner, "request", async (input, signal, guard) => {
      if (action === "status") { const result = await request(input, signal, guard); entered.resolve(); await proceed.promise; return result; }
      return request(input, signal, async () => { entered.resolve(); await proceed.promise; await guard(); });
    });
    try {
      const pending = f.learn(a, action === "enable" ? { ...enable, expected: pin } : { action });
      await entered.promise;
      error(await f.learn(a, { action: "usage" }), "BUSY");
      f.bridge.invalidateSnapshotConsent(); proceed.resolve();
      error(await pending, "STALE_SESSION");
    } finally { proceed.resolve(); mock.mock.restore(); }
  }
  assert.equal(domain(await f.learn(a, { action: "status" })).status.state, "absent");
});

test("archive requires a fresh USER candidate, matching document preview and confirmed decision", async t => {
  const f = await fixture(t); const id = await f.create();
  const root = f.paths.skillsDirectory; const file = join(root, "sample", "SKILL.md");
  await skill(dirname(file)); await skill(join(f.workspace, ".dragons", "skills", "sample"));
  const read = scope => f.bridge.request({ type: "knowledge_read", kind: "skill", scope, id: "sample" });
  const list = () => f.learn(id, { action: "suggestions" }).then(domain);
  domain(await f.learn(id, { action: "enable", expected: domain(await f.learn(id, { action: "status" })).status.pin, confirmed: true }));
  const targets = (await list()).entries.map(s => s.target);
  const path = join(dirname(f.paths.configPath), "skill-learning.json");
  const committedAt = new Date(Date.now() - 181 * 86400000).toISOString();
  const ledger = JSON.stringify({ ...JSON.parse(await readFile(path, "utf8")), revision: randomUUID(), lastCommittedAt: committedAt,
    observations: targets.map(target => ({ target, committedAt, commitId: randomUUID() })) });
  await writeFile(path, ledger);
  const archive = (view, scope = "USER") => ({ action: "archive", expected: view.status.pin, confirmed: true,
    suggestion: view.entries.find(s => s.kind === "archive" && s.target.scope === scope) });
  let view = await list();
  assert.ok(archive(view).suggestion);
  assert.equal(value(await f.learn(id, archive(view))).code, "CONFIRMATION_REQUIRED");
  value(await read("PROJECT")); error(await f.learn(id, archive(view, "PROJECT")), "INVALID_MESSAGE");
  value(await read("USER")); error(await f.learn(id, { ...archive(view), confirmed: false }), "INVALID_MESSAGE");
  assert.equal(await readFile(file, "utf8"), doc);
  value(await f.bridge.request({ type: "resume", sessionId: id }));
  assert.equal(value(await f.learn(id, archive(view))).code, "CONFLICT");
  view = await list(); value(await read("USER")); await writeFile(file, doc + "Changed.\n");
  assert.equal(value(await f.learn(id, archive(view))).code, "CONFLICT");
  assert.equal(await readFile(file, "utf8"), doc + "Changed.\n");
  await writeFile(file, doc); view = await list(); value(await read("USER"));
  const owner = f.controls.skillLearning; const request = owner.request;
  const hook = t.mock.method(owner, "request", (input, signal, guard) => {
    let checks = 0;
    return request(input, signal, async () => {
      if (++checks === 2) f.bridge.invalidateSnapshotConsent();
      await guard();
    });
  });
  try { error(await f.learn(id, archive(view)), "STALE_SESSION"); } finally { hook.mock.restore(); }
  assert.equal(await readFile(file, "utf8"), doc);
  view = await list(); value(await read("USER"));
  domain(await f.learn(id, archive(view)));
  await assert.rejects(readFile(file), { code: "ENOENT" });
  const saved = join(root, ".archive", "sample"); const versions = await readdir(saved); assert.equal(versions.length, 1);
  assert.equal(await readFile(join(saved, versions[0], "SKILL.md"), "utf8"), doc);
  assert.equal(await readFile(join(f.workspace, ".dragons", "skills", "sample", "SKILL.md"), "utf8"), doc);
  assert.equal(await readFile(path, "utf8"), ledger);
  assert.equal(value(await f.learn(id, archive(view))).code, "CONFLICT");
});

test("oversized project inventory is CAPACITY, not a partial learning view", async t => {
  const f = await fixture(t); const id = await f.create();
  const pin = domain(await f.learn(id, { action: "status" })).status.pin;
  domain(await f.learn(id, { action: "enable", confirmed: true, expected: pin }));
  await Promise.all(Array.from({ length: 33 }, (_, i) => skill(join(f.workspace, ".dragons", "skills", `item-${i}`))));
  assert.deepEqual(value(await f.learn(id, { action: "suggestions" })), { ok: false, action: "suggestions", code: "CAPACITY" });
  const status = domain(await f.learn(id, { action: "status" })).status;
  assert.equal(status.enabled, true);
  const off = domain(await f.learn(id, { action: "disable", expected: status.pin, confirmed: true }));
  assert.equal(off.status.enabled, false);
  const reopened = await f.host();
  assert.equal(domain(await reopened.learn(await reopened.create(), { action: "status" })).status.enabled, false);
});

test("real Desktop send records only committed opted-in inclusion without statistics; workspace, dismissal and restart stay scoped", async t => {
  const f = await fixture(t); const a = await f.create();
  delete f.controls.statistics;
  let sends = 0;
  t.mock.method(globalThis, "fetch", async () => {
    sends++;
    const chunk = { id: randomUUID(), choices: [{ index: 0, delta: { content: "fixture reply" }, finish_reason: "stop" }] };
    return new Response(`data: ${JSON.stringify(chunk)}\n\ndata: [DONE]\n\n`, { headers: { "content-type": "text/event-stream" } });
  });
  const user = join(f.paths.skillsDirectory, "sample"); const project = join(f.workspace, ".dragons", "skills", "sample");
  await Promise.all([skill(user), skill(project)]);
  const absent = domain(await f.learn(a, { action: "status" }));
  assert.equal(absent.status.state, "absent"); assert.equal(absent.status.enabled, false);
  const enabled = domain(await f.learn(a, { action: "enable", expected: absent.status.pin, confirmed: true }));
  assert.equal(enabled.status.enabled, true);
  const list = domain(await f.learn(a, { action: "suggestions" }));
  assert.equal(list.entries.length, 2);
  const suggestion = list.entries.find(s => s.target.scope === "PROJECT");
  assert.match(suggestion.target.workspace, /^[a-f0-9]{64}$/);
  const dismiss = { action: "dismiss", suggestion, expected: list.status.pin, confirmed: true };
  domain(await f.learn(a, dismiss));
  assert.deepEqual(domain(await f.learn(a, { action: "usage" })).entries, []);
  const reopened = await f.host(); value(await reopened.bridge.request({ type: "resume", sessionId: a }));
  assert.deepEqual(domain(await reopened.learn(a, { action: "suggestions" })).entries.map(s => s.target.scope), ["USER"]);
  await reopened.bridge.close();
  const other = await f.host("other"); const b = await other.create();
  await skill(join(other.workspace, ".dragons", "skills", "sample"));
  const otherList = domain(await other.learn(b, { action: "suggestions" }));
  assert.equal(value(await other.learn(b, { ...dismiss, expected: otherList.status.pin })).code, "CONFLICT");
  assert.notEqual(otherList.entries.find(s => s.target.scope === "PROJECT").target.workspace, suggestion.target.workspace);
  for (const scope of ["USER", "PROJECT"]) value(await f.bridge.request({ type: "session_skill", sessionId: a, scope, id: "sample", action: "activate" }));
  assert.equal(sends, 0);
  const rows = await sendAndReadUsage(t, f, a);
  assert.deepEqual(rows.map(r => [r.target.scope, r.count]).sort(), [["PROJECT", 1], ["USER", 1]]);
  assert.deepEqual(domain(await other.learn(b, { action: "usage" })).entries.map(r => r.target.scope), ["USER"]);
  assert.equal(sends, 1);
  assert.equal(await readFile(join(project, "SKILL.md"), "utf8"), doc);
  await f.bridge.close();
  const fresh = await f.host(); value(await fresh.bridge.request({ type: "resume", sessionId: a }));
  const status = domain(await fresh.learn(a, { action: "status" })); assert.equal(status.status.enabled, true);
  assert.deepEqual(domain(await fresh.learn(a, { action: "usage" })).entries, rows);
  const off = domain(await fresh.learn(a, { action: "disable", expected: status.status.pin, confirmed: true }));
  assert.equal(off.status.enabled, false); assert.equal(sends, 1);
  assert.deepEqual(await sendAndReadUsage(t, fresh, a), rows); assert.equal(sends, 2);
  const separate = await f.host("workspace", "other-profile"); const c = await separate.create();
  assert.equal(domain(await separate.learn(c, { action: "status" })).status.state, "absent");
  await writeFile(join(dirname(f.paths.configPath), "skill-learning.json"), "invalid");
  assert.equal(domain(await fresh.learn(a, { action: "status" })).status.state, "corrupt");
  assert.equal(value(await fresh.learn(a, { action: "usage" })).code, "CORRUPT_STATE");
});
