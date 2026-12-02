import assert from "node:assert/strict";
import { test } from "node:test";
import { fork } from "node:child_process";
import { randomUUID } from "node:crypto";
import { link, lstat, mkdir, mkdtemp, readFile, readdir, realpath, rename, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createSkillLearningService, type SkillLearningInventoryItem } from "../../dist/skill-learning.js";
import { type SkillLearningResult } from "../../dist/skill-learning-contracts.js";
import { type LearningEvidence } from "../../dist/skill-learning-storage.js";
import { listSkillLearningInventory } from "../../dist/skill-learning-inventory.js";

const day = 86_400_000;
const item: SkillLearningInventoryItem = { id: "notes", scope: "USER", digest: "a".repeat(64) };
async function fixture(run: (root: string) => Promise<void>) {
  const root = await realpath(await mkdtemp(join(tmpdir(), "learning-")));
  try { await run(root); } finally { await rm(root, { recursive: true, force: true }); }
}
function success(value: SkillLearningResult) {
  assert.equal(value.ok, true, JSON.stringify(value));
  if (!value.ok) throw new Error("Expected success");
  return value;
}
function code(value: SkillLearningResult, expected: string) {
  assert.equal(value.ok, false);
  if (!value.ok) assert.equal(value.code, expected);
}
function service(root: string, inventory: () => readonly SkillLearningInventoryItem[] = () => [item], clock = () => Date.parse("2026-01-01T00:00:00.000Z")) {
  return createSkillLearningService({ profileDirectory: join(root, "profile"), workspaceDirectory: root, inventory: async () => inventory(), clock });
}
async function mutate(s: ReturnType<typeof service>, action: "enable" | "disable" | "reset") {
  const view = success(await s.request({ action: "status" }));
  return s.request({ action, expected: view.status.pin, confirmed: true });
}
async function record(s: ReturnType<typeof service>, targets = [item]) {
  const admission = await s.admitRun();
  assert.ok(admission);
  // Test-only trusted host issuance. This is NOT a persisted session-store proof.
  const receipt = admission.issueCommitted(targets);
  return { receipt, result: await s.recordCommitted(receipt) };
}

async function child(root: string, action: string): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const worker = fork(new URL("../fixtures/skill-learning-worker.js", import.meta.url), [join(root, "profile"), root, action], { stdio: ["ignore", "ignore", "pipe", "ipc"] });
    let response: unknown; let errors = "";
    worker.on("message", message => { response = message; });
    worker.stderr?.on("data", (chunk: Buffer) => { errors += chunk.toString(); });
    worker.on("error", reject);
    worker.on("exit", code => { if (code !== 0 || response === undefined) reject(new Error(`Worker failed: ${errors}`)); else resolve(response); });
  });
}

for (const reason of ["detached", "expired"]) {
  test(`dismiss rejects a pin ${reason} during staging without publishing metadata`, async () => fixture(async root => {
    let time = Date.parse("2026-01-01T00:00:00Z"); const s = service(root, () => [item], () => time);
    try {
      success(await mutate(s, "enable"));
      const list = success(await s.request({ action: "suggestions" })); assert.ok(list.action === "suggestions" && list.entries.length);
      const path = join(root, "profile", "skill-learning.json"); const before = await readFile(path);
      code(await s.request({ action: "dismiss", confirmed: true, expected: list.status.pin, suggestion: list.entries[0] }, undefined, async () => {
        if (reason === "detached") s.invalidateReviewPins(); else time += 300_000;
      }), "CONFLICT");
      assert.deepEqual(await readFile(path), before);
    } finally { await s.close(); }
  }));
}

test("default-off READ and disabled recording create no profile, salt or lock", async () => fixture(async root => {
  const s = service(root);
  for (const action of ["status", "usage", "suggestions"]) assert.equal(success(await s.request({ action })).status.state, "absent");
  assert.equal(await s.admitRun(), null);
  assert.equal((await s.recordCommitted({ committed: true })).status, "dropped");
  await assert.rejects(lstat(join(root, "profile")), { code: "ENOENT" });
  await s.close();
}));

