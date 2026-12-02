import assert from "node:assert/strict";
import { chmod, copyFile, link, mkdir, mkdtemp, readFile, realpath, rename, rm, symlink, writeFile } from "node:fs/promises";
import { readFileSync, writeFileSync } from "node:fs";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { createProviderRegistry } from "../../dist/provider/registry.js";
import { createLocalAgentModel } from "../../dist/provider/local.js";
import { createDragonsRuntime, type SendUserInput } from "../../dist/runtime.js";
import { createSessionStore } from "../../dist/session-store.js";
import { createSkillLearningService } from "../../dist/skill-learning.js";
import { SkillCurator } from "../../dist/skill-curator.js";
import { activateSkill } from "../../dist/skills.js";
import { SUBAGENT_TOOL_NAME } from "../../dist/subagents.js";
import { createPluginManagementService } from "../../dist/plugin-management.js";
import fs from "node:fs/promises";
import { syncBuiltinESMExports } from "node:module";

function gate() {
  let open!: () => void;
  const promise = new Promise<void>(r => { open = r; });
  return { promise, open };
}

async function secondOwner(f: { sessions: string; session: { id: string } }, action: string) {
  const { stdout } = await promisify(execFile)(process.execPath, [fileURLToPath(new URL("../fixtures/skill-learning-owner-worker.js", import.meta.url)), f.sessions, f.session.id, action]);
  return stdout;
}

async function fixture(options: { body?: string; budget?: number; enabled?: boolean; pluginCleanup?: () => Promise<void> } = {}) {
  const root = await realpath(await mkdtemp(join(tmpdir(), "runtime-learning-")));
  const skills = join(root, "skills"); const profile = join(root, "profile"); const sessions = join(root, "sessions");
  await mkdir(join(skills, "note"), { recursive: true });
  await writeFile(join(skills, "note", "SKILL.md"), `---\nname: Note\ndescription: Notes.\n---\n${options.body ?? "Be concise."}\n`);
  const refs = await activateSkill(skills, [], "note");
  let time = Date.parse("2026-11-25T00:00:00.000Z"); let tick = () => {}; let dispatch: () => Promise<Response | void> = async () => {};
  const service = () => createSkillLearningService({ profileDirectory: profile, workspaceDirectory: root,
    inventory: async () => refs.map(r => ({ scope: r.scope ?? "USER", id: r.id, digest: r.digest })), clock: () => { tick(); return time; } });
  const learning = service();
  const mutate = async (s: typeof learning, action: "enable" | "disable" | "reset") => {
    const status = await s.request({ action: "status" }); assert.ok(status.ok);
    const result = await s.request({ action, expected: status.status.pin, confirmed: true }); assert.ok(result.ok, JSON.stringify(result));
  };
  if (options.enabled !== false) await mutate(learning, "enable");
  const providers = createProviderRegistry([{ id: "fixture", label: "Fixture", defaultModel: "fixture", credentialRequirement: "none",
    capabilities: { streaming: true, toolCalls: true, toolResultContinuation: true, usageMetadata: false },
    createModel: () => createLocalAgentModel({ model: "fixture", baseUrl: "http://127.0.0.1:1234/v1", fetchImpl: async () => {
      const response = await dispatch(); if (response) return response;
      return new Response(`data: ${JSON.stringify({ id: "r", choices: [{ index: 0, delta: { content: "done" }, finish_reason: "stop" }] })}\n\ndata: [DONE]\n\n`, { headers: { "content-type": "text/event-stream" } });
    } }),
  }]);
  const store = createSessionStore(sessions, { providerIds: providers.ids() });
  const curator = new SkillCurator(join(root, "curator"));
  const plugins = createPluginManagementService(join(root, "plugin-profile"));
  const realPluginRun = plugins.run.bind(plugins);
  if (options.pluginCleanup) plugins.run = async (compose, signal) => {
    try { return await realPluginRun(compose, signal); }
    finally { await options.pluginCleanup!(); }
  };
  const runtime = await createDragonsRuntime({ workingDirectory: root, providerRegistry: providers, sessionStore: store,
    tools: [], memoryDirectory: join(root, "memory"), skillsDirectory: skills, skillLearning: learning, skillCurator: curator, profilePlugins: plugins,
    ...(options.budget === undefined ? {} : { contextBudgetChars: options.budget }),
  });
  const session = await runtime.createSession(); const current = await store.load(session.id); assert.ok(current);
  await store.save({ ...current, skills: refs });
  const path = join(sessions, `${session.id}.json`);
  const send = async (input: Partial<SendUserInput> = {}) => {
    const run = await runtime.sendUserInput({ sessionId: session.id, content: "first", skillLearning: true, ...input });
    const events: string[] = [];
    const drain = (async () => { for await (const event of run.events) {
      events.push(event.type);
      if (event.type === "approval_requested") runtime.resolveAuthorization({ runId: run.id, approvalId: event.approvalId, decision: "allow_once" });
    } })();
    return { run, events, done: run.result.finally(() => drain) };
  };
  const usage = async (s = learning) => { const r = await s.request({ action: "usage" }); assert.ok(r.ok && r.action === "usage"); return r; };
  return { root, profile, sessions, path, store, runtime, learning, service, session, curator, send, usage, mutate,
    setDispatch: (fn: () => Promise<Response | void>) => { dispatch = fn; }, setTick: (fn: () => void) => { tick = fn; }, advance: (n: number) => { time += n; },
    close: async () => { await runtime.dispose(); await learning.close(); await plugins.close(); await rm(root, { recursive: true, force: true }); } };
}

