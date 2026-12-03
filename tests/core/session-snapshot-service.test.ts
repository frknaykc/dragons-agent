import assert from "node:assert/strict";
import { linkSync } from "node:fs";
import { link, lstat, mkdir, mkdtemp, readFile, readdir, realpath, rename, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { spawn } from "node:child_process";
import { once } from "node:events";
import test, { type TestContext } from "node:test";
import { createSessionStore } from "../../dist/session-store.js";
import { createSessionSnapshotService, type SessionSnapshotServiceOptions } from "../../dist/session-snapshot-service.js";
import { validateSessionSnapshotResult, type SessionSnapshotPreview, type SessionSnapshotResult } from "../../dist/session-snapshot-contracts.js";

const targetId = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const sourceId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
function code(result: SessionSnapshotResult, expected: string) {
  assert.equal(result.ok, false); assert.equal((result as { code: string }).code, expected);
}
async function fixture(t: TestContext) {
  const root = await realpath(await mkdtemp(join(tmpdir(), "snapshot-service-")));
  t.after(() => rm(root, { recursive: true, force: true }));
  const directory = join(root, "sessions"); const profile = join(root, "profile"); await mkdir(profile);
  const store = createSessionStore(directory, { createId: () => sourceId });
  const source = await store.create({ provider: "local", model: "fixture", workingDirectory: root });
  source.messages = [{ role: "user", content: "Hello @file(no-read)", createdAt: source.createdAt }];
  source.continuation = { responseId: "fixture-response", providerState: { previous: "not-copied" } };
  source.toolHistory = [{ name: "read_file", output: "not-copied", ok: true, createdAt: source.createdAt }];
  source.desktop = { title: "Fixture", tags: ["test"] };
  await store.save(source);
  let identity: object = {}; let wall = Date.now(); let tick = 1000; let released = 0;
  const options: SessionSnapshotServiceOptions = {
    store, workspace: root, profileDirectory: profile, identity: () => identity,
    now: () => wall, monotonicNow: () => tick, createTargetId: () => targetId,
    resolveSelection: async selection => selection ?? { provider: "local", model: "fixture" },
    admit: async () => ({ current: () => true, release: () => { released++; } }),
  };
  const service = createSessionSnapshotService(options); t.after(() => service.close());
  const request = { action: "preview", sourceId, selection: null } as const;
  async function preview(): Promise<SessionSnapshotPreview> {
    const result = await service.execute(request); assert.ok(result.ok && result.action === "preview", JSON.stringify(result));
    validateSessionSnapshotResult(result, request); return result.preview;
  }
  const fork = (preview: SessionSnapshotPreview, signal?: AbortSignal) => service.execute({
    action: "fork", sourceId, expected: preview.pin, selection: preview.selection, confirmed: true,
  }, signal);
  return { root, directory, profile, source, store, options, service, request, preview, fork,
    sourcePath: join(directory, `${sourceId}.json`), targetPath: join(directory, `${targetId}.json`),
    changeOwner: () => { identity = {}; }, advance: (ms: number, clock: "wall" | "tick" = "tick") => { if (clock === "wall") wall += ms; else tick += ms; },
    released: () => released,
  };
}

test("preview is read-only; fork publishes one fresh allowlisted session and detached history once", async t => {
  const f = await fixture(t);
  const artifacts = [`.${sourceId}.execution.lock`, `.${sourceId}.learning-completion.lock`, "learning-evidence.json"];
  for (const name of artifacts) await writeFile(join(f.directory, name), `preserved ${name}`);
  const before = await Promise.all((await readdir(f.directory)).map(async name => [name, await readFile(join(f.directory, name))] as const));
  const mode = (await lstat(f.directory)).mode;
  const p = await f.preview();
  assert.equal((await lstat(f.directory)).mode, mode);
  assert.deepEqual(await readdir(f.directory), before.map(([name]) => name));
  p.history.messages[0]!.content = "renderer mutation";
  const result = await f.fork(p);
  assert.ok(result.ok && result.action === "fork"); assert.equal(result.durability, "confirmed");
  const target = (await f.store.load(targetId))!;
  assert.deepEqual(target.messages, []); assert.equal(target.snapshotHistory?.messages[0]?.content, "Hello @file(no-read)");
  assert.deepEqual(Object.keys(target).sort(), ["version", "id", "createdAt", "updatedAt", "workingDirectory", "provider", "model", "messages", "desktop", "snapshotHistory"].sort());
  assert.equal((await lstat(f.targetPath)).nlink, 1);
  for (const [name, bytes] of before) assert.deepEqual(await readFile(join(f.directory, name)), bytes);
  assert.equal(f.released(), 1); code(await f.fork(p), "PIN_UNAVAILABLE");
});

test("inspection works against a real second process holding the source execution lease", { timeout: 10000 }, async t => {
  const f = await fixture(t);
  const module = pathToFileURL(resolve("dist/session-store.js")).href;
  const snapshotModule = pathToFileURL(resolve("dist/session-snapshot-service.js")).href;
  const child = spawn(process.execPath, ["--input-type=module", "-e", `import {createSessionStore} from ${JSON.stringify(module)};
    const release=await createSessionStore(process.argv[1]).acquireExecution(process.argv[2]);
    const {createSessionSnapshotService}=await import(${JSON.stringify(snapshotModule)}); const identity={};
    const service=createSessionSnapshotService({store:createSessionStore(process.argv[1]),workspace:process.argv[4],profileDirectory:process.argv[3],
      identity:()=>identity,resolveSelection:async s=>s??{provider:'local',model:'fixture'},admit:async()=>null});
    const preview=await service.execute({action:'preview',sourceId:process.argv[2],selection:null});
    process.stdout.write(JSON.stringify(preview.ok ? {bindingDigest:preview.preview.pin.bindingDigest} : preview));
    process.stdin.once('data',async()=>{service.close();await release();process.exit(0);});`, f.directory, sourceId, f.profile, f.root],
  { env: { HOME: process.env.HOME, USERPROFILE: process.env.USERPROFILE, XDG_CONFIG_HOME: process.env.XDG_CONFIG_HOME, TMPDIR: process.env.TMPDIR }, stdio: ["pipe", "pipe", "pipe"] });
  t.after(() => { if (child.exitCode === null) child.kill(); });
  const [output] = await once(child.stdout!, "data");
  const childBinding = JSON.parse(String(output)) as { bindingDigest: string };
  const lockPath = join(f.directory, `.${sourceId}.execution.lock`);
  const lock = await readFile(lockPath); const source = await readFile(f.sourcePath);
  const preview = await f.preview(); assert.equal(preview.pin.bindingDigest, childBinding.bindingDigest);
  const result = await f.fork(preview); assert.ok(result.ok);
  assert.deepEqual(await readFile(lockPath), lock); assert.deepEqual(await readFile(f.sourcePath), source);
  const exited = once(child, "exit"); child.stdin!.write("release"); assert.equal((await exited)[0], 0);
});

test("redaction, Unicode budgets and transformed omissions are truthful and nested history is not copied", async t => {
  const f = await fixture(t);
  const secret = "sk-" + "x".repeat(24);
  f.source.messages = Array.from({ length: 45 }, (_, i) => ({ role: "user", content: i === 44 ? `token=${secret}\n😀`.repeat(500) : "界 ".repeat(2500), createdAt: f.source.createdAt }));
  f.source.snapshotHistory = { version: 1, sourceId: targetId, sourceDigest: "a".repeat(64), capturedAt: "2026-01-01T00:00:00.000Z", sourceUpdatedAt: null,
    messages: [{ role: "user", content: "nested NEVER_COPY" }], omittedMessages: 0, truncatedMessages: 0, omittedTextBytes: 0, contextBudgetChars: 16000 };
  await f.store.save(f.source);
  const p = await f.preview();
  assert.ok(!JSON.stringify(p).includes(secret)); assert.ok(!JSON.stringify(p).includes("NEVER_COPY"));
  assert.ok(p.history.messages.every(m => !/[\uD800-\uDFFF]/u.test(m.content)));
  assert.ok(p.history.messages.reduce((n, m) => n + m.content.length, 0) <= 12000);
  assert.ok(p.history.messages.reduce((n, m) => n + Buffer.byteLength(m.content), 0) <= 32768);
  assert.equal(p.history.omittedMessages, 45 - p.history.messages.length);
  const { redactStoredText } = await import("../../dist/runtime-redaction.js");
  // Each of 500 credential values removes its original bytes; redacted rows then
  // contribute only their transformed bytes to the later budget omission stage.
  const total = 500 * Buffer.byteLength(secret) + f.source.messages.reduce((n, m) => n + Buffer.byteLength(redactStoredText(m.content)), 0);
  assert.equal(p.history.omittedTextBytes, total - p.history.messages.reduce((n, m) => n + Buffer.byteLength(m.content), 0));
  assert.ok(p.history.truncatedMessages > 0);
  assert.ok((await f.fork(p)).ok);
  assert.ok(!JSON.stringify(await f.store.load(targetId)).includes(secret));
});

test("eight reservations include pending inspections; close and invalidation cannot repopulate cache", async t => {
  const f = await fixture(t);
  let release!: () => void; const blocked = new Promise<void>(r => { release = r; });
  f.options.resolveSelection = async selection => { await blocked; return selection ?? { provider: "local", model: "fixture" }; };
  const pending = Array.from({ length: 8 }, () => f.service.execute(f.request));
  code(await f.service.execute(f.request), "CAPACITY");
  f.service.invalidate(); release();
  for (const result of await Promise.all(pending)) code(result, "STALE_SESSION");
  f.service.close(); code(await f.service.execute(f.request), "CLOSED");
});

for (const clock of ["wall", "tick"] as const) test(`pin expires by ${clock} clock`, async t => {
  const f = await fixture(t); const p = await f.preview(); f.advance(120000, clock);
  code(await f.fork(p), "EXPIRED"); await assert.rejects(lstat(f.targetPath), { code: "ENOENT" });
});

test("owner change, wrong selection and service restart invalidate pins; stable binding excludes service generation", async t => {
  const f = await fixture(t); const p = await f.preview();
  const other = createSessionSnapshotService(f.options); t.after(() => other.close());
  const second = await other.execute(f.request); assert.ok(second.ok && second.action === "preview");
  assert.equal(p.pin.bindingDigest, second.preview.pin.bindingDigest); assert.notEqual(p.pin.generation, second.preview.pin.generation);
  code(await other.execute({ action: "fork", sourceId, expected: p.pin, selection: p.selection, confirmed: true }), "PIN_UNAVAILABLE");
  code(await f.fork({ ...p, selection: { provider: "local", model: "different" } }), "SELECTION_UNAVAILABLE");
  const fresh = await f.preview(); f.changeOwner(); code(await f.fork(fresh), "PIN_UNAVAILABLE");
});

test("double submit consumes before asynchronous admission and releases stale admission", async t => {
  const f = await fixture(t); const p = await f.preview(); let release!: () => void;
  const wait = new Promise<void>(r => { release = r; });
  const original = f.options.admit;
  f.options.admit = async () => { await wait; return original(); };
  const first = f.fork(p); code(await f.fork(p), "PIN_UNAVAILABLE"); f.changeOwner(); release();
  code(await first, "STALE_SESSION"); assert.equal(f.released(), 1);
  await assert.rejects(lstat(f.targetPath), { code: "ENOENT" });
});

test("missing store inspection never creates roots; custom store wrappers have no ownership", async t => {
  const f = await fixture(t);
  for (const store of [createSessionStore(join(f.root, "absent", "sessions")), { ...f.store }]) {
    const service = createSessionSnapshotService({ ...f.options, store });
    const result = await service.execute(f.request); assert.equal(result.ok, false); service.close();
  }
  await assert.rejects(lstat(join(f.root, "absent")), { code: "ENOENT" });
});

test("linked, oversized, non-UTF8, malformed and mismatched source records fail closed", async t => {
  const f = await fixture(t); const original = await readFile(f.sourcePath);
  await link(f.sourcePath, join(f.directory, "extra")); code(await f.service.execute(f.request), "LINKED_SOURCE");
  await rm(join(f.directory, "extra"));
  await rename(f.sourcePath, join(f.directory, "real")); await symlink(join(f.directory, "real"), f.sourcePath);
  code(await f.service.execute(f.request), "LINKED_SOURCE"); await rm(f.sourcePath); await rm(join(f.directory, "real"));
  for (const [bytes, expected] of [[Buffer.alloc(1048577), "OVERSIZED_SOURCE"], [Buffer.from([255]), "INVALID_SOURCE"], [Buffer.from("{}"), "INVALID_SOURCE"], [Buffer.from(JSON.stringify({ ...f.source, id: targetId })), "INVALID_SOURCE"]] as const) {
    await writeFile(f.sourcePath, bytes); code(await f.service.execute(f.request), expected);
  }
  await writeFile(f.sourcePath, original);
  const p = await f.preview();
  await rename(f.directory, `${f.directory}-old`); await mkdir(f.directory); await writeFile(f.sourcePath, original);
  code(await f.fork(p), "CONFLICT");
});

test("target collision does not overwrite and source change before cutoff leaves no target", async t => {
  const f = await fixture(t); const p = await f.preview();
  await writeFile(f.targetPath, "existing target"); code(await f.fork(p), "CONFLICT");
  assert.equal(await readFile(f.targetPath, "utf8"), "existing target"); await rm(f.targetPath);
  const fresh = await f.preview();
  f.options.publication = { beforeCutoff: async () => { await f.store.save({ ...f.source, messages: [] }); } };
  code(await f.fork(fresh), "CONFLICT"); await assert.rejects(lstat(f.targetPath), { code: "ENOENT" });
  assert.ok((await readdir(f.directory)).every(name => !name.startsWith(".snapshot-")));
});

test("cancellation at permission and staging seams leaves no target; admission loss is checked", async t => {
  const f = await fixture(t);
  const controller = new AbortController(); const p = await f.preview();
  f.options.resolveSelection = async selection => { controller.abort(); return selection ?? { provider: "local", model: "fixture" }; };
  code(await f.fork(p, controller.signal), "CANCELLED");
  f.options.resolveSelection = async selection => selection ?? { provider: "local", model: "fixture" };
  const next = await f.preview(); const staged = new AbortController();
  f.options.publication = { beforeCutoff: async () => { staged.abort(); } };
  code(await f.fork(next, staged.signal), "CANCELLED");
  f.options.publication = {}; const last = await f.preview();
  f.options.admit = async () => ({ current: () => false, release: () => {} });
  code(await f.fork(last), "BUSY"); await assert.rejects(lstat(f.targetPath), { code: "ENOENT" });
});

test("known publication survives cancellation and sync failure as committed/unconfirmed", async t => {
  const f = await fixture(t); const p = await f.preview(); const controller = new AbortController();
  f.options.publication = { afterPublication: async () => { controller.abort(); throw new Error("injected durability failure"); } };
  const result = await f.fork(p, controller.signal);
  assert.ok(result.ok && result.action === "fork"); assert.equal(result.durability, "unconfirmed");
  assert.ok(await f.store.load(targetId)); assert.equal((await lstat(f.targetPath)).nlink, 1);
});

test("ambiguous publication preserves target/staging, reports target identity, never retries", async t => {
  const f = await fixture(t); const p = await f.preview();
  f.options.publication = { link: (source, target) => { linkSync(source, target); throw new Error("lost completion receipt"); } };
  const result = await f.fork(p); code(result, "COMMIT_UNKNOWN"); assert.equal((result as { targetId: string }).targetId, targetId);
  assert.ok(await f.store.load(targetId)); assert.equal((await lstat(f.targetPath)).nlink, 2);
  assert.equal((await readdir(f.directory)).filter(name => name.startsWith(".snapshot-")).length, 1);
  code(await f.fork(p), "PIN_UNAVAILABLE");
});

test("selection revocation, TTL and close at the final staging seam deny publication", async t => {
  for (const event of ["permission", "ttl", "close"] as const) {
    const f = await fixture(t); const p = await f.preview();
    f.options.publication = { beforeCutoff: async () => {
      if (event === "permission") f.options.resolveSelection = async () => null;
      else if (event === "ttl") f.advance(120000);
      else f.service.close();
    } };
    code(await f.fork(p), event === "permission" ? "SELECTION_UNAVAILABLE" : event === "ttl" ? "EXPIRED" : "CLOSED");
    await assert.rejects(lstat(f.targetPath), { code: "ENOENT" });
  }
});

test("forty-message bound and redaction expansion fail closed without dishonest omission counters", async t => {
  const f = await fixture(t);
  f.source.messages = Array.from({ length: 45 }, (_, i) => ({ role: "user", content: String(i), createdAt: f.source.createdAt }));
  await f.store.save(f.source); const p = await f.preview();
  assert.equal(p.history.messages.length, 40); assert.equal(p.history.messages[0]?.content, "5");
  assert.equal(p.history.omittedMessages, 5); assert.equal(p.history.omittedTextBytes, 5);
  f.source.messages = [{ role: "user", content: "token=x ".repeat(100000), createdAt: f.source.createdAt }];
  await f.store.save(f.source); code(await f.service.execute(f.request), "CAPACITY");
});

test("workspace/profile scope replacement and symlinked ancestors cannot authorize a cached fork", async t => {
  const f = await fixture(t); const p = await f.preview();
  await rename(f.profile, `${f.profile}-old`); await mkdir(f.profile);
  code(await f.fork(p), "CONFLICT");
  await rm(f.profile, { recursive: true }); await symlink(`${f.profile}-old`, f.profile);
  code(await f.service.execute(f.request), "UNAVAILABLE");
  await assert.rejects(lstat(f.targetPath), { code: "ENOENT" });
});

test("null preview resolves current host default, never obsolete source selection", async t => {
  const f = await fixture(t);
  f.source.model = "obsolete-source"; await f.store.save(f.source);
  f.options.resolveSelection = async selection => {
    assert.equal(selection, null);
    return { provider: "local", model: "current-default" };
  };
  const p = await f.preview(); assert.equal(p.selection.model, "current-default");
  f.options.resolveSelection = async selection => selection ?? { provider: "local", model: "other-default" };
  const other = await f.preview(); assert.notEqual(other.pin.bindingDigest, p.pin.bindingDigest);
  f.options.resolveSelection = async () => null;
  code(await f.service.execute(f.request), "SELECTION_UNAVAILABLE");
  code(await f.fork(p), "SELECTION_UNAVAILABLE");
  f.options.resolveSelection = async () => ({ provider: "local", model: "changed-explicit" });
  code(await f.service.execute({ ...f.request, selection: { provider: "local", model: "explicit" } }), "SELECTION_UNAVAILABLE");
  f.options.resolveSelection = async selection => selection;
  assert.ok((await f.fork(other)).ok);
  assert.equal((await f.store.load(targetId))?.model, "other-default");
});

test("controls and redacted source bytes count even when replacement expands and history fits", async t => {
  const f = await fixture(t);
  for (const [content, expected, omitted] of [
    ["A\u0000\u202e😀", "A😀", 4],
    ["token=x", "token=[REDACTED]", 1],
    ['token="é😀"', "token=[REDACTED]", 8],
    ["sk-test", "[REDACTED]", 7],
  ] as const) {
    f.source.messages = [{ role: "user", content, createdAt: f.source.createdAt }];
    await f.store.save(f.source); const p = await f.preview();
    assert.equal(p.history.messages[0]?.content, expected);
    assert.equal(p.history.omittedTextBytes, omitted);
    assert.equal(p.history.omittedMessages, 0); assert.equal(p.history.truncatedMessages, 0);
  }
});

test("redaction and control removals compose once with truncation and whole-row omissions", async t => {
  const f = await fixture(t);
  const truncated = `token=x\u0000 ${"😀 ".repeat(2000)}`;
  f.source.messages = ["token=x\u0000", ...Array<string>(39).fill("ok"), truncated]
    .map(content => ({ role: "user", content, createdAt: f.source.createdAt }));
  await f.store.save(f.source); const p = await f.preview();
  assert.equal(p.history.omittedMessages, 1); assert.equal(p.history.truncatedMessages, 1);
  const retainedLast = p.history.messages.at(-1)!.content;
  // First row's x+NUL are consumed by redaction (2), plus its 16 transformed
  // bytes omitted as a row. Last row likewise removes 2, then its suffix once.
  const sanitizedLast = `token=[REDACTED] ${"😀 ".repeat(2000)}`;
  assert.equal(p.history.omittedTextBytes, 2 + 16 + 2 + Buffer.byteLength(sanitizedLast) - Buffer.byteLength(retainedLast));
});