test("explicit enable, real files, duplicate receipt, restart and exact historical digest", async () => fixture(async root => {
  let inventory = [item];
  const s = service(root, () => inventory);
  assert.equal(success(await mutate(s, "enable")).status.enabled, true);
  const { receipt, result } = await record(s);
  assert.equal(result.status, "recorded");
  assert.equal((await s.recordCommitted(receipt)).status, "duplicate");
  inventory = [{ ...item, digest: "b".repeat(64) }];
  await record(s, inventory);
  await s.close();
  const restarted = service(root, () => inventory);
  const usage = success(await restarted.request({ action: "usage" }));
  assert.equal(usage.action, "usage");
  if (usage.action === "usage") assert.deepEqual(usage.entries.map(e => [e.target.digest, e.count, e.revisionState]), [[item.digest, 1, "historical"], [inventory[0]!.digest, 1, "current"]]);
  const bytes = await readFile(join(root, "profile", "skill-learning.json"), "utf8");
  assert.equal(bytes.includes(root), false);
  assert.equal((await lstat(join(root, "profile", "skill-learning.json"))).mode & 0o777, 0o600);
  await restarted.close();
}));

test("disable/re-enable revokes admitted epochs, including receipts not issued yet", async () => fixture(async root => {
  const s = service(root); success(await mutate(s, "enable"));
  const old = await s.admitRun(); assert.ok(old);
  success(await mutate(s, "disable")); success(await mutate(s, "enable"));
  const receipt = old.issueCommitted([item]);
  assert.equal((await s.recordCommitted(receipt)).code, "DISABLED");
  const u = success(await s.request({ action: "usage" }));
  if (u.action === "usage") assert.deepEqual(u.entries, []);
  await s.close();
}));

test("a running host follows a later profile opt-in without reviving pre-opt-out receipts", async () => fixture(async root => {
  const host = service(root); const settings = service(root);
  try {
    success(await mutate(host, "enable"));
    for (const action of ["disable", "reset"] as const) {
      const old = await host.admitRun(); assert.ok(old);
      const receipt = old.issueCommitted([item]);
      success(await mutate(host, action));
      assert.equal(await host.admitRun(), null);
      success(await mutate(settings, "enable"));
      assert.equal(success(await host.request({ action: "status" })).status.enabled, true);
      assert.equal((await host.recordCommitted(receipt)).code, "DISABLED");
      assert.equal((await record(host)).result.status, "recorded");
    }
  } finally { await host.close(); await settings.close(); }
}));

test("snapshot ownership, inventory changes and expiry reject consent without writing", async () => fixture(async root => {
  let now = Date.parse("2026-01-01T00:00:00.000Z"); let inventory = [item];
  const s = service(root, () => inventory, () => now); const other = service(root);
  let pin = success(await s.request({ action: "status" })).status.pin;
  code(await other.request({ action: "enable", confirmed: true, expected: pin }), "CONFLICT");
  inventory = [{ ...item, digest: "b".repeat(64) }];
  code(await s.request({ action: "enable", confirmed: true, expected: pin }), "CONFLICT");
  pin = success(await s.request({ action: "status" })).status.pin; now += 300_000;
  code(await s.request({ action: "enable", confirmed: true, expected: pin }), "CONFLICT");
  await assert.rejects(lstat(join(root, "profile")), { code: "ENOENT" });
  await s.close(); await other.close();
}));

test("corrupt observations stay byte-identical on disable; explicit reset preserves backup and stays off", async () => fixture(async root => {
  const s = service(root); success(await mutate(s, "enable"));
  const path = join(root, "profile", "skill-learning.json"); await writeFile(path, "broken-private-evidence");
  assert.equal(success(await s.request({ action: "status" })).status.state, "corrupt");
  code(await s.request({ action: "usage" }), "CORRUPT_STATE");
  success(await mutate(s, "disable")); assert.equal(await readFile(path, "utf8"), "broken-private-evidence");
  const reset = success(await mutate(s, "reset")); assert.equal(reset.status.enabled, false);
  const backups = (await readdir(join(root, "profile"))).filter(n => n.startsWith(".skill-learning-recovery-"));
  assert.equal(backups.length, 1); assert.equal(await readFile(join(root, "profile", backups[0]!), "utf8"), "broken-private-evidence");
  await s.close();
}));