test("C2 terminal plugin composition cleanup failure leaves saved draft, not learning evidence", async () => {
  let reached = false;
  const f = await fixture({ pluginCleanup: async () => {
    assert.equal((await f.store.load(f.session.id))!.messages.at(-1)!.content, "done");
    reached = true;
    throw new Error("fixture plugin composition cleanup failure");
  } });
  try {
    const h = await f.send({ profilePlugins: true });
    await assert.rejects(h.done, /plugin composition cleanup failure/);
    assert.equal(h.events.filter(type => type === "run_failed").length, 1);
    assert.equal(h.events.includes("run_completed"), false);
    assert.equal(reached, true);
    assert.deepEqual((await f.usage()).entries, []);
    assert.equal((await f.store.load(f.session.id))?.skillLearning?.phase, "draft");
    assert.equal((await f.learning.retrySession(f.store, f.session.id)).status, "dropped");
  } finally { await f.close(); }
});

test("C2 terminal execution release failure leaves saved draft, not learning evidence", async () => {
  const f = await fixture(); let reached = false;
  const acquire = f.store.acquireExecution!.bind(f.store);
  f.store.acquireExecution = async id => {
    const release = await acquire(id);
    return async () => {
      assert.equal((await f.store.load(id))!.messages.at(-1)!.content, "done");
      await release(); reached = true;
      throw new Error("fixture execution release failure");
    };
  };
  try {
    const h = await f.send();
    await assert.rejects(h.done, /execution release failure/);
    assert.equal(h.events.filter(type => type === "run_failed").length, 1);
    assert.equal(h.events.includes("run_completed"), false);
    assert.equal(reached, true);
    assert.deepEqual((await f.usage()).entries, []);
    assert.equal((await f.store.load(f.session.id))?.skillLearning?.phase, "draft");
    assert.equal((await f.learning.retrySession(f.store, f.session.id)).status, "dropped");
  } finally { await f.close(); }
});

