import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { link, lstat, mkdir, mkdtemp, readFile, readdir, rm, symlink, unlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { createPluginManagementService, type PluginManagementService } from "../../dist/plugin-management.js";
import { ReviewedPluginCatalog } from "../../dist/plugin-catalog.js";
import { PluginRegistry } from "../../dist/plugins.js";
import { runAgent, type AgentModel } from "../../dist/agent.js";
import type { PluginManagementMutation, PluginManagementResult, PluginManagementTarget } from "../../dist/plugin-management-contracts.js";

const list = { action: "list", scope: "PROFILE", source: "bundled" } as const;
const withProfile = async (fn: (profile: string, service: PluginManagementService) => Promise<void>): Promise<void> => {
  const root = await mkdtemp(join(tmpdir(), "dragons-plugins-"));
  const profile = join(root, "profile");
  const service = createPluginManagementService(profile);
  try { await fn(profile, service); } finally { await service.close(); await rm(root, { recursive: true, force: true }); }
};
async function inventory(service: PluginManagementService) {
  const result = await service.request(list);
  assert.ok(result.ok && result.action === "list", JSON.stringify(result));
  return result;
}
async function consent(service: PluginManagementService, action: PluginManagementMutation["action"], version = "1.0.0"): Promise<PluginManagementMutation> {
  const state = await inventory(service);
  const row = state.entries.find((entry) => entry.target.version === version)!;
  return { action, scope: "PROFILE", confirmed: true, target: row.target,
    expectedInstalled: action === "install" ? null : row.installed.state === "installed_unchanged" ? row.installed.revision : row.target,
    expectedEnabled: row.enablement.state === "enabled" || row.enablement.state === "invalidated" ? row.enablement.target : null,
    expectedEnablementRevision: state.enablementRevision } as PluginManagementMutation;
}
async function mutate(service: PluginManagementService, action: PluginManagementMutation["action"], version = "1.0.0") {
  const result = await service.request(await consent(service, action, version));
  assert.ok(result.ok && result.action !== "list" && result.action !== "show", JSON.stringify(result));
  return result;
}
function failure(result: PluginManagementResult | Awaited<ReturnType<PluginManagementService["snapshot"]>>, code: string) {
  assert.deepEqual(result, { ok: false, error: { code } });
}
function gate() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => { resolve = done; });
  return { promise, resolve };
}

test("READ/show/UI and empty snapshots never create a missing profile; management never invokes factories", async (t) => {
  await withProfile(async (profile, service) => {
    const tools = t.mock.method(PluginRegistry.prototype, "tools");
    const state = await inventory(service);
    assert.equal(state.enablementRevision, null);
    assert.equal(state.entries.length, 2);
    for (const row of state.entries) {
      assert.deepEqual(row.installed, { state: "not_installed" });
      const shown = await service.request({ ...list, action: "show", id: row.target.id, version: row.target.version });
      assert.ok(shown.ok && shown.action === "show");
    }
    const empty = await service.snapshot();
    assert.ok(empty.ok); assert.deepEqual(empty.snapshot.tools, []);
    const absentAbort = new AbortController();
    failure(await service.snapshot(absentAbort.signal, async () => { absentAbort.abort(); }), "CANCELLED");
    await assert.rejects(lstat(profile), { code: "ENOENT" });
    const request = await consent(service, "install", "1.1.0");
    failure(await service.request({ ...request, confirmed: false }), "CONFIRMATION_REQUIRED");
    await assert.rejects(lstat(profile), { code: "ENOENT" });
    await mutate(service, "install", "1.1.0");
    const installed = await inventory(service);
    for (const row of installed.entries) {
      assert.deepEqual(row.enablement, { state: "disabled" });
      assert.equal(row.ui.state, "visible");
      if (row.ui.state === "visible") {
        assert.deepEqual(row.ui.contribution.appearance, { state: "unsupported", reason: "ACCENT_NOT_SUPPORTED" });
        assert.deepEqual(row.ui.contribution.layout, { state: "supported", preset: "default" });
      }
    }
    await mutate(service, "enable", "1.1.0");
    assert.equal(tools.mock.callCount(), 0);
    assert.equal((await lstat(join(profile, "plugin-enablement.json"))).mode & 0o777, 0o600);
  });
});