test("legacy v1 is unattributed, never imported, preserved byte-for-byte by confirmed reset", async () => fixture(async root => {
  await mkdir(join(root, "profile"));
  const bytes = '{"version":1,"records":[]}\n';
  await writeFile(join(root, "profile", "skill-curator.json"), bytes);
  const s = service(root);
  assert.equal(success(await s.request({ action: "status" })).status.state, "legacy");
  code(await mutate(s, "enable"), "LEGACY_STATE");
  assert.equal(await readFile(join(root, "profile", "skill-curator.json"), "utf8"), bytes);
  success(await mutate(s, "reset"));
  const backups = (await readdir(join(root, "profile"))).filter(n => n.startsWith(".skill-learning-recovery-"));
  assert.equal(await readFile(join(root, "profile", backups[0]!), "utf8"), bytes);
  await s.close();
}));

test("linked evidence is quarantined as an entry without following or changing target", async () => fixture(async root => {
  await mkdir(join(root, "profile")); await writeFile(join(root, "outside"), "do-not-touch");
  await symlink(join(root, "outside"), join(root, "profile", "skill-learning.json"));
  const s = service(root);
  assert.equal(success(await s.request({ action: "status" })).status.state, "linked");
  success(await mutate(s, "reset"));
  assert.equal(await readFile(join(root, "outside"), "utf8"), "do-not-touch");
  const backups = (await readdir(join(root, "profile"))).filter(n => n.startsWith(".skill-learning-recovery-"));
  assert.equal((await lstat(join(root, "profile", backups[0]!))).isSymbolicLink(), true);
  await s.close();
}));

test("unsafe root, hardlink and oversized evidence fail closed; quarantine cap never deletes", async () => fixture(async root => {
  await mkdir(join(root, "outside")); await symlink(join(root, "outside"), join(root, "profile"));
  const s = service(root); code(await s.request({ action: "status" }), "LINKED_STATE"); await s.close();
  await rm(join(root, "profile")); await mkdir(join(root, "profile"));
  await writeFile(join(root, "outside", "bytes"), "keep"); await link(join(root, "outside", "bytes"), join(root, "profile", "skill-learning.json"));
  const t = service(root); assert.equal(success(await t.request({ action: "status" })).status.state, "linked");
  await rm(join(root, "profile", "skill-learning.json")); await writeFile(join(root, "profile", "skill-learning.json"), "x".repeat(2_097_153));
  assert.equal(success(await t.request({ action: "status" })).status.state, "oversized");
  for (let i = 0; i < 8; i++) await writeFile(join(root, "profile", `.skill-learning-recovery-${i}`), "preserve");
  code(await mutate(t, "reset"), "CAPACITY");
  assert.equal((await lstat(join(root, "profile", "skill-learning.json"))).size, 2_097_153);
  await t.close();
}));

test("PROJECT realpath and profile-salt isolation; USER aggregates across workspaces", async () => fixture(async root => {
  const project = { ...item, scope: "PROJECT" as const };
  await mkdir(join(root, "second")); await symlink(root, join(root, "alias"));
  const make = (workspaceDirectory: string, profileDirectory = join(root, "profile")) => createSkillLearningService({ workspaceDirectory, profileDirectory, inventory: async () => [item, project] });
  const a = make(root); success(await mutate(a, "enable")); await record(a, [item, project]);
  const alias = make(join(root, "alias")); const b = make(join(root, "second")); const c = make(root, join(root, "other-profile"));
  const au = success(await alias.request({ action: "usage" })); const bu = success(await b.request({ action: "usage" }));
  if (au.action === "usage") assert.equal(au.entries.length, 2);
  if (bu.action === "usage") { assert.equal(bu.entries.length, 1); assert.equal(bu.entries[0]!.target.scope, "USER"); }
  success(await mutate(c, "enable")); await record(c, [project]);
  const cu = success(await c.request({ action: "usage" }));
  if (au.action === "usage" && cu.action === "usage") assert.notEqual(au.entries.find(e => e.target.scope === "PROJECT")!.target.workspace, cu.entries[0]!.target.workspace);
  await Promise.all([a.close(), alias.close(), b.close(), c.close()]);
}));

test("clock high-water, delayed delivery and retention filter reads without cleanup", async () => fixture(async root => {
  let now = Date.parse("2026-01-01T00:00:00.000Z"); const s = service(root, () => [item], () => now);
  success(await mutate(s, "enable")); const first = await s.admitRun(); assert.ok(first); const delayed = first.issueCommitted([item]);
  now += day; await record(s); assert.equal((await s.recordCommitted(delayed)).status, "recorded");
  const next = await s.admitRun(); assert.ok(next); const future = next.issueCommitted([item]); now -= day;
  assert.equal((await s.recordCommitted(future)).code, "CLOCK_ANOMALY");
  now += 367 * day;
  const path = join(root, "profile", "skill-learning.json"); const before = await readFile(path);
  const usage = success(await s.request({ action: "usage" })); if (usage.action === "usage") assert.deepEqual(usage.entries, []);
  assert.deepEqual(await readFile(path), before);
  assert.equal((await s.recordCommitted(delayed)).code, "CLOCK_ANOMALY");
  await s.close();
}));