for (const cleanup of ["plugin", "execution"] as const) {
  for (const stop of ["cancel", "dispose", "close"] as const) {
    test(`C2 ${stop} while ${cleanup} cleanup waits leaves only draft`, async () => {
      const entered = gate(); const finish = gate();
      const wait = async () => { entered.open(); await finish.promise; };
      const f = await fixture(cleanup === "plugin" ? { pluginCleanup: wait } : {});
      if (cleanup === "execution") {
        const acquire = f.store.acquireExecution!.bind(f.store);
        f.store.acquireExecution = async id => { const release = await acquire(id); return async () => { await release(); await wait(); }; };
      }
      try {
        const h = await f.send({ profilePlugins: cleanup === "plugin" });
        const rejected = assert.rejects(h.done); await entered.promise;
        assert.equal((await f.store.load(f.session.id))?.skillLearning?.phase, "draft");
        assert.deepEqual((await f.usage()).entries, []);
        let closing: Promise<void> | undefined;
        if (stop === "cancel") assert.equal(f.runtime.cancelRun(h.run.id), true);
        else closing = stop === "dispose" ? f.runtime.dispose() : f.learning.close();
        finish.open(); await rejected; await closing;
        const restarted = f.service();
        try {
          assert.equal((await restarted.retrySession(f.store, f.session.id)).status, "dropped");
          assert.deepEqual((await f.usage(restarted)).entries, []);
          assert.equal(await secondOwner(f, "acquire"), "acquired", "owned reservation drained");
        } finally { await restarted.close(); }
      } finally { finish.open(); await f.close(); }
    });
  }
}

for (const action of ["none", "mutate", "replace", "reservation"] as const) {
  test(`C2 completion reservation excludes newer process and detects ${action}`, async () => {
    const entered = gate(); const finish = gate(); const f = await fixture();
    const acquire = f.store.acquireExecution!.bind(f.store);
    f.store.acquireExecution = async id => { const release = await acquire(id); return async () => { await release(); entered.open(); await finish.promise; }; };
    try {
      const h = await f.send(); await entered.promise;
      assert.equal(await secondOwner(f, "acquire"), "blocked", "original execution lock has already been removed");
      const reservation = join(f.sessions, `.${f.session.id}.learning-completion.lock`);
      if (action === "mutate" || action === "replace") await secondOwner(f, action);
      if (action === "reservation") {
        await rename(reservation, `${reservation}.old`);
        await writeFile(reservation, "replacement owner", { flag: "wx" });
      }
      finish.open(); assert.equal((await h.done).finalText, "done");
      if (action === "none") assert.equal((await f.usage()).entries[0]!.count, 1);
      else {
        assert.deepEqual((await f.usage()).entries, []);
        assert.equal((await f.learning.retrySession(f.store, f.session.id)).status, "dropped");
      }
      if (action === "reservation") assert.equal(await readFile(reservation, "utf8"), "replacement owner");
      else assert.equal(await secondOwner(f, "acquire"), "acquired");
    } finally { finish.open(); await f.close(); }
  });
}

for (const fault of ["rename-before", "rename-after", "directory-sync"] as const) {
  test(`C2 final marker ${fault} ambiguity preserves success but blocks recovery`, async t => {
    const f = await fixture(); let injected = false;
    const originalRename = fs.rename; const originalOpen = fs.open;
    if (fault !== "directory-sync") t.mock.method(fs, "rename", async (from: Parameters<typeof fs.rename>[0], to: Parameters<typeof fs.rename>[1]) => {
      if (String(to) === f.path && String(from).includes(".learning-session-")
        && JSON.parse(await readFile(from, "utf8")).skillLearning?.phase === "finalized") {
        injected = true;
        if (fault === "rename-after") await originalRename(from, to);
        throw new Error("fixture final marker rename failure");
      }
      return originalRename(from, to);
    });
    else t.mock.method(fs, "open", async (...args: Parameters<typeof fs.open>) => {
      const file = await originalOpen(...args);
      if (String(args[0]) === f.sessions && JSON.parse(await readFile(f.path, "utf8")).skillLearning?.phase === "finalized") {
        t.mock.method(file, "sync", async () => { injected = true; throw new Error("fixture final marker directory sync failure"); });
      }
      return file;
    });
    syncBuiltinESMExports();
    try {
      assert.equal((await (await f.send()).done).finalText, "done");
      assert.equal(injected, fault !== "directory-sync" || process.platform !== "win32");
      if (injected) {
        assert.deepEqual((await f.usage()).entries, []);
        const status = await f.learning.request({ action: "status" }); assert.ok(status.ok && status.status.dropped > 0);
        assert.equal((await f.learning.retrySession(f.store, f.session.id)).status, "dropped");
        assert.equal(await secondOwner(f, "acquire"), "blocked", "ambiguous publication reservation is not reclaimed");
        await f.learning.close(); const restarted = f.service();
        try { assert.equal((await restarted.retrySession(f.store, f.session.id)).status, "dropped"); }
        finally { await restarted.close(); }
      }
    } finally { t.mock.restoreAll(); syncBuiltinESMExports(); await f.close(); }
  });
}

