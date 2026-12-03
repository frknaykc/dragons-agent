import { describe, expect, it } from "vitest";
import { createPresentation } from "../../desktop/src/presentation.js";

describe("Desktop presentation, not execution authority", () => {
  it("projects ordered tool activity and only reported usage without copying unknown fields", () => {
    const view = createPresentation();
    view.attachSession("session-a");
    view.event({ type: "run_started", sessionId: "session-a", runId: "run-a" });
    const base = { type: "tool_activity", sessionId: "session-a", runId: "run-a", toolName: "terminal", operation: "EXECUTE" };
    view.event({ ...base, phase: "authorization_requested" });
    view.event({ ...base, phase: "authorization_completed", allowed: true });
    view.event({ ...base, phase: "started", arguments: "never retain" });
    view.event({ ...base, phase: "completed", ok: true, output: "done", mutationWarning: "Check changes" });
    expect(view.tools.get()).toHaveLength(1);
    expect(view.tools.get()[0]).toMatchObject({ toolName: "terminal", phase: "completed", output: "done", ok: true, allowed: true });
    expect(JSON.stringify(view.tools.get())).not.toContain("never retain");
    view.event({ type: "run_completed", sessionId: "session-a", runId: "run-a", result: { usage: { inputTokens: 5, totalTokens: 12, cost: 999 } } });
    expect(view.usage.get()).toEqual({ inputTokens: 5, totalTokens: 12 });
    view.event({ ...base, phase: "started" });
    expect(view.tools.get()).toHaveLength(1);
  });

  it("rejects foreign, stale and malformed activity and invalidates sinks at lifecycle boundaries", () => {
    const view = createPresentation();
    view.attachSession("session-a");
    const start = { type: "run_started", sessionId: "session-a", runId: "run-a" };
    const tool = { type: "tool_activity", sessionId: "session-a", runId: "run-a", toolName: "read_file", phase: "started" };
    view.event(tool); view.event({ ...start, sessionId: "foreign" });
    expect(view.tools.get()).toEqual([]);
    view.event(start);
    for (const bad of [null, [], {}, { ...tool, runId: "foreign" }, { ...tool, operation: "ADMIN" }, { ...tool, output: {} }, { ...tool, toolName: "bad\nname" }, { ...tool, ok: "true" }]) view.event(bad);
    expect(view.tools.get()).toEqual([]);
    view.event(tool);
    const old = view.message("assistant", "old");
    view.reset(); view.event(tool); old.textContent = "late";
    expect(view.tools.get()).toEqual([]); expect(view.messages.get()).toEqual([]);
    view.event({ ...start, runId: "next" });
    view.status({ busy: false, stopped: true });
    view.event(start); view.event(tool); view.message("assistant", "late");
    expect(view.tools.get()).toEqual([]); expect(view.messages.get()).toEqual([]);
  });

  it("keeps same-name operations distinct and updates the correlated row without moving it past prose", () => {
    const view = createPresentation(); view.attachSession("session-a");
    const scope = { sessionId: "session-a", runId: "run-a" };
    view.event({ ...scope, type: "run_started" });
    const base = { ...scope, type: "tool_activity", toolName: "read_file", operation: "READ" };
    const first = "00000000-0000-4000-8000-000000000001";
    const second = "00000000-0000-4000-8000-000000000002";
    view.event({ ...base, phase: "started", operationId: first });
    view.message("assistant", "between operations");
    view.event({ ...base, phase: "completed", operationId: second, output: "second" });
    view.event({ ...base, toolName: "other", phase: "completed", operationId: first, output: "wrong tool" });
    view.event({ ...base, phase: "completed", operationId: first, output: "first" });
    view.event({ ...base, phase: "completed", operationId: first, output: "duplicate" });
    view.event({ ...base, phase: "completed", operationId: "not-an-operation", output: "malformed" });
    expect(view.tools.get().map(({ id, output }) => [id, output])).toEqual([["tool-1", "first"], ["tool-3", "second"]]);
    expect(view.messages.get()[0]?.id).toBe("message-2");
  });

  it("does not join uncorrelated legacy activity across a conversation segment", () => {
    const view = createPresentation(); view.attachSession("s");
    const scope = { sessionId: "s", runId: "r" };
    view.event({ ...scope, type: "run_started" });
    const tool = { ...scope, type: "tool_activity", toolName: "legacy" };
    view.event({ ...tool, phase: "started" }); view.message("assistant", "intervening prose");
    view.event({ ...tool, phase: "completed", output: "later" });
    expect(view.tools.get().map(({ output }) => output)).toEqual(["", "later"]);
  });

  it("bounds retained activity/output and never invents usage totals or cost", () => {
    const view = createPresentation(); view.attachSession("s");
    view.event({ type: "run_started", sessionId: "s", runId: "r" });
    for (let i = 0; i < 90; i++) view.event({ type: "tool_activity", sessionId: "s", runId: "r", toolName: "read_file", phase: "completed", ok: true, output: "x".repeat(40000) });
    expect(view.tools.get()).toHaveLength(60);
    expect(view.tools.get().every((tool) => tool.output.length === 16000 && tool.truncated)).toBe(true);
    view.event({ type: "run_completed", sessionId: "s", runId: "r", result: { usage: { inputTokens: -1, outputTokens: 3, totalTokens: Infinity } } });
    expect(view.usage.get()).toEqual({ outputTokens: 3 });
    view.event({ type: "run_started", sessionId: "s", runId: "r2" });
    expect(view.usage.get()).toBeNull();
    view.event({ type: "run_cancelled", sessionId: "s", runId: "r2" });
    expect(view.run.get()?.state).toBe("cancelled");
    view.attachSession("next");
    expect(view.tools.get()).toEqual([]); expect(view.run.get()).toBeNull();
  });
  it("does not resurrect retired runs or interpret terminal controls", () => {
    const view = createPresentation(); view.attachSession("s");
    const base = { sessionId: "s", runId: "r" };
    view.event({ ...base, type: "run_started" });
    view.event({ ...base, type: "run_started", runId: "foreign" });
    expect(view.run.get()?.id).toBe("r");
    view.event({ ...base, type: "tool_activity", toolName: "terminal", phase: { toString() { throw new Error("must not coerce"); } } });
    view.event({ ...base, type: "tool_activity", toolName: "terminal", phase: "completed", output: "\u001b[31mred\u001b[0m\u202eevil\u0000" });
    expect(view.tools.get()[0]?.output).toBe("redevil");
    view.event({ ...base, type: "run_cancelled" });
    view.event({ ...base, type: "run_started" });
    expect(view.run.get()?.state).toBe("cancelled");
    view.reset(); view.event({ ...base, type: "run_started" });
    expect(view.run.get()).toBeNull();
  });

  it("keeps model metadata bounded and clears it on session change or disconnect", () => {
    const view = createPresentation();
    view.model("fixture-model");
    expect(view.sessionModel.get()).toBe("fixture-model");
    for (const value of [null, {}, "", "x".repeat(257), "bad\nmodel"]) {
      view.model(value); expect(view.sessionModel.get()).toBeNull();
    }
    view.model("fixture-model"); view.attachSession("next");
    expect(view.sessionModel.get()).toBeNull();
    view.model("fixture-model"); view.status({ busy: false, stopped: true });
    expect(view.sessionModel.get()).toBeNull();
    view.model("late-model"); expect(view.sessionModel.get()).toBeNull();
  });
  it("accepts only bounded validated profile names and drops them on disconnect", () => {
    const view = createPresentation();
    const names = ["default", "work"];
    view.profileList({ current: "default", names });
    names.push("later");
    expect(view.profiles.get()).toEqual({ current: "default", names: ["default", "work"] });
    for (const invalid of [null, {}, { current: "missing", names: ["work"] }, { current: "work", names: ["work", "work"] }, { current: "work", names: ["work", "../other"] }, { current: "work", names: Array(101).fill("work") }]) {
      view.profileList(invalid);
      expect(view.profiles.get()).toBeNull();
    }
    view.profileList({ current: "work", names: ["work"] });
    view.status({ busy: false, stopped: true });
    expect(view.profiles.get()).toBeNull();
    view.profileList({ current: "work", names: ["work"] });
    expect(view.profiles.get()).toBeNull();
  });

  it("bounds messages and streamed content without interpreting markup", () => {
    const view = createPresentation();
    for (let i = 0; i < 81; i++) view.message("user", String(i));
    expect(view.messages.get()).toHaveLength(80);
    const message = view.message("assistant", "<script>not executed</script>");
    expect(view.messages.get().at(-1)?.text).toBe("<script>not executed</script>");
    const suffix = "**accepted**";
    const latest = "x".repeat(40000) + suffix;
    message.textContent += latest;
    expect(view.messages.get()).toHaveLength(80);
    expect(view.messages.get().at(-1)?.text).toBe(latest.slice(-32000));
  });
  it("does not resurrect old messages after a session reset", () => {
    const view = createPresentation();
    const old = view.message("assistant", "old session");
    view.reset();
    old.textContent += "late event";
    expect(view.messages.get()).toEqual([]);
    view.message("user", "new session");
    expect(view.messages.get()[0]?.text).toBe("new session");
  });
  it("exposes only bounded presentation state, not a second agent loop", () => {
    const view = createPresentation();
    view.status({ busy: true, stopped: false });
    expect(view.activity.get()).toEqual({ busy: true, stopped: false });
    view.status({ busy: false, stopped: true });
    expect(view.activity.get().stopped).toBe(true);
  });

  it("keeps pins window-local, bounded and limited to listed sessions", () => {
    const view = createPresentation();
    const entries = Array.from({ length: 25 }, (_, i) => ({
      id: `00000000-0000-0000-0000-${String(i).padStart(12, "0")}`,
      provider: "fixture", updatedAt: "2026-10-28T12:00:00.000Z",
    }));
    view.sessionList(entries);
    for (const entry of entries) view.togglePin(entry.id);
    view.togglePin("not-listed");
    expect(view.pinned.get()).toHaveLength(20);
    view.reset();
    expect(view.pinned.get()).toHaveLength(20);
    view.sessionList(entries.slice(0, 2));
    expect(view.pinned.get()).toEqual(entries.slice(0, 2).map((entry) => entry.id));
    view.togglePin(entries[0]!.id);
    expect(view.pinned.get()).toEqual([entries[1]!.id]);
    expect(createPresentation().pinned.get()).toEqual([]);
    view.status({ busy: false, stopped: true });
    expect(view.sessions.get()).toEqual([]);
    expect(view.pinned.get()).toEqual([]);
  });

  it("rejects malformed session metadata and only opens known presentation panes", () => {
    const view = createPresentation();
    for (const value of [null, [{}], Array(101).fill({}), [{ id: "<img>", provider: "x", updatedAt: "now" }]]) {
      view.sessionList(value);
      expect(view.sessions.get()).toEqual([]);
      expect(view.sessionsState.get()).toBe("unavailable");
    }
    view.sessionList([]);
    expect(view.sessionsState.get()).toBe("ready");
    view.showPane("files");
    expect(view.pane.get()).toBe("files");
    view.showPane("unknown");
    expect(view.pane.get()).toBe("files");
    view.showPane(null);
    expect(view.pane.get()).toBeNull();
  });
});
