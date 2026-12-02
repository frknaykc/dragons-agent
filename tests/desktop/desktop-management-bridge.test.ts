import assert from "node:assert/strict";
import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { DesktopBridge, type DesktopBridgeReply } from "../../dist/desktop/bridge.js";
import { createDesktopBotService } from "../../dist/desktop/bot-service.js";
import { createDesktopCronService } from "../../dist/desktop/cron-service.js";
import { createDesktopSessionService } from "../../dist/desktop/session-service.js";
import { createDragonsRuntime, type RuntimeSession } from "../../dist/runtime.js";
import { createProviderRegistry } from "../../dist/provider/registry.js";
import { createSessionStore } from "../../dist/session-store.js";

function value<T>(reply: DesktopBridgeReply): T {
  assert.equal(reply.ok, true, JSON.stringify(reply));
  if (!reply.ok) throw new Error("Expected success.");
  return reply.value as T;
}

test("management commands compose with real runtime, preserve stale-session isolation and reject malformed IPC", async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), "dragons-management-bridge-")));
  const requests: string[][] = [];
  const registry = createProviderRegistry([{ id: "fixture", label: "Fixture", defaultModel: "fixture-1", credentialRequirement: "none",
    capabilities: { streaming: false, toolCalls: true, toolResultContinuation: true, usageMetadata: false },
    createModel: () => ({ async respond(request) { requests.push(request.tools.map((tool) => tool.name)); return { text: "done", responseId: "fixture", toolCalls: [] }; } }),
  }]);
  const sessions = createSessionStore(join(root, "sessions"), { providerIds: registry.ids() });
  const runtime = await createDragonsRuntime({ workingDirectory: root, providerRegistry: registry, sessionStore: sessions, tools: [] });
  const bots = createDesktopBotService({ directory: join(root, "bots"), workingDirectory: root, skillsDirectory: join(root, "skills"), sessions, runtime });
  const sessionManagement = createDesktopSessionService({ sessions, runtime, workingDirectory: root });
  let scheduleFails = true;
  const cron = await createDesktopCronService({ profileCronRoot: join(root, "cron"), workingDirectory: root, skillsDirectory: join(root, "skills"),
    now: () => new Date("2027-01-01T00:00:00.000Z"), modelLabel: "fixture-1", createModel: () => ({ async respond() {
      if (scheduleFails) throw new Error("Fixture failure");
      return { text: "Recovered", responseId: "cron", toolCalls: [] };
    } }) });
  let finish: (() => void) | undefined;
  const unsupported = async (): Promise<never> => { throw new Error("Not part of this fixture."); };
  const bridge = new DesktopBridge(runtime, (event) => { if (event.type === "run_completed") finish?.(); }, {
    bots, sessionManagement, sessionList: sessionManagement.list, sessions: unsupported, auth: unsupported,
    login: unsupported, logout: unsupported, profiles: unsupported, createProfile: unsupported, selectProfile: unsupported,
    cron: cron.command, automationList: () => cron.list({ includeHistory: true }), close: async () => {},
  });
  try {
    for (const command of [
      { type: "bot_save", content: "{" }, { type: "bot_start", id: "../escape" },
      { type: "session_metadata", sessionId: "00000000-0000-0000-0000-000000000001", title: "ok", tags: "[" },
      { type: "send", content: "hello", mode: "unsafe" }, { type: "send", content: "hello", tools: "write" },
      { type: "bot_list", extra: "x" },
    ]) {
      const reply = await bridge.request(command); assert.equal(reply.ok, false);
      if (!reply.ok) assert.equal(reply.error.code, "INVALID_MESSAGE");
    }
    const original = value<RuntimeSession>(await bridge.request({ type: "create", provider: "fixture" }));
    const skillPath = join(root, ".dragons", "skills", "review");
    await mkdir(skillPath, { recursive: true });
    await writeFile(join(skillPath, "SKILL.md"), "---\nname: Review\ndescription: Check affected tests.\n---\nReview changes before editing.\n");
    value(await bridge.request({ type: "session_skill", sessionId: original.id, id: "review", scope: "PROJECT", action: "activate" }));
    assert.equal((await sessions.load(original.id))?.skills?.[0]?.id, "review");
    assert.equal(requests.length, 0, "selecting a skill must not invoke a model");
    const locked = await sessions.acquireExecution!(original.id);
    try { assert.equal((await bridge.request({ type: "session_skill", sessionId: original.id, id: "review", scope: "PROJECT", action: "deactivate" })).ok, false); }
    finally { await locked(); }
    assert.equal((await sessions.load(original.id))?.skills?.length, 1);
    const selected = (await sessions.load(original.id))!.skills![0]!;
    await sessions.mutate!(original.id, (session) => ({ ...session, skills: Array.from({ length: 32 }, (_, index) => ({ ...selected, id: `fixture-${index}` })) }));
    assert.equal((await bridge.request({ type: "session_skill", sessionId: original.id, id: "review", scope: "PROJECT", action: "activate" })).ok, false);
    assert.equal((await sessions.load(original.id))?.skills?.length, 32, "a rejected 33rd selection leaves the persisted list intact");
    await sessions.mutate!(original.id, (session) => ({ ...session, skills: [selected] }));
    value(await bridge.request({ type: "session_skill", sessionId: original.id, id: "review", scope: "PROJECT", action: "deactivate" }));
    assert.deepEqual((await sessions.load(original.id))?.skills, []);
    assert.equal((await bridge.request({ type: "session_skill", sessionId: original.id, id: "../escape", scope: "PROJECT", action: "activate" })).ok, false);
    value(await bridge.request({ type: "session_metadata", sessionId: original.id, title: "Review", tags: '["ui"]' }));
    const listed = value<{ title: string; tags: string[] }[]>(await bridge.request({ type: "session_list" }));
    assert.equal(listed[0]?.title, "Review"); assert.deepEqual(listed[0]?.tags, ["ui"]);
    const completed = new Promise<void>((resolve) => { finish = resolve; });
    value(await bridge.request({ type: "send", sessionId: original.id, content: "Explain", mode: "plan", tools: "none" }));
    await completed; assert.deepEqual(requests, [[]]);
    // The bridge retires its ownership after the completion event consumer returns.
    await new Promise<void>((resolve) => setImmediate(resolve));
    const branched = value<{ session: RuntimeSession }>(await bridge.request({ type: "session_branch", sessionId: original.id }));
    assert.notEqual(branched.session.id, original.id);
    const staleSkill = await bridge.request({ type: "session_skill", sessionId: original.id, id: "review", scope: "PROJECT", action: "activate" });
    assert.equal(staleSkill.ok, false); if (!staleSkill.ok) assert.equal(staleSkill.error.code, "STALE_SESSION");
    const stale = await bridge.request({ type: "session_branch", sessionId: original.id });
    assert.equal(stale.ok, false); if (!stale.ok) assert.equal(stale.error.code, "STALE_SESSION");
    const transcript = value<{ messages: unknown[] }>(await bridge.request({ type: "session_transcript", sessionId: branched.session.id }));
    assert.equal(transcript.messages.length, 2); assert.equal("continuation" in transcript, false);
    const bot = value<{ id: string }>(await bridge.request({ type: "bot_save", content: JSON.stringify({ name: "Reviewer", description: "", category: "Coding", provider: "fixture", model: "fixture-1", instructions: "Review before editing.", skills: [] }) }));
    const started = value<{ session: RuntimeSession; bot: { instructions: string } }>(await bridge.request({ type: "bot_start", id: bot.id }));
    assert.equal(started.session.messageCount, 0); assert.equal(started.bot.instructions, "Review before editing.");
    assert.equal(requests.length, 1, "starting and branching must not invoke the model");
    value(await bridge.request({ type: "slash", content: "/cron once 2027-01-02T00:00:00.000Z -- Read status" }));
    const task = value<{ id: string }[]>(await bridge.request({ type: "automation_list" }))[0]!;
    assert.equal((await bridge.request({ type: "slash", content: `/cron trigger ${task.id}` })).ok, false);
    scheduleFails = false;
    value(await bridge.request({ type: "slash", content: `/cron retry ${task.id}` }));
    const runs = value<{ recentRuns: { status: string; model: string }[] }[]>(await bridge.request({ type: "automation_list" }))[0]!.recentRuns;
    assert.deepEqual(runs.map((run) => run.status), ["succeeded", "failed"]);
    assert.equal(runs[0]?.model, "fixture-1");
    assert.match(value<{ text: string }>(await bridge.request({ type: "slash", content: "/cron retry ../outside" })).text, /^Usage:/);
    assert.equal((await cron.list({ includeHistory: true }))[0]?.recentRuns?.length, 2);
  } finally { await bridge.close(); await cron.close(); sessionManagement.close(); await bots.close(); await runtime.dispose(); await rm(root, { recursive: true, force: true }); }
});