test("cancellation and close drain trusted precommit hook; competing writer sees BUSY", async () => fixture(async root => {
  const s = service(root); const other = service(root); success(await mutate(s, "enable"));
  const before = await readFile(join(root, "profile", "skill-learning-control.json"));
  const pin = success(await s.request({ action: "status" })).status.pin;
  let release!: () => void; let entered!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; }); const ready = new Promise<void>(resolve => { entered = resolve; });
  const work = s.request({ action: "disable", confirmed: true, expected: pin }, undefined, async () => { entered(); await gate; });
  await ready; code(await mutate(other, "disable"), "BUSY");
  let drained = false; const closing = s.close().then(() => { drained = true; }); await Promise.resolve(); assert.equal(drained, false);
  release(); code(await work, "CLOSED"); await closing;
  assert.deepEqual(await readFile(join(root, "profile", "skill-learning-control.json")), before);
  await other.close();
}));

test("real processes share lock, preserve observations and reject old epochs after external re-enable", async () => fixture(async root => {
  const s = service(root, () => [item], Date.now); success(await mutate(s, "enable"));
  const admitted = await s.admitRun(); assert.ok(admitted); const old = admitted.issueCommitted([item]);
  let entered!: () => void; let release!: () => void;
  const ready = new Promise<void>(r => { entered = r; }); const gate = new Promise<void>(r => { release = r; });
  const pin = success(await s.request({ action: "status" })).status.pin;
  const work = s.request({ action: "disable", expected: pin, confirmed: true }, undefined, async () => { entered(); await gate; });
  await ready;
  try { code(await child(root, "disable") as SkillLearningResult, "BUSY"); } finally { release(); }
  success(await work); success(await child(root, "enable") as SkillLearningResult);
  const fresh = service(root, () => [item], Date.now);
  assert.equal((await fresh.recordCommitted(old)).code, "INVALID_REQUEST");
  assert.equal((await s.recordCommitted(old)).code, "DISABLED");
  assert.equal((await child(root, "record") as { status: string }).status, "recorded");
  assert.equal((await record(fresh)).result.status, "recorded");
  const usage = success(await fresh.request({ action: "usage" })); if (usage.action === "usage") assert.equal(usage.entries[0]!.count, 2);
  await s.close(); await fresh.close();
}));

test("retained caps reject whole batches, never evict an unexpired commit or transfer a count", async () => fixture(async root => {
  const s = service(root); success(await mutate(s, "enable"));
  const path = join(root, "profile", "skill-learning.json");
  const base = JSON.parse(await readFile(path, "utf8")) as LearningEvidence;
  const at = "2026-01-01T00:00:00.000Z";
  for (const bound of ["targets", "dedupe", "observations"]) {
    const e: LearningEvidence = { ...base, lastCommittedAt: at, observations: [], dedupe: [] };
    const count = bound === "targets" ? 256 : bound === "dedupe" ? 1024 : 4096;
    for (let i = 0; i < count; i++) {
      const commitId = randomUUID();
      e.observations.push({ commitId, committedAt: at, target: { ...item, id: bound === "targets" ? `skill-${i}` : item.id, scope: "USER", workspace: null } });
      if (bound !== "observations") e.dedupe.push({ commitId, committedAt: at });
    }
    await writeFile(path, JSON.stringify(e)); const before = await readFile(path);
    const result = await record(s, [{ ...item, id: "new-one" }, { ...item, id: "new-two" }]);
    assert.deepEqual(result.result, { status: "dropped", code: "CAPACITY", accepted: 0, dropped: 2 });
    assert.deepEqual(await readFile(path), before);
  }
  const status = success(await s.request({ action: "status" })).status; assert.equal(status.dropped, 6); assert.equal(status.lastError, "CAPACITY");
  await s.close();
}));