test("install != enabled; frozen per-run snapshots preserve EXECUTE approval and update/disable/remove survive restart", async () => {
  await withProfile(async (profile, service) => {
    await mutate(service, "install");
    const disabled = await service.snapshot(); assert.ok(disabled.ok); assert.equal(disabled.snapshot.tools.length, 0);
    await mutate(service, "enable");
    const active = await service.snapshot(); assert.ok(active.ok);
    assert.equal(active.snapshot.tools[0]?.operation, "EXECUTE");
    assert.ok(Object.isFrozen(active.snapshot.tools)); assert.ok(Object.isFrozen(active.snapshot.tools[0]));
    assert.equal(active.snapshot.tools[0]?.name, "plugin_hello_greet");
    let approvals = 0;
    const model: AgentModel = { async respond(input) {
      if (input.toolOutputs.length) return { responseId: "done", text: "done", toolCalls: [] };
      return { responseId: "g", text: "", toolCalls: [{ callId: "g", name: "plugin_hello_greet", arguments: '{"name":"Ada"}' }] };
    } };
    await runAgent({ task: "greet", model, tools: [...active.snapshot.tools], authorize(request) {
      approvals++; assert.equal(request.operation, "EXECUTE"); return false;
    } });
    assert.equal(approvals, 1);
    const updated = await mutate(service, "update", "1.1.0"); assert.equal(updated.currentEnabled, null);
    const second = createPluginManagementService(profile);
    try {
      const snapshot = await second.snapshot(); assert.ok(snapshot.ok); assert.equal(snapshot.snapshot.tools.length, 0);
      assert.equal(active.snapshot.tools.length, 1); // No in-flight registry replacement.
      await mutate(second, "enable", "1.1.0"); await mutate(second, "disable", "1.1.0");
    } finally { await second.close(); }
    const third = createPluginManagementService(profile);
    try {
      const snapshot = await third.snapshot(); assert.ok(snapshot.ok); assert.equal(snapshot.snapshot.tools.length, 0);
      await mutate(third, "enable", "1.1.0"); await mutate(third, "remove", "1.1.0");
      const after = await inventory(third); assert.equal(after.entries[0]?.installed.state, "not_installed");
      assert.notEqual(after.enablementRevision, null);
      const removed = await third.snapshot(); assert.ok(removed.ok); assert.equal(removed.snapshot.tools.length, 0);
    } finally { await third.close(); }
    const other = createPluginManagementService(join(profile, "other-profile"));
    try { const isolated = await other.snapshot(); assert.ok(isolated.ok); assert.equal(isolated.snapshot.tools.length, 0); }
    finally { await other.close(); }
  });
});

test("fresh profile-wide generations reject stale consent, ABA and legacy bypass", async () => {
  await withProfile(async (profile, service) => {
    const oldInstall = await consent(service, "install");
    const first = await mutate(service, "install");
    const oldEnable = await consent(service, "enable");
    await mutate(service, "enable"); await mutate(service, "disable");
    failure(await service.request(oldEnable), "CONFLICT");
    await new ReviewedPluginCatalog(join(profile, "plugins")).remove("hello");
    failure(await service.request(oldInstall), "CONFLICT");
    const fresh = await mutate(service, "install"); assert.notEqual(first.enablementRevision, fresh.enablementRevision);
    failure(await service.request(oldEnable), "CONFLICT");
    await mutate(service, "enable");
    await new ReviewedPluginCatalog(join(profile, "plugins")).update("hello", "1.1.0");
    const state = await inventory(service); assert.deepEqual(state.entries[0]?.enablement, { state: "disabled" });
    assert.notEqual(state.enablementRevision, fresh.enablementRevision);
  });
});

test("tampered/missing/foreign installed metadata remains visible but cannot activate or be overwritten", async () => {
  await withProfile(async (profile, service) => {
    await mutate(service, "install"); await mutate(service, "enable");
    const request = await consent(service, "update", "1.1.0");
    const file = join(profile, "plugins", "hello", "plugin.json");
    const bytes = await readFile(file);
    for (const content of [Buffer.from(bytes.toString().replace("Reviewed Hello", "Unreviewed")), Buffer.from("broken")]) {
      await writeFile(file, content);
      const state = await inventory(service);
      assert.notEqual(state.entries[0]?.installed.state, "not_installed");
      assert.equal(state.entries[0]?.enablement.state, "invalidated"); assert.equal(state.entries[0]?.ui.state, "none");
      assert.equal((await service.snapshot()).ok, false);
      assert.equal((await service.request(request)).ok, false); assert.deepEqual(await readFile(file), content);
    }
    await unlink(file);
    const missing = await inventory(service); assert.deepEqual(missing.entries[0]?.installed, { state: "unavailable", reason: "CORRUPT_INSTALLATION" });
    await writeFile(file, bytes); await writeFile(join(profile, "plugins", "hello", "keep"), "user data");
    failure(await service.request(request), "MODIFIED_INSTALLATION");
    assert.equal(await readFile(join(profile, "plugins", "hello", "keep"), "utf8"), "user data");
  });
});

