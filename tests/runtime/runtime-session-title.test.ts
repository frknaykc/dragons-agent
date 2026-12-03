import assert from "node:assert/strict";
import { mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import type { AgentModel } from "../../dist/agent.js";
import { createDesktopSessionService } from "../../dist/desktop/session-service.js";
import { createProviderRegistry } from "../../dist/provider/registry.js";
import { createDragonsRuntime } from "../../dist/runtime.js";
import { createSessionStore } from "../../dist/session-store.js";

function gate() {
  let resolve!: () => void;
  const promise = new Promise<void>(done => { resolve = done; });
  return { promise, resolve };
}
async function fixture() {
  const root = await realpath(await mkdtemp(join(tmpdir(), "dragons-title-")));
  let calls = 0;
  let respond: AgentModel["respond"] = async () => ({ responseId: "fixture-answer", text: "A committed answer.", toolCalls: [] });
  const providers = createProviderRegistry([{ id: "fixture", label: "Fixture", defaultModel: "fixture-1", credentialRequirement: "none",
    capabilities: { streaming: false, toolCalls: true, toolResultContinuation: true, usageMetadata: false },
    createModel: () => ({ async respond(request) { calls++; return respond(request); } }),
  }]);
  const directory = join(root, "sessions");
  const sessions = createSessionStore(directory, { providerIds: providers.ids() });
  const runtime = await createDragonsRuntime({ workingDirectory: root, providerRegistry: providers, sessionStore: sessions, tools: [],
    memoryDirectory: join(root, "memory"), skillsDirectory: join(root, "skills") });
  const service = createDesktopSessionService({ runtime, sessions, workingDirectory: root });
  const session = await runtime.createSession({ provider: "fixture" });
  return { root, directory, sessions, runtime, service, session, calls: () => calls,
    respond: (value: AgentModel["respond"]) => { respond = value; },
    send: async (content: string) => (await runtime.sendUserInput({ sessionId: session.id, content, noTools: true })).result,
    close: async () => { service.close(); await runtime.dispose(); await rm(root, { recursive: true, force: true }); },
  };
}

test("successful committed turns name once, reload with provenance and cause no additional model requests", async () => {
  const f = await fixture();
  try {
    for (const greeting of ["Hello", "Thanks", "Continue"]) await f.send(greeting);
    assert.equal((await f.sessions.load(f.session.id))?.desktop, undefined);
    await f.send("Please explain TypeScript generic types?");
    assert.equal(f.calls(), 4, "one request per explicit turn, none for titles");
    const restarted = createSessionStore(f.directory, { providerIds: ["fixture"] });
    const named = await restarted.load(f.session.id);
    assert.deepEqual(named?.desktop, { title: "TypeScript generic types", tags: [], titleProvenance: { kind: "auto", generatorVersion: 1 } });
    await f.send("Discuss database indexing");
    assert.deepEqual((await restarted.load(f.session.id))?.desktop, named?.desktop);
    assert.equal((await f.service.list())[0]?.title, "TypeScript generic types");
    assert.equal(f.calls(), 5);
  } finally { await f.close(); }
});

test("rename before the completion mutation and after completion both preserve latest manual names and organization", async () => {
  for (const timing of ["before", "after"] as const) {
    const f = await fixture();
    const entered = gate(); const proceed = gate();
    const mutate = f.sessions.mutate!.bind(f.sessions);
    try {
      let intercept = timing === "before";
      f.sessions.mutate = async (id, operation) => {
        if (intercept) { intercept = false; entered.resolve(); await proceed.promise; }
        return mutate(id, operation);
      };
      const pending = f.send("Please explain React rendering");
      if (timing === "before") await entered.promise; else await pending;
      await f.service.metadata(f.session.id, "My protected name", ["newest"]);
      const organization = { pinned: true, color: "violet" as const, icon: "star" as const };
      // Cooperating host metadata writer while the completion has not acquired its mutation lock.
      await mutate(f.session.id, current => ({ ...current, desktop: { ...current.desktop!, organization } }));
      proceed.resolve(); await pending;
      const saved = await f.sessions.load(f.session.id);
      assert.deepEqual(saved?.desktop, { title: "My protected name", tags: ["newest"], organization, titleProvenance: { kind: "manual" } });
      assert.equal(saved?.messages.length, 2);
      assert.equal(saved?.messages[0]?.timeProvenance, "host_submission");
      assert.equal(saved?.messages[1]?.timeProvenance, "host_completion");
      assert.equal(saved?.continuation?.responseId, "fixture-answer");
      assert.equal(f.calls(), 1);
    } finally { proceed.resolve(); await f.close(); }
  }
});

test("auto generation merges organization and tags written during the model request", async () => {
  const f = await fixture(); const entered = gate(); const proceed = gate();
  try {
    f.respond(async () => { entered.resolve(); await proceed.promise; return { responseId: "fixture-answer", text: "Done.", toolCalls: [] }; });
    const pending = f.send("Lütfen React bileşen testleri hakkında bilgi ver.");
    await entered.promise;
    const organization = { pinned: true, icon: "book" as const };
    await f.sessions.mutate!(f.session.id, current => ({ ...current, desktop: { title: "", tags: ["latest"], organization } }));
    proceed.resolve(); await pending;
    assert.deepEqual((await f.sessions.load(f.session.id))?.desktop, { title: "React bileşen testleri", tags: ["latest"], organization, titleProvenance: { kind: "auto", generatorVersion: 1 } });
    assert.equal(f.calls(), 1);
  } finally { proceed.resolve(); await f.close(); }
});

test("legacy unknown-provenance names survive runtime completion without migration", async () => {
  const f = await fixture();
  try {
    const desktop = { title: "User's existing name", tags: ["legacy"], organization: { pinned: true } };
    await f.sessions.mutate!(f.session.id, current => ({ ...current, desktop }));
    await f.send("Please explain React rendering");
    assert.deepEqual((await f.sessions.load(f.session.id))?.desktop, desktop);
    assert.equal(f.calls(), 1);
  } finally { await f.close(); }
});

test("failed turns and secret/code-only committed turns cannot create an automatic title", async () => {
  const f = await fixture();
  try {
    f.respond(async () => { throw new Error("Deterministic fixture failure."); });
    await assert.rejects(f.send("Please explain React rendering"), /fixture failure/);
    assert.deepEqual((await f.sessions.load(f.session.id))?.messages, []);
    assert.equal((await f.sessions.load(f.session.id))?.desktop, undefined);
    f.respond(async () => ({ responseId: "fixture-answer", text: "Done.", toolCalls: [] }));
    await f.send("```ts\nconst x = 1;\n```");
    await f.send("Please explain React rendering password: fixture-only-value");
    assert.equal((await f.sessions.load(f.session.id))?.desktop, undefined);
    assert.equal((await f.service.list())[0]?.title, `Session ${f.session.id.slice(0, 8)}`);
    assert.equal(f.calls(), 3);
  } finally { await f.close(); }
});

test("cancelled turns do not commit a title or conversation", async () => {
  const f = await fixture(); const entered = gate(); const proceed = gate();
  try {
    f.respond(async () => { entered.resolve(); await proceed.promise; return { responseId: "fixture-answer", text: "Done.", toolCalls: [] }; });
    const run = await f.runtime.sendUserInput({ sessionId: f.session.id, content: "Please explain React rendering", noTools: true });
    const rejected = assert.rejects(run.result, /cancel/i);
    await entered.promise;
    assert.equal(run.cancel(), true); proceed.resolve(); await rejected;
    assert.deepEqual((await f.sessions.load(f.session.id))?.messages, []);
    assert.equal((await f.sessions.load(f.session.id))?.desktop, undefined);
    assert.equal(f.calls(), 1);
  } finally { proceed.resolve(); await f.close(); }
});