test("dedupe boundary, conflicting remembered payload and exact 365-day read expiry", async () => fixture(async root => {
  let time = Date.parse("2026-01-01T00:00:00.000Z"); const s = service(root, () => [item], () => time);
  success(await mutate(s, "enable")); const { receipt } = await record(s);
  time += 30 * day; assert.equal((await s.recordCommitted(receipt)).status, "duplicate");
  const path = join(root, "profile", "skill-learning.json");
  const e = JSON.parse(await readFile(path, "utf8")) as LearningEvidence; e.observations[0]!.target.digest = "b".repeat(64);
  await writeFile(path, JSON.stringify(e)); const before = await readFile(path);
  assert.equal((await s.recordCommitted(receipt)).code, "CONFLICT"); assert.deepEqual(await readFile(path), before);
  time += 1; assert.equal((await s.recordCommitted(receipt)).code, "CLOCK_ANOMALY");
  time = Date.parse("2027-01-01T00:00:00.000Z");
  const u = success(await s.request({ action: "usage" })); if (u.action === "usage") assert.deepEqual(u.entries, []);
  assert.deepEqual(await readFile(path), before); await s.close();
}));

test("shared disk inventory keeps duplicate review local to a scope and dismissal bound to both revisions", async () => fixture(async root => {
  const directory = join(root, "skills"); const project = join(root, ".dragons", "skills");
  const raw = "---\nname: Example\ndescription: Example only\n---\nPrivate fixture body\n";
  const paths = [join(directory, "alpha"), join(directory, "beta"), join(project, "alpha")];
  for (const path of paths) { await mkdir(path, { recursive: true }); await writeFile(join(path, "SKILL.md"), raw); }
  const inventory = () => listSkillLearningInventory(directory, root);
  const items = await inventory(); assert.equal(items.length, 3);
  for (const entry of items) assert.deepEqual(Object.keys(entry).sort(), ["digest", "id", "scope"]);
  const open = () => createSkillLearningService({ profileDirectory: join(root, "profile"), workspaceDirectory: root, inventory });
  let host = open();
  const suggestions = async () => { const result = success(await host.request({ action: "suggestions" })); return result.action === "suggestions" ? result : assert.fail(); };
  try {
    success(await mutate(host, "enable"));
    const preview = await suggestions(); const pairs = preview.entries.filter(s => s.kind === "merge");
    assert.deepEqual(pairs.map(s => [s.target.scope, s.target.id, s.other?.scope, s.other?.id]), [["USER", "alpha", "USER", "beta"]]);
    const dismiss = { action: "dismiss", confirmed: true, expected: preview.status.pin, suggestion: pairs[0] };
    await writeFile(join(paths[1]!, "SKILL.md"), raw + "Edited\n");
    code(await host.request(dismiss), "CONFLICT");
    assert.equal((await suggestions()).entries.some(s => s.kind === "merge"), false);
    await writeFile(join(paths[1]!, "SKILL.md"), raw);
    success(await host.request({ ...dismiss, expected: (await suggestions()).status.pin }));
    await host.close(); host = open();
    assert.equal((await suggestions()).entries.some(s => s.kind === "merge"), false);
    for (const path of paths) assert.equal(await readFile(join(path, "SKILL.md"), "utf8"), raw);
    for (const path of paths.slice(0, 2)) await writeFile(join(path, "SKILL.md"), raw + "Revised\n");
    assert.equal((await suggestions()).entries.filter(s => s.kind === "merge").length, 1);
  } finally { await host.close(); }
}));

test("shared disk inventory reports project discovery overflow, not partial evidence", async () => fixture(async root => {
  const directory = join(root, "user"); const project = join(root, ".dragons", "skills");
  await mkdir(project, { recursive: true });
  for (let i = 0; i < 33; i++) await mkdir(join(project, `skill-${i}`));
  await assert.rejects(listSkillLearningInventory(directory, root), { code: "CAPACITY" });
}));