test("corrupt/unknown-version/oversized/linked enablement is never treated as absent or reset", async () => {
  await withProfile(async (profile, service) => {
    await mutate(service, "install");
    const request = await consent(service, "enable"); const file = join(profile, "plugin-enablement.json");
    const original = await readFile(file);
    for (const bytes of ["broken", "x".repeat(16_385), JSON.stringify({ version: 2, revision: randomUUID(), enabled: [] }),
      JSON.stringify({ version: 1, revision: null, enabled: [] })]) {
      await writeFile(file, bytes);
      failure(await service.request(list), "CORRUPT_ENABLEMENT"); failure(await service.snapshot(), "CORRUPT_ENABLEMENT");
      failure(await service.request(request), "CORRUPT_ENABLEMENT"); assert.equal(await readFile(file, "utf8"), bytes);
    }
    await writeFile(file, original);
    const outside = join(profile, "outside"); await writeFile(outside, original); await unlink(file);
    await link(outside, file); failure(await service.request(request), "CORRUPT_ENABLEMENT"); await unlink(file);
    await symlink(outside, file); failure(await service.request(request), "CORRUPT_ENABLEMENT");
    assert.deepEqual(await readFile(outside), original);
  });
});

test("unknown stored factory/pin fails closed and inventory reads never construct a factory", async () => {
  await withProfile(async (profile, service) => {
    await mutate(service, "install");
    const state = await inventory(service); const target = state.entries[0]!.target;
    await writeFile(join(profile, "plugin-enablement.json"), JSON.stringify({ version: 1, revision: randomUUID(), enabled: [{ ...target, id: "unknown" }] }));
    failure(await service.snapshot(), "FACTORY_UNAVAILABLE");
    const wrong: PluginManagementTarget = { ...target, sha256: "0".repeat(64) };
    await writeFile(join(profile, "plugin-enablement.json"), JSON.stringify({ version: 1, revision: randomUUID(), enabled: [wrong] }));
    const invalid = await inventory(service); assert.equal(invalid.entries[0]?.enablement.state, "invalidated");
    failure(await service.snapshot(), "FACTORY_UNAVAILABLE");
  });
});

test("same service, independent service, SDK and separate process share BUSY; lock not stolen", async () => {
  await withProfile(async (profile, service) => {
    const request = await consent(service, "install"); const entered = gate(); const release = gate();
    const pending = service.request(request, undefined, async () => { entered.resolve(); await release.promise; });
    await entered.promise;
    const second = createPluginManagementService(profile);
    try {
      failure(await service.request(list), "BUSY"); failure(await second.request(request), "BUSY"); failure(await second.snapshot(), "BUSY");
      await assert.rejects(new ReviewedPluginCatalog(join(profile, "plugins")).install("hello", "1.0.0"), /Storage is busy/);
      const moduleUrl = new URL("../../dist/plugin-management.js", import.meta.url).href;
      const child = await promisify(execFile)(process.execPath, ["--input-type=module", "-e",
        `const {createPluginManagementService}=await import(${JSON.stringify(moduleUrl)}); const s=createPluginManagementService(process.argv[1]); console.log(JSON.stringify(await s.request(JSON.parse(process.argv[2])))); await s.close();`, profile, JSON.stringify(request)]);
      failure(JSON.parse(child.stdout) as PluginManagementResult, "BUSY");
    } finally { release.resolve(); await second.close(); }
    assert.equal((await pending).ok, true);
    await writeFile(join(profile, ".plugins.lock"), "abandoned");
    failure(await service.snapshot(), "BUSY"); assert.equal(await readFile(join(profile, ".plugins.lock"), "utf8"), "abandoned");
  });
});

