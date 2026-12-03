import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { runAgent, type AgentModel } from "../../dist/agent.js";
import { assembleAdvisoryContextForInstructions, formatAdvisoryContextForInstructions, includedAdvisorySkills } from "../../dist/advisory-context.js";
import { claimIncludedSkillsForRun, includedSkillsForRun } from "../../dist/skill-context-inclusion.js";
import { createSkillsContext, readSkill, formatSkillsForInstructions, type SkillsContext, type SkillReference } from "../../dist/skills.js";
import { createSessionStore } from "../../dist/session-store.js";
import { isSkillLearningSessionCommit, type SkillLearningSessionCommit } from "../../dist/skill-learning-session.js";
import { createLocalAgentModel } from "../../dist/provider/local.js";
import { createOpenRouterAgentModel } from "../../dist/provider/openrouter.js";
import { createAnthropicAgentModel } from "../../dist/provider/anthropic.js";
import { createGeminiAgentModel } from "../../dist/provider/gemini.js";
import { createCodexAgentModel } from "../../dist/provider/codex.js";
import { createOpenAIAgentModel } from "../../dist/provider/openai.js";
import type { AgentTool } from "../../dist/tools.js";

const tool: AgentTool = { name: "read_fixture", operation: "READ", description: "Fixture", inputSchema: { type: "object", properties: {}, additionalProperties: false }, execute: async () => ({ ok: true, output: "ok" }) };
async function fixture(bodies: string[], scope: "USER" | "PROJECT" = "USER") {
  const root = await mkdtemp(join(tmpdir(), "skill-inclusion-"));
  const directory = scope === "USER" ? join(root, "skills") : join(root, ".dragons", "skills");
  const refs: SkillReference[] = [];
  for (const [index, body] of bodies.entries()) {
    const id = `skill-${index}`;
    await mkdir(join(directory, id), { recursive: true });
    await writeFile(join(directory, id, "SKILL.md"), `---\nname: Fixture\ndescription: Guidance.\n---\n${body}\n`);
    const skill = await readSkill(directory, id, { scope });
    refs.push({ id, scope, digest: skill.digest, order: index + 1 });
  }
  return { root, directory, refs, skills: await createSkillsContext(directory, refs, root), close: () => rm(root, { recursive: true, force: true }) };
}
function sse(events: object[]): Response {
  return new Response(events.map(e => `data: ${JSON.stringify(e)}\n\n`).join("") + "data: [DONE]\n\n", { headers: { "content-type": "text/event-stream" } });
}
function chat(text = "done"): Response {
  return sse([{ id: "fixture-response", choices: [{ index: 0, delta: { content: text }, finish_reason: "stop" }] }]);
}
const projected = (skills: SkillsContext) => skills.skills.map(({ scope, id, digest }) => ({ scope: scope ?? "USER", id, digest }));

test("host commit claim requires a fresh result identity and is consumable only once", async () => {
  const f = await fixture(["Guide"]);
  try {
    const execute = () => runAgent({ task: "fixture", model: createLocalAgentModel({ baseUrl: "http://127.0.0.1:1234/v1", fetchImpl: async () => chat() }), tools: [tool], skills: f.skills });
    const old = await execute(); assert.deepEqual(claimIncludedSkillsForRun(old, performance.now()), []);
    const admitted = performance.now(); const current = await execute();
    assert.deepEqual(claimIncludedSkillsForRun({ ...current }, admitted), []);
    assert.deepEqual(claimIncludedSkillsForRun(current, admitted), projected(f.skills));
    assert.deepEqual(claimIncludedSkillsForRun(current, admitted), []);
  } finally { await f.close(); }
});