for (const stop of ["failure", "cancel"] as const) {
  test(`C2 marker staging sync ${stop} cannot publish eligibility`, async t => {
    const f = await fixture(); const entered = gate(); const finish = gate();
    const original = fs.open; let injected = false;
    t.mock.method(fs, "open", async (...args: Parameters<typeof fs.open>) => {
      const file = await original(...args);
      if (String(args[0]).includes(".learning-session-")) {
        const sync = file.sync.bind(file);
        t.mock.method(file, "sync", async () => {
          if (JSON.parse(await readFile(args[0], "utf8")).skillLearning?.phase === "finalized") {
            injected = true; entered.open(); await finish.promise;
            if (stop === "failure") throw new Error("fixture marker staging fsync failure");
          }
          return sync();
        });
      }
      return file;
    });
    syncBuiltinESMExports();
    try {
      const h = await f.send(); await entered.promise;
      const rejected = stop === "cancel" ? assert.rejects(h.done) : undefined;
      if (stop === "cancel") assert.equal(f.runtime.cancelRun(h.run.id), true);
      finish.open();
      if (rejected) await rejected; else assert.equal((await h.done).finalText, "done");
      assert.equal(injected, true);
      assert.equal((await f.store.load(f.session.id))?.skillLearning?.phase, "draft");
      assert.deepEqual((await f.usage()).entries, []);
      assert.equal((await f.learning.retrySession(f.store, f.session.id)).status, "dropped");
      assert.equal(await secondOwner(f, "acquire"), "acquired");
    } finally { finish.open(); t.mock.restoreAll(); syncBuiltinESMExports(); await f.close(); }
  });
}

test("C2 marker publication cutoff rejects late cancellation and dispose cannot retroactively fail it", async t => {
  const f = await fixture(); const entered = gate(); const finish = gate();
  const original = fs.rename;
  t.mock.method(fs, "rename", async (from: Parameters<typeof fs.rename>[0], to: Parameters<typeof fs.rename>[1]) => {
    if (String(to) === f.path && String(from).includes(".learning-session-")
      && JSON.parse(await readFile(from, "utf8")).skillLearning?.phase === "finalized") {
      entered.open(); await finish.promise;
    }
    return original(from, to);
  });
  syncBuiltinESMExports();
  try {
    const h = await f.send(); await entered.promise;
    assert.equal(f.runtime.cancelRun(h.run.id), false);
    const closing = f.runtime.dispose(); finish.open();
    assert.equal((await h.done).finalText, "done"); await closing;
    assert.equal((await f.store.load(f.session.id))?.skillLearning?.phase, "finalized");
    assert.equal((await f.learning.retrySession(f.store, f.session.id)).status, "recorded");
  } finally { finish.open(); t.mock.restoreAll(); syncBuiltinESMExports(); await f.close(); }
});