test("precommit cancellation/close drains admission and revalidates external edits", async () => {
  await withProfile(async (profile, service) => {
    const request = await consent(service, "install"); const abort = new AbortController(); abort.abort();
    failure(await service.request(request, abort.signal), "CANCELLED"); await assert.rejects(lstat(profile), { code: "ENOENT" });
    const entered = gate(); const release = gate();
    const pending = service.request(request, undefined, async () => { entered.resolve(); await release.promise; });
    await entered.promise;
    let closed = false; const closing = service.close().then(() => { closed = true; });
    failure(await service.request(list), "CLOSED"); await Promise.resolve(); assert.equal(closed, false);
    release.resolve(); failure(await pending, "CANCELLED"); await closing;
    await assert.rejects(lstat(join(profile, "plugin-enablement.json")), { code: "ENOENT" });
    assert.deepEqual(await readdir(profile), []);
    const next = createPluginManagementService(profile);
    try {
      await mutate(next, "install"); const enable = await consent(next, "enable");
      failure(await next.request(enable, undefined, async () => { await writeFile(join(profile, "plugins", "hello", "plugin.json"), "tamper"); }), "CORRUPT_INSTALLATION");
      const state = JSON.parse(await readFile(join(profile, "plugin-enablement.json"), "utf8")) as { enabled: unknown[] };
      assert.deepEqual(state.enabled, []);
    } finally { await next.close(); }
  });
});

test("partial update/removal revokes durably first; cancellation after commit cannot report rollback", async () => {
  await withProfile(async (profile, service) => {
    await mutate(service, "install"); await mutate(service, "enable");
    class FailingCatalog extends ReviewedPluginCatalog {
      protected override async commitInstallation(): Promise<void> { throw new Error("injected installation failure"); }
    }
    const request = await consent(service, "update", "1.1.0");
    await assert.rejects(new FailingCatalog(join(profile, "plugins")).request(request), { code: "UNAVAILABLE" });
    const state = await inventory(service);
    assert.equal(state.entries[0]?.installed.state, "installed_unchanged"); assert.deepEqual(state.entries[0]?.enablement, { state: "disabled" });
    assert.notEqual(state.enablementRevision, request.expectedEnablementRevision);
    const restart = createPluginManagementService(profile);
    try { const snapshot = await restart.snapshot(); assert.ok(snapshot.ok); assert.equal(snapshot.snapshot.tools.length, 0); }
    finally { await restart.close(); }
    await mutate(service, "enable"); const removal = await consent(service, "remove");
    await assert.rejects(new FailingCatalog(join(profile, "plugins")).request(removal), { code: "UNAVAILABLE" });
    assert.deepEqual((await inventory(service)).entries[0]?.enablement, { state: "disabled" });
    const abort = new AbortController();
    class CommittingCatalog extends ReviewedPluginCatalog {
      protected override async commitInstallation(input: PluginManagementMutation, bytes: Buffer): Promise<void> {
        abort.abort(); await super.commitInstallation(input, bytes);
      }
    }
    const result = await new CommittingCatalog(join(profile, "plugins")).request(await consent(service, "update", "1.1.0"), abort.signal);
    assert.equal(result.ok, true);
  });
});

test("snapshot admission is cancellable, drained, and rechecks files before factory construction", async (t) => {
  await withProfile(async (profile, service) => {
    await mutate(service, "install"); await mutate(service, "enable");
    const tools = t.mock.method(PluginRegistry.prototype, "tools");
    const controller = new AbortController();
    failure(await service.snapshot(controller.signal, async () => { controller.abort(); }), "CANCELLED");
    assert.equal(tools.mock.callCount(), 0);
    const file = join(profile, "plugins", "hello", "plugin.json"); const original = await readFile(file);
    failure(await service.snapshot(undefined, async () => { await writeFile(file, "damaged"); }), "CORRUPT_INSTALLATION");
    assert.equal(tools.mock.callCount(), 0); await writeFile(file, original);
    const entered = gate(); const release = gate();
    const snapshot = service.snapshot(undefined, async () => { entered.resolve(); await release.promise; });
    await entered.promise; const closing = service.close();
    failure(await service.snapshot(), "CLOSED"); release.resolve(); failure(await snapshot, "CANCELLED");
    await closing; assert.equal(tools.mock.callCount(), 0);
  });
});

test("linked profile/root and missing manifest fail closed without writes outside profile", async () => {
  await withProfile(async (profile, service) => {
    const outside = join(profile, "..", "outside"); await mkdir(outside); await symlink(outside, profile, "dir");
    failure(await service.request(list), "UNAVAILABLE"); assert.deepEqual(await readdir(outside), []);
    await unlink(profile); await mkdir(profile); await symlink(outside, join(profile, "plugins"), "dir");
    failure(await service.request(list), "UNAVAILABLE"); assert.deepEqual(await readdir(outside), []);
  });
});