test("suggestions use exact 90/180/365 boundaries; dismissal expires and inventory overflow is explicit", async () => fixture(async root => {
  let time = Date.parse("2026-01-01T00:00:00.000Z"); let items = [item];
  const s = service(root, () => items, () => time); success(await mutate(s, "enable")); await record(s);
  const list = async () => { const r = success(await s.request({ action: "suggestions" })); assert.equal(r.action, "suggestions"); return r.action === "suggestions" ? r : assert.fail(); };
  time += 90 * day - 1; assert.equal((await list()).entries.length, 0);
  time++; assert.equal((await list()).entries[0]!.reason, "stale");
  time += 90 * day; const suggested = await list(); assert.deepEqual(suggested.entries.map(e => e.kind), ["maintenance", "archive"]);
  success(await s.request({ action: "dismiss", expected: suggested.status.pin, confirmed: true, suggestion: suggested.entries[1] }));
  assert.equal((await list()).entries.length, 1);
  time += 180 * day; assert.equal((await list()).entries.length, 2);
  time += 5 * day; assert.equal((await list()).entries[0]!.reason, "no_observation");
  items = Array.from({ length: 257 }, (_, i) => ({ ...item, id: `skill-${i}` }));
  code(await s.request({ action: "suggestions" }), "CAPACITY");
  await s.close();
}));

test("partial enable/reset stay off; aborted precommit cannot replace durable bytes", async () => fixture(async root => {
  const s = service(root); let hooks = 0;
  const first = success(await s.request({ action: "status" }));
  code(await s.request({ action: "enable", expected: first.status.pin, confirmed: true }, undefined, async () => { if (++hooks === 2) throw new Error("injected control commit failure"); }), "IO_ERROR");
  assert.equal(success(await s.request({ action: "status" })).status.enabled, false);
  assert.equal(await s.admitRun(), null);
  success(await mutate(s, "reset")); success(await mutate(s, "enable")); await record(s);
  const pin = success(await s.request({ action: "status" })).status.pin; hooks = 0;
  code(await s.request({ action: "reset", expected: pin, confirmed: true }, undefined, async () => { if (++hooks === 2) throw new Error("injected quarantine failure"); }), "IO_ERROR");
  const control = JSON.parse(await readFile(join(root, "profile", "skill-learning-control.json"), "utf8")) as { enabled: boolean };
  assert.equal(control.enabled, false);
  const path = join(root, "profile", "skill-learning.json"); const before = await readFile(path);
  const abort = new AbortController();
  code(await s.request({ action: "reset", expected: success(await s.request({ action: "status" })).status.pin, confirmed: true }, abort.signal, async () => { abort.abort(); }), "CANCELLED");
  assert.deepEqual(await readFile(path), before); await s.close();
}));

test("root substitution and corrupt control never silently replace evidence or follow a target", async () => fixture(async root => {
  const s = service(root); success(await mutate(s, "enable"));
  const admitted = await s.admitRun(); assert.ok(admitted); const receipt = admitted.issueCommitted([item]);
  const pin = success(await s.request({ action: "status" })).status.pin;
  await rename(join(root, "profile"), join(root, "old-profile")); await mkdir(join(root, "profile"));
  for (const name of ["skill-learning-control.json", "skill-learning.json"]) await writeFile(join(root, "profile", name), await readFile(join(root, "old-profile", name)));
  assert.equal((await s.recordCommitted(receipt)).code, "STALE_SESSION");
  code(await s.request({ action: "disable", expected: pin, confirmed: true }), "CONFLICT");
  const t = service(root); await writeFile(join(root, "profile", "skill-learning-control.json"), "bad-control");
  code(await mutate(t, "disable"), "CORRUPT_STATE");
  assert.equal(await readFile(join(root, "profile", "skill-learning-control.json"), "utf8"), "bad-control");
  success(await mutate(t, "reset")); assert.equal(success(await t.request({ action: "status" })).status.enabled, false);
  assert.equal((await t.recordCommitted(receipt)).code, "INVALID_REQUEST");
  await s.close(); await t.close();
}));

for (const action of ["disable", "reset"] as const) {
  test(`rejected ${action} from a detached session or superseded ledger cannot inhibit new turns`, async () => fixture(async root => {
    const s = service(root); const other = service(root);
    try {
      success(await mutate(s, "enable"));
      for (const reason of ["detached", "changed-ledger"]) {
        const pin = success(await s.request({ action: "status" })).status.pin;
        if (reason === "detached") s.invalidateReviewPins();
        else assert.equal((await record(other)).result.status, "recorded");
        code(await s.request({ action, expected: pin, confirmed: true }), "CONFLICT");
        assert.equal((await record(s)).result.status, "recorded");
      }
    } finally { await s.close(); await other.close(); }
  }));
}