for (const state of ["cleanup-gap", "marker-publish", "ambiguous-marker"] as const) {
  for (const action of ["delete", "cli-delete"] as const) {
    test(`C3 second-process ${action} refuses ${state} reservation without deletion/resurrection`, async t => {
      const entered = gate(); const finish = gate(); const f = await fixture();
      if (state === "cleanup-gap") {
        const acquire = f.store.acquireExecution!.bind(f.store);
        f.store.acquireExecution = async id => { const release = await acquire(id); return async () => { await release(); entered.open(); await finish.promise; }; };
      } else {
        const original = fs.rename;
        t.mock.method(fs, "rename", async (from: Parameters<typeof fs.rename>[0], to: Parameters<typeof fs.rename>[1]) => {
          if (String(to) === f.path && String(from).includes(".learning-session-")
            && JSON.parse(await readFile(from, "utf8")).skillLearning?.phase === "finalized") {
            entered.open(); await finish.promise;
            await original(from, to);
            if (state === "ambiguous-marker") throw new Error("fixture ambiguous publication");
            return;
          }
          return original(from, to);
        });
        syncBuiltinESMExports();
      }
      try {
        const h = await f.send(); void h.done.catch(() => {}); await entered.promise;
        if (state === "ambiguous-marker") { finish.open(); await h.done; }
        const before = await readFile(f.path, "utf8");
        const response = await secondOwner(f, action);
        const afterDelete = await readFile(f.path, "utf8").catch(() => undefined);
        finish.open(); await h.done;
        const afterCompletion = await readFile(f.path, "utf8").catch(() => undefined);
        assert.equal(afterDelete, before, `deletion must not succeed before a later rename; response=${response}, resurrected=${afterDelete === undefined && afterCompletion !== undefined}`);
        if (action === "delete") assert.equal(response, "blocked");
        else {
          const reply = JSON.parse(response); assert.equal(reply.ok, false);
          assert.doesNotMatch(reply.output, /Deleted session:/); assert.match(reply.error, /delete|busy/i);
        }
        assert.ok(afterCompletion);
        if (state === "ambiguous-marker") {
          assert.equal(afterCompletion, before);
          assert.equal((await f.learning.retrySession(f.store, f.session.id)).status, "dropped");
          assert.equal(await secondOwner(f, "delete"), "blocked");
        } else {
          assert.equal(JSON.parse(afterCompletion).skillLearning.phase, "finalized");
          assert.equal((await f.usage()).entries[0]!.count, 1);
          if (action === "delete") assert.equal(await secondOwner(f, action), "deleted");
          else {
            const reply = JSON.parse(await secondOwner(f, action)); assert.equal(reply.ok, true); assert.match(reply.output, /Deleted session:/);
          }
          await f.runtime.dispose();
          assert.equal((await f.learning.retrySession(f.store, f.session.id)).status, "dropped");
          await assert.rejects(readFile(f.path), { code: "ENOENT" });
        }
      } finally { finish.open(); t.mock.restoreAll(); syncBuiltinESMExports(); await f.close(); }
    });
  }
}

test("real builtin runtime finalizes saved session, records exact original commit and restart retry dedupes", async () => {
  const f = await fixture();
  try {
    assert.equal((await (await f.send()).done).finalText, "done");
    const saved = await f.store.load(f.session.id); assert.equal(saved?.skillLearning?.phase, "finalized");
    const metadata = saved!.skillLearning!;
    const evidence = JSON.parse(await readFile(join(f.profile, "skill-learning.json"), "utf8"));
    assert.equal(evidence.observations.length, 1); assert.equal(evidence.observations[0].commitId, metadata.commitId);
    assert.equal(evidence.observations[0].committedAt, metadata.committedAt); assert.equal(metadata.targets[0]!.id, "note");
    assert.deepEqual(await f.curator.usage(), []);
    await f.learning.close(); f.advance(86_400_000);
    const restarted = f.service();
    try { assert.equal((await restarted.retrySession(createSessionStore(f.sessions, { providerIds: ["fixture"] }), f.session.id)).status, "duplicate"); assert.equal((await f.usage(restarted)).entries[0]!.count, 1); }
    finally { await restarted.close(); }
  } finally { await f.close(); }
});

test("body and final advisory truncation exclude incomplete context from actual runtime recording", async () => {
  for (const options of [{ body: "x".repeat(12_001) }, { body: "x".repeat(4000), budget: 1024 }]) {
    const f = await fixture(options);
    try { await (await f.send()).done; assert.deepEqual((await f.usage()).entries, []); assert.equal((await f.store.load(f.session.id))?.skillLearning, undefined); }
    finally { await f.close(); }
  }
});