// Both truncation formatters plus the earlier resolver body/aggregate limits.
test("inclusion requires complete trusted resolution and exact final prefix endpoints", async () => {
  const f = await fixture(["x".repeat(12_000), "y".repeat(12_001)]);
  try {
    assert.equal(f.skills.skills.length, 2);
    const whole = assembleAdvisoryContextForInstructions({ skills: f.skills });
    assert.deepEqual(includedAdvisorySkills(whole), projected(f.skills).slice(0, 1));
    assert.equal(whole.text, formatSkillsForInstructions(f.skills));
    assert.deepEqual(includedAdvisorySkills({ text: whole.text }), []);
    const one = { skills: [f.skills.skills[0]!], notices: [] };
    const text = formatAdvisoryContextForInstructions({ skills: one })!;
    assert.equal(includedAdvisorySkills(assembleAdvisoryContextForInstructions({ skills: one, contextBudgetChars: text.length })).length, 1);
    assert.deepEqual(includedAdvisorySkills(assembleAdvisoryContextForInstructions({ skills: one, contextBudgetChars: text.length - 1 })), []);
    const prefix = { instructions: { path: "AGENTS.md", content: "p".repeat(1000) } };
    assert.deepEqual(includedAdvisorySkills(assembleAdvisoryContextForInstructions({ projectContext: prefix, skills: one, contextBudgetChars: text.length })), []);
    const copied = structuredClone(f.skills);
    assert.deepEqual(includedAdvisorySkills(assembleAdvisoryContextForInstructions({ skills: copied })), []);
    f.skills.skills[0]!.digest = "a".repeat(64);
    assert.deepEqual(includedAdvisorySkills(assembleAdvisoryContextForInstructions({ skills: f.skills })), []);
  } finally { await f.close(); }
});

test("aggregate resolution and skill formatter overhead exclude partially included documents", async () => {
  const f = await fixture(Array.from({ length: 5 }, () => "z".repeat(12_000)));
  try {
    assert.equal(f.skills.skills.length, 4);
    const assembly = assembleAdvisoryContextForInstructions({ skills: f.skills });
    assert.deepEqual(includedAdvisorySkills(assembly), projected(f.skills).slice(0, 3));
    assert.match(assembly.text!, /truncated/);
    // Resolved complete objects may still be cut by formatter notices/header overhead.
    const one = { skills: [f.skills.skills[0]!], notices: ["n".repeat(47_900)] };
    assert.deepEqual(includedAdvisorySkills(assembleAdvisoryContextForInstructions({ skills: one })), []);
    const bare = { skills: [f.skills.skills[0]!], notices: [] };
    const baseLength = formatSkillsForInstructions(bare)!.length;
    const edge = { ...bare, notices: ["n".repeat(48_000 - baseLength - 4)] };
    assert.equal(formatSkillsForInstructions(edge)!.length, 48_000);
    assert.equal(includedAdvisorySkills(assembleAdvisoryContextForInstructions({ skills: edge })).length, 1);
    edge.notices[0] += "n";
    assert.deepEqual(includedAdvisorySkills(assembleAdvisoryContextForInstructions({ skills: edge })), []);
  } finally { await f.close(); }
});

test("all built-in wire paths publish exact scoped inclusion only after real fake-transport dispatch", async () => {
  const f = await fixture(["complete project body"], "PROJECT");
  const originalFetch = globalThis.fetch;
  try {
    for (const provider of ["local", "openrouter", "anthropic", "gemini", "codex", "openai"] as const) {
      let dispatched = 0;
      const fetchImpl: typeof fetch = async (_url, init) => {
        dispatched++;
        const body = String(init?.body);
        assert.ok(body.includes("complete project body"));
        assert.ok(!body.includes("skill context tracking"));
        if (provider === "anthropic") return sse([
          { type: "message_start", message: { id: "fixture", usage: {} } },
          { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } },
          { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "done" } },
          { type: "content_block_stop", index: 0 },
          { type: "message_delta", delta: { stop_reason: "end_turn" } }, { type: "message_stop" },
        ]);
        if (provider === "gemini") return sse([{ candidates: [{ index: 0, finishReason: "STOP", content: { role: "model", parts: [{ text: "done" }] } }] }]);
        if (provider === "codex" || provider === "openai") return sse([
          { type: "response.output_text.delta", delta: "done" }, { type: "response.completed", response: { id: "fixture" } },
        ]);
        return chat();
      };
      globalThis.fetch = fetchImpl;
      const model: AgentModel = provider === "local" ? createLocalAgentModel({ fetchImpl })
        : provider === "openrouter" ? createOpenRouterAgentModel({ fetchImpl, apiKey: "test-only-key" })
        : provider === "anthropic" ? createAnthropicAgentModel({ fetchImpl, apiKey: "test-only-key" })
        : provider === "gemini" ? createGeminiAgentModel({ fetchImpl, apiKey: "test-only-key" })
        : provider === "openai" ? createOpenAIAgentModel(undefined, undefined, "test-only-key")
        : createCodexAgentModel({ fetchImpl, credentials: { getValidCredentials: async () => ({ accessToken: "fixture", refreshToken: "fixture", tokenType: "Bearer", expiresAt: "2099-01-01T00:00:00.000Z" }) } });
      const result = await runAgent({ task: "fixture", model, tools: [tool], skills: f.skills, programmaticTools: false });
      assert.equal(dispatched, 1, provider);
      assert.deepEqual(includedSkillsForRun(result), projected(f.skills), provider);
      assert.deepEqual(includedSkillsForRun({ ...result }), []);
      assert.ok(!JSON.stringify(result).includes(f.refs[0]!.digest));
    }
  } finally { globalThis.fetch = originalFetch; await f.close(); }
});

