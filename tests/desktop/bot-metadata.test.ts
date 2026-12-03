import assert from "node:assert/strict";
import { mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { createDesktopBotService, validDesktopBotInput } from "../../dist/desktop/bot-service.js";
import { DesktopBridge } from "../../dist/desktop/bridge.js";
import { createDragonsRuntime } from "../../dist/runtime.js";
import { createProviderRegistry } from "../../dist/provider/registry.js";
import { createSessionStore } from "../../dist/session-store.js";

const definition = { name: "Analyst", description: "Inspect this project", category: "Research" as const, avatar: "research" as const,
  provider: "fixture", model: "fixture-1", instructions: "Review only.", skills: [] };

test("bot avatars are an optional finite local icon choice, not paths or runtime configuration", () => {
  const { avatar: _avatar, ...legacy } = definition;
  assert.equal(validDesktopBotInput(legacy), true);
  for (const avatar of ["bot", "code", "research", "write", "spark"]) {
    assert.equal(validDesktopBotInput({ ...definition, avatar }), true);
  }
  for (const avatar of [undefined, null, "", "../icon", "https://example.com/avatar.svg", "data:image/svg+xml,test", "<svg/>", {}, "BOT", "x".repeat(1000)]) {
    assert.equal(validDesktopBotInput({ ...definition, avatar }), false);
  }
  for (const field of ["permissions", "thinkingLevel", "systemPrompt", "tools"]) {
    assert.equal(validDesktopBotInput({ ...definition, [field]: "enabled" }), false);
  }
});

test("bot identity survives restart and updates without becoming conversation authority", async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), "dragons-bot-identity-")));
  const providers = createProviderRegistry([{ id: "fixture", label: "Fixture", defaultModel: "fixture-1", credentialRequirement: "none",
    capabilities: { streaming: false, toolCalls: true, toolResultContinuation: true, usageMetadata: false },
    createModel: () => ({ async respond() { throw new Error("No model calls allowed."); } }),
  }]);
  const sessions = createSessionStore(join(root, "sessions"), { providerIds: providers.ids() });
  const runtime = await createDragonsRuntime({ workingDirectory: root, sessionStore: sessions, providerRegistry: providers, tools: [] });
  const options = { directory: join(root, "bots"), workingDirectory: root, skillsDirectory: join(root, "skills"), sessions, runtime };
  const first = createDesktopBotService(options);
  const reopened = createDesktopBotService(options);
  const unsupported = async (): Promise<never> => { throw new Error("Not part of this fixture."); };
  const bridge = new DesktopBridge(runtime, () => {}, {
    bots: reopened, sessions: unsupported, auth: unsupported, login: unsupported, logout: unsupported,
    profiles: unsupported, createProfile: unsupported, selectProfile: unsupported, close: async () => {},
  });
  try {
    const saved = await first.save(definition);
    await first.close();
    assert.deepEqual(await reopened.list(), [saved]);
    const ipc = await bridge.request({ type: "bot_save", id: saved.id, content: JSON.stringify(definition) });
    assert.equal(ipc.ok, true);
    const invalid = await bridge.request({ type: "bot_save", id: saved.id, content: JSON.stringify({ ...definition, avatar: "../escape" }) });
    assert.equal(invalid.ok, false);
    if (!invalid.ok) assert.equal(invalid.error.code, "INVALID_MESSAGE");
    const updated = await reopened.save({ ...definition, description: "Updated description", avatar: "code" }, saved.id);
    assert.equal(updated.createdAt, saved.createdAt);
    assert.equal((await reopened.list())[0]?.avatar, "code");
    assert.equal((await reopened.list())[0]?.description, "Updated description");
    const started = await reopened.start(saved.id);
    assert.equal(started.session.messageCount, 0);
    const session = await sessions.load(started.session.id);
    assert.deepEqual(session?.messages, []);
    assert.equal(session?.continuation, undefined);
    assert.ok(!JSON.stringify(session).includes("Updated description"));
    const path = join(options.directory, "bots.json");
    const before = await readFile(path, "utf8");
    await assert.rejects(reopened.save({ ...definition, description: "ghp_" + "x".repeat(36) }, saved.id), /Invalid bot/);
    assert.equal(await readFile(path, "utf8"), before);
    await writeFile(path, JSON.stringify([{ ...updated, avatar: "https://example.com/avatar.svg" }]));
    await assert.rejects(reopened.list(), /Invalid bot data/);
    await writeFile(path, before);
    const { avatar: _avatar, ...legacy } = definition;
    await reopened.save(legacy, saved.id);
    assert.equal(Object.hasOwn((await reopened.list())[0]!, "avatar"), false);
  } finally { await bridge.close(); await first.close(); await reopened.close(); await runtime.dispose(); await rm(root, { recursive: true, force: true }); }
});