test("service injection alone, read-only and no-tools do not grant learning admission", async () => {
  const f = await fixture();
  try {
    for (const input of [{ skillLearning: false }, { readOnly: true }, { noTools: true }]) await (await f.send(input)).done;
    assert.deepEqual((await f.usage()).entries, []); assert.equal((await f.store.load(f.session.id))?.skillLearning, undefined);
  } finally { await f.close(); }
});

test("cancel after conversation save leaves draft that genuine restart cannot resurrect", async () => {
  const f = await fixture();
  try {
    let runId = ""; let cancelled = false;
    f.setTick(() => {
      const saved = JSON.parse(readFileSync(f.path, "utf8"));
      if (!cancelled && saved.skillLearning?.phase === "draft") { cancelled = true; assert.equal(f.runtime.cancelRun(runId), true); }
    });
    const handle = await f.send(); runId = handle.run.id;
    await assert.rejects(handle.done); assert.equal(cancelled, true); f.setTick(() => {});
    assert.equal((await f.store.load(f.session.id))?.skillLearning?.phase, "draft");
    await f.learning.close(); const restarted = f.service();
    try { assert.equal((await restarted.retrySession(f.store, f.session.id)).status, "dropped"); assert.deepEqual((await f.usage(restarted)).entries, []); }
    finally { await restarted.close(); }
  } finally { await f.close(); }
});

test("failed provider and failure to save conversation produce no retry eligibility", async () => {
  for (const mode of ["provider", "save"] as const) {
    const f = await fixture();
    try {
      f.setDispatch(async () => { if (mode === "provider") throw new Error("fixture failure"); await rm(f.path); });
      await assert.rejects((await f.send()).done);
      assert.deepEqual((await f.usage()).entries, []); assert.equal((await f.learning.retrySession(f.store, f.session.id)).status, "dropped");
    } finally { await f.close(); }
  }
});

test("authenticated retry rejects altered body/metadata, copied store/session, other profile/workspace, epoch and expiry", async () => {
  const f = await fixture();
  try {
    await (await f.send()).done;
    const original = await readFile(f.path, "utf8"); const saved = JSON.parse(original);
    for (const alter of [(s: typeof saved) => { s.skillLearning.targets[0].digest = "f".repeat(64); }, (s: typeof saved) => { s.messages[0].content = "tampered"; }, (s: typeof saved) => { s.skillLearning.phase = "draft"; }]) {
      const changed = JSON.parse(original); alter(changed); await writeFile(f.path, JSON.stringify(changed));
      assert.equal((await f.learning.retrySession(f.store, f.session.id)).status, "dropped");
    }
    await writeFile(f.path, original);
    const copiedDir = join(f.root, "copied"); await mkdir(copiedDir); await copyFile(f.path, join(copiedDir, `${f.session.id}.json`));
    assert.equal((await f.learning.retrySession(createSessionStore(copiedDir, { providerIds: ["fixture"] }), f.session.id)).status, "dropped");
    const other = await f.store.create({ workingDirectory: f.root, provider: "fixture", model: "fixture" });
    await f.store.save({ ...other, skillLearning: { ...saved.skillLearning, sessionId: other.id } });
    assert.equal((await f.learning.retrySession(f.store, other.id)).status, "dropped");
    const otherService = createSkillLearningService({ profileDirectory: join(f.root, "other-profile"), workspaceDirectory: f.root, inventory: async () => [] });
    try { await f.mutate(otherService, "enable"); assert.equal((await otherService.retrySession(f.store, f.session.id)).status, "dropped"); } finally { await otherService.close(); }
    const wrongWorkspace = createSkillLearningService({ profileDirectory: f.profile, workspaceDirectory: copiedDir, inventory: async () => [] });
    try { assert.equal((await wrongWorkspace.retrySession(f.store, f.session.id)).status, "dropped"); } finally { await wrongWorkspace.close(); }
    await f.mutate(f.learning, "disable"); await f.mutate(f.learning, "enable");
    assert.equal((await f.learning.retrySession(f.store, f.session.id)).status, "dropped");
    f.advance(30 * 86_400_000); assert.equal((await f.learning.retrySession(f.store, f.session.id)).status, "dropped");
    assert.equal((await f.usage()).entries[0]!.count, 1);
  } finally { await f.close(); }
});