test("custom/speculative/no-tools adapters publish no proof; completion cancellation rejects", async () => {
  const f = await fixture(["complete body"]);
  try {
    const custom: AgentModel = { async respond(request) {
      assembleAdvisoryContextForInstructions(request);
      return { responseId: "done", text: "done", toolCalls: [] };
    } };
    const result = await runAgent({ task: "fixture", model: custom, skills: f.skills, tools: [tool] });
    assert.deepEqual(includedSkillsForRun(result), []);
    const noTools = await runAgent({ task: "fixture", model: createLocalAgentModel({ fetchImpl: async () => chat() }), skills: f.skills, tools: [], programmaticTools: false });
    assert.deepEqual(includedSkillsForRun(noTools), []);
    const controller = new AbortController();
    await assert.rejects(runAgent({ task: "fixture", model: createLocalAgentModel({ fetchImpl: async () => chat() }), skills: f.skills, tools: [tool], signal: controller.signal,
      onEvent: event => { if (event.type === "agent_completed") controller.abort(); },
    }), /cancelled/);
    await assert.rejects(runAgent({ task: "fixture", model: createLocalAgentModel({ fetchImpl: async () => new Response("failure", { status: 400 }) }), skills: f.skills, tools: [tool] }));
  } finally { await f.close(); }
});

test("retry and continuation union only actually dispatched complete documents, once per revision", async () => {
  const f = await fixture(["body one", "body two"]);
  try {
    let attempts = 0;
    const skills: SkillsContext = { skills: [f.skills.skills[0]!], notices: [] };
    const switchingTool: AgentTool = { ...tool, execute: async () => {
      skills.skills = [f.skills.skills[1]!];
      return { ok: true, output: "next" };
    } };
    const model = createLocalAgentModel({ fetchImpl: async () => {
      attempts++;
      if (attempts === 1) return new Response("retry", { status: 429 });
      if (attempts === 2) return sse([{ id: "first", choices: [{ index: 0, delta: { tool_calls: [{ index: 0, id: "call", type: "function", function: { name: tool.name, arguments: "{}" } }] }, finish_reason: "tool_calls" }] }]);
      return chat();
    } });
    const result = await runAgent({ task: "fixture", model, skills, tools: [switchingTool], programmaticTools: false });
    assert.equal(attempts, 3);
    assert.deepEqual(includedSkillsForRun(result), projected(f.skills));
  } finally { await f.close(); }
});

function envelope(sessionId: string, skills: SkillsContext): SkillLearningSessionCommit {
  return { version: 1, phase: "draft", evidence: "committed_context_inclusion", commitId: randomUUID(), sessionId, epoch: randomUUID(),
    workspaceSaltId: "a".repeat(64), workspaceKey: "b".repeat(64), committedAt: "2026-11-25T00:00:00.000Z",
    targets: projected(skills), seal: "c".repeat(64) };
}

