import assert from "node:assert/strict";
import test from "node:test";

import { parseCliCommand } from "../../dist/cli/commands.js";

test("command-family parser preserves forwarded and local command shapes", () => {
  assert.deepEqual(parseCliCommand(["--", "memory", "add", "project", "Keep scope local"]), {
    kind: "memory",
    action: "add",
    body: "Keep scope local",
    scope: "project",
  });
  assert.deepEqual(parseCliCommand(["skills", "activate", "review", "--session", "session-1"]), {
    kind: "skills",
    action: "activate",
    id: "review",
    sessionId: "session-1",
  });
  assert.deepEqual(parseCliCommand(["plan", "status", "task-1", "BLOCKED", "--reason", "Needs input", "--session", "session-1"]), {
    kind: "plan",
    action: "status",
    id: "task-1",
    status: "BLOCKED",
    blockedReason: "Needs input",
    sessionId: "session-1",
  });
  assert.deepEqual(parseCliCommand(["mcp", "disconnect", "fixture"]), {
    kind: "mcp",
    action: "disconnect",
    id: "fixture",
  });
});

test("chat, model and sessions have local command entry points", () => {
  assert.deepEqual(parseCliCommand(["model"]), { kind: "model" });
  assert.deepEqual(parseCliCommand(["chat"]), parseCliCommand([]));
  assert.deepEqual(parseCliCommand(["chat", "--provider", "chatgpt", "hello"]), parseCliCommand(["--provider", "chatgpt", "hello"]));
  assert.deepEqual(parseCliCommand(["sessions"]), { kind: "session", action: "list" });
  assert.deepEqual(parseCliCommand(["--", "sessions", "resume", "id"]), { kind: "session", action: "resume", id: "id" });
  assert.throws(() => parseCliCommand(["model", "unexpected"]), /Use dragons model/);
  assert.throws(() => parseCliCommand(["sessions", "unexpected"]), /Use dragons session/);
});

test("config get/set use explicit credential-free keys and retain legacy syntax", () => {
  assert.deepEqual(parseCliCommand(["config", "get", "provider"]), { kind: "config", action: "get", key: "provider" });
  assert.deepEqual(parseCliCommand(["config", "get", "models.chatgpt"]), { kind: "config", action: "get", key: "model", provider: "chatgpt" });
  assert.deepEqual(parseCliCommand(["config", "set", "provider", "chatgpt"]), parseCliCommand(["config", "set-provider", "chatgpt"]));
  assert.deepEqual(parseCliCommand(["config", "set", "models.chatgpt", "exact-id"]), parseCliCommand(["config", "set-model", "chatgpt", "exact-id"]));
  assert.deepEqual(parseCliCommand(["config", "set", "localEndpoint", "http://127.0.0.1:11434/v1"]), parseCliCommand(["config", "set-local-endpoint", "http://127.0.0.1:11434/v1"]));
  for (const args of [["get"], ["set", "provider"], ["get", "unknown"], ["set", "apiKey", "not-a-secret"], ["get", "models.__proto__"]]) {
    assert.throws(() => parseCliCommand(["config", ...args]));
  }
});

test("unimplemented startup commands fail locally instead of becoming provider prompts", () => {
  for (const args of [["setup"], ["setup", "--portal"], ["tools"], ["gateway", "setup"], ["worktree"]]) {
    assert.throws(() => parseCliCommand(args), /not implemented as a startup command/);
  }
});