test("learning identity read failure after a durable conversation save drops evidence, not the turn", async t => {
  const f = await fixture(); let injected = false;
  const original = fs.open;
  t.mock.method(fs, "open", async (...args: Parameters<typeof fs.open>) => {
    if (!injected && String(args[0]) === f.path && JSON.parse(readFileSync(f.path, "utf8")).skillLearning?.phase === "draft") {
      injected = true;
      throw new Error("fixture learning identity read failed");
    }
    return original(...args);
  });
  syncBuiltinESMExports();
  try {
    const turn = await f.send();
    assert.equal((await turn.done).finalText, "done");
    assert.equal(injected, true);
    assert.ok(turn.events.includes("run_completed"));
    const saved = await f.store.load(f.session.id);
    assert.equal(saved?.messages.at(-1)?.content, "done");
    assert.equal(saved?.skillLearning?.phase, "draft");
    const usage = await f.usage();
    assert.deepEqual(usage.entries, []);
    assert.equal(usage.status.lastError, "IO_ERROR");
    assert.equal(await secondOwner(f, "acquire"), "acquired");
    assert.equal((await f.learning.retrySession(f.store, f.session.id)).status, "dropped");
  } finally { t.mock.restoreAll(); syncBuiltinESMExports(); await f.close(); }
});

test("recording failure preserves success and fresh-process retry records original commit once", async () => {
  const f = await fixture();
  try {
    let blocked = false; const lock = join(f.profile, ".skill-learning.lock");
    f.setTick(() => {
      const saved = JSON.parse(readFileSync(f.path, "utf8"));
      if (!blocked && saved.skillLearning?.phase === "finalized") { writeFileSync(lock, "fixture-owned contention", { flag: "wx", mode: 0o600 }); blocked = true; }
    });
    assert.equal((await (await f.send()).done).finalText, "done"); assert.equal(blocked, true); f.setTick(() => {});
    const saved = (await f.store.load(f.session.id))!.skillLearning!;
    assert.equal(saved.phase, "finalized"); assert.deepEqual((await f.usage()).entries, []);
    const status = await f.learning.request({ action: "status" }); assert.ok(status.ok); assert.ok(status.status.dropped > 0);
    await rm(lock); await f.learning.close();
    const retry = async () => {
      const { stdout } = await promisify(execFile)(process.execPath, [fileURLToPath(new URL("../fixtures/skill-learning-retry-worker.js", import.meta.url)), f.root, f.session.id, String(Date.parse(saved.committedAt) + 86_400_000)]);
      return JSON.parse(stdout);
    };
    assert.equal((await retry()).status, "recorded"); assert.equal((await retry()).status, "duplicate");
    const evidence = JSON.parse(await readFile(join(f.profile, "skill-learning.json"), "utf8"));
    assert.equal(evidence.observations.length, 1); assert.equal(evidence.observations[0].commitId, saved.commitId);
    assert.equal(evidence.observations[0].committedAt, saved.committedAt);
  } finally { await f.close(); }
});

test("disable-reenable during dispatch revokes admitted epoch without failing saved conversation", async () => {
  const f = await fixture();
  try {
    f.setDispatch(async () => { await f.mutate(f.learning, "disable"); await f.mutate(f.learning, "enable"); });
    assert.equal((await (await f.send()).done).finalText, "done");
    assert.equal((await f.store.load(f.session.id))?.skillLearning?.phase, "draft");
    assert.equal((await f.learning.retrySession(f.store, f.session.id)).status, "dropped"); assert.deepEqual((await f.usage()).entries, []);
  } finally { await f.close(); }
});