test("session envelope rejects hostile shapes without invoking data getters or toJSON", () => {
  const sessionId = randomUUID();
  const metadata = envelope(sessionId, { skills: [], notices: [] });
  metadata.targets = [{ scope: "USER", id: "fixture", digest: "d".repeat(64) }];
  let invoked = 0;
  const getter = { ...metadata };
  Object.defineProperty(getter, "seal", { enumerable: true, get() { invoked++; return metadata.seal; } });
  const targetGetter = { ...metadata.targets[0]! };
  Object.defineProperty(targetGetter, "id", { enumerable: true, get() { invoked++; return "fixture"; } });
  const hidden = { ...metadata };
  Object.defineProperty(hidden, "privatePath", { value: "forbidden" });
  const inherited = Object.assign(Object.create({ toJSON() { invoked++; return metadata; } }), metadata);
  const arrayGetter: unknown[] = [];
  Object.defineProperty(arrayGetter, "0", { enumerable: true, get() { invoked++; return metadata.targets[0]; } });
  const arraySidecar = Object.assign([...metadata.targets], { toJSON() { invoked++; return metadata.targets; } });
  for (const value of [getter, hidden, inherited, { ...metadata, [Symbol("hidden")]: true },
    { ...metadata, targets: [targetGetter] }, { ...metadata, targets: arrayGetter },
    { ...metadata, targets: arraySidecar }, { ...metadata, targets: new Array(1) },
    new Proxy({}, { getPrototypeOf() { throw new Error("hostile"); } })]) {
    assert.equal(isSkillLearningSessionCommit(value, sessionId), false);
  }
  assert.equal(invoked, 0);
});

test("real sessions preserve optional bounded metadata but schema acceptance is not authentication", async () => {
  const f = await fixture(["private skill body not persisted"]);
  try {
    const directory = join(f.root, "sessions");
    const store = createSessionStore(directory);
    const session = await store.create({ workingDirectory: f.root, provider: "local", model: "fixture" });
    const path = join(directory, `${session.id}.json`);
    const original = await readFile(path, "utf8");
    assert.equal((await store.load(session.id))?.skillLearning, undefined);
    assert.equal(await readFile(path, "utf8"), original);
    const model = createLocalAgentModel({ fetchImpl: async () => chat() });
    const result = await runAgent({ task: "fixture", model, skills: f.skills, tools: [tool] });
    const metadata = envelope(session.id, f.skills);
    metadata.targets = [...includedSkillsForRun(result)];
    const saved = await store.mutate!(session.id, current => ({ ...current, skillLearning: metadata,
      messages: [{ role: "assistant", content: result.finalText, createdAt: metadata.committedAt }] }));
    assert.deepEqual(saved?.skillLearning, metadata);
    assert.deepEqual((await createSessionStore(directory).load(session.id))?.skillLearning, metadata);
    assert.ok(!(await readFile(path, "utf8")).includes("private skill body"));
    assert.equal(isSkillLearningSessionCommit(metadata, randomUUID()), false);
    // A syntactically valid fake seal can round-trip, but no replay/receipt API consumes it.
    assert.equal(metadata.seal, "c".repeat(64));
    const invalids: unknown[] = [null, {}, { ...metadata, version: 2 }, { ...metadata, committedAt: "2026-02-30T00:00:00.000Z" },
      { ...metadata, committedAt: "2026-11-25T03:00:00.000+03:00" }, { ...metadata, evidence: "success" },
      { ...metadata, body: "forbidden" }, { ...metadata, epoch: "bad" }, { ...metadata, seal: "x".repeat(65) },
      { ...metadata, targets: [] }, { ...metadata, targets: [metadata.targets[0], metadata.targets[0]] },
      { ...metadata, targets: [{ ...metadata.targets[0], path: f.root }] },
      { ...metadata, targets: Array.from({ length: 129 }, (_, i) => ({ scope: "USER", id: `a-${i}`, digest: "a".repeat(64) })) }];
    const stable = await readFile(path, "utf8");
    for (const invalid of invalids) {
      assert.equal(isSkillLearningSessionCommit(invalid, session.id), false);
      await assert.rejects(store.save({ ...session, skillLearning: invalid as SkillLearningSessionCommit }));
      assert.equal(await readFile(path, "utf8"), stable);
    }
    await writeFile(path, JSON.stringify({ ...session, skillLearning: invalids[0] }));
    assert.equal(await store.load(session.id), undefined);
  } finally { await f.close(); }
});