test("reset cannot retain a veto when another host records during its inventory read", async () => fixture(async root => {
  const other = service(root, () => [item], Date.now); let duringInventory: (() => Promise<void>) | undefined;
  const s = createSkillLearningService({ profileDirectory: join(root, "profile"), workspaceDirectory: root,
    inventory: async () => { const hook = duringInventory; duringInventory = undefined; await hook?.(); return [item]; } });
  try {
    success(await mutate(s, "enable")); const pin = success(await s.request({ action: "status" })).status.pin;
    duringInventory = async () => { assert.equal((await record(other)).result.status, "recorded"); };
    code(await s.request({ action: "reset", expected: pin, confirmed: true }), "CONFLICT");
    assert.equal((await record(s)).result.status, "recorded");
    const next = success(await s.request({ action: "status" })).status.pin;
    const lock = join(root, "profile", ".skill-learning.lock");
    duringInventory = async () => {
      assert.equal((await record(other)).result.status, "recorded");
      // Same on-disk state as a published ledger with the writer still holding its lock.
      await writeFile(lock, "fixture-owner", { flag: "wx" });
    };
    code(await s.request({ action: "reset", expected: next, confirmed: true }), "CONFLICT");
    assert.equal(await readFile(lock, "utf8"), "fixture-owner"); await rm(lock);
    assert.equal((await record(s)).result.status, "recorded");
  } finally { await s.close(); await other.close(); }
}));

test("old snapshots are bounded, abandoned locks are preserved, and failed disable keeps local inhibition", async () => fixture(async root => {
  const s = service(root);
  const first = success(await s.request({ action: "status" })).status.pin;
  for (let i = 0; i < 32; i++) success(await s.request({ action: "status" }));
  code(await s.request({ action: "enable", expected: first, confirmed: true }), "CONFLICT");
  success(await mutate(s, "enable"));
  const lock = join(root, "profile", ".skill-learning.lock"); await writeFile(lock, "abandoned-do-not-steal");
  code(await mutate(s, "disable"), "BUSY"); assert.equal(await s.admitRun(), null);
  assert.equal(await readFile(lock, "utf8"), "abandoned-do-not-steal");
  // Explicit fixture cleanup is not product recovery authority.
  await rm(lock); success(await mutate(s, "enable"));
  const admitted = await s.admitRun(); assert.ok(admitted); admitted.dispose();
  assert.throws(() => admitted.issueCommitted([item])); await s.close();
}));

test("a same-service opt-out racing staged enable cannot be erased by its completion", async () => fixture(async root => {
  const s = service(root); success(await mutate(s, "enable")); success(await mutate(s, "disable"));
  const pin = success(await s.request({ action: "status" })).status.pin;
  let entered!: () => void; let release!: () => void;
  const ready = new Promise<void>(r => { entered = r; }); const gate = new Promise<void>(r => { release = r; });
  const enabling = s.request({ action: "enable", expected: pin, confirmed: true }, undefined, async () => { entered(); await gate; });
  await ready;
  code(await s.request({ action: "disable", expected: pin, confirmed: true }), "BUSY"); release();
  code(await enabling, "DISABLED"); assert.equal(await s.admitRun(), null);
  assert.equal((JSON.parse(await readFile(join(root, "profile", "skill-learning-control.json"), "utf8")) as { enabled: boolean }).enabled, false);
  assert.deepEqual((await readdir(join(root, "profile"))).filter(n => n.startsWith(".skill-learning-tmp-")), []);
  await s.close();
}));

test("invalid durable schemas remain byte-identical and never become a fabricated empty ledger", async () => fixture(async root => {
  const s = service(root); success(await mutate(s, "enable")); await record(s);
  const path = join(root, "profile", "skill-learning.json"); const original = JSON.parse(await readFile(path, "utf8")) as LearningEvidence;
  for (const malformed of [
    { ...original, version: 99 }, { ...original, workspaceSaltId: "b".repeat(64) },
    { ...original, extra: "never accepted" }, { ...original, lastCommittedAt: null },
    { ...original, observations: [...original.observations, ...original.observations] },
    { ...original, dedupe: [...original.dedupe, ...original.dedupe] },
  ]) {
    const bytes = JSON.stringify(malformed); await writeFile(path, bytes);
    assert.equal(success(await s.request({ action: "status" })).status.state, "corrupt");
    code(await s.request({ action: "usage" }), "CORRUPT_STATE");
    code(await mutate(s, "enable"), "CORRUPT_STATE");
    assert.equal(await readFile(path, "utf8"), bytes);
  }
  await s.close();
}));