test("service close aborts pending admitted execution and drains it without publishing a receipt", async () => {
  const f = await fixture();
  try {
    let release!: () => void; let entered!: () => void;
    const gate = new Promise<void>(r => { release = r; }); const ready = new Promise<void>(r => { entered = r; });
    f.setDispatch(async () => { entered(); await gate; });
    const handle = await f.send(); const rejected = assert.rejects(handle.done); await ready;
    const closing = f.learning.close(); release(); await rejected; await closing;
    assert.equal((await f.store.load(f.session.id))?.skillLearning, undefined);
    const restarted = f.service(); try { assert.deepEqual((await f.usage(restarted)).entries, []); } finally { await restarted.close(); }
  } finally { await f.close(); }
});

test("retry rejects custom store identities, linked sessions, salt reset and expired original receipts", async () => {
  const f = await fixture();
  try {
    await (await f.send()).done;
    assert.equal((await f.learning.retrySession({ ...f.store }, f.session.id)).status, "dropped");
    const backup = join(f.root, "session-backup.json"); await rename(f.path, backup);
    try {
      await symlink(backup, f.path); assert.equal((await f.learning.retrySession(f.store, f.session.id)).status, "dropped"); await rm(f.path);
      await link(backup, f.path); assert.equal((await f.learning.retrySession(f.store, f.session.id)).status, "dropped"); await rm(f.path);
    } finally { await rm(f.path, { force: true }); await rename(backup, f.path); }
    f.advance(30 * 86_400_000); assert.equal((await f.learning.retrySession(f.store, f.session.id)).status, "dropped");
    f.advance(-30 * 86_400_000); assert.equal((await f.learning.retrySession(f.store, f.session.id)).status, "duplicate");
    await f.mutate(f.learning, "reset"); await f.mutate(f.learning, "enable");
    assert.equal((await f.learning.retrySession(f.store, f.session.id)).status, "dropped"); assert.deepEqual((await f.usage()).entries, []);
  } finally { await f.close(); }
});

test("a run cannot convert an expired admission into a newly dated receipt", async () => {
  const f = await fixture();
  try {
    f.setDispatch(async () => { f.advance(30 * 86_400_000); }); await (await f.send()).done;
    assert.equal((await f.store.load(f.session.id))?.skillLearning, undefined); assert.deepEqual((await f.usage()).entries, []);
  } finally { await f.close(); }
});

test("actual delegated child does not inherit learning admission", async () => {
  const f = await fixture();
  try {
    let calls = 0;
    f.setDispatch(async () => {
      if (++calls !== 1) return;
      return new Response(`data: ${JSON.stringify({ id: "r", choices: [{ index: 0, delta: { tool_calls: [{ index: 0, id: "child", type: "function", function: { name: SUBAGENT_TOOL_NAME, arguments: JSON.stringify({ task: "Inspect a note" }) } }] }, finish_reason: "tool_calls" }] })}\n\ndata: [DONE]\n\n`, { headers: { "content-type": "text/event-stream" } });
    });
    await (await f.send()).done; assert.equal(calls, 3); assert.equal((await f.usage()).entries[0]!.count, 1);
    const evidence = JSON.parse(await readFile(join(f.profile, "skill-learning.json"), "utf8")); assert.equal(evidence.dedupe.length, 1);
  } finally { await f.close(); }
});

test("default off leaves no profile and broad control permissions cannot authorize persisted receipt", async () => {
  const f = await fixture({ enabled: false });
  try {
    await (await f.send()).done; await assert.rejects(readFile(join(f.profile, "skill-learning-control.json")), { code: "ENOENT" });
    await f.mutate(f.learning, "enable"); await (await f.send()).done;
    if (process.platform !== "win32") { await chmod(join(f.profile, "skill-learning-control.json"), 0o644); assert.equal((await f.learning.retrySession(f.store, f.session.id)).status, "dropped"); }
  } finally { await f.close(); }
});
