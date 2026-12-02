import assert from "node:assert/strict";
import { lstat, mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough, Writable } from "node:stream";
import test from "node:test";
import { main } from "../../dist/cli.js";
import { createProviderRegistry } from "../../dist/provider/registry.js";
import { createSessionStore } from "../../dist/session-store.js";
import { createPluginManagementService } from "../../dist/plugin-management.js";
import { fixtureProviders, helloCall, pluginMutate } from "../fixtures/plugin-management.js";


class Input extends PassThrough { isTTY = true; isRaw = false; setRawMode(value: boolean): this { this.isRaw = value; return this; } }
class Output extends Writable {
  isTTY = true; columns = 120; rows = 50; text = "";
  override _write(chunk: Buffer, _encoding: BufferEncoding, callback: () => void): void {
    this.text += chunk.toString().replace(/\u001b\[[0-?]*[ -/]*[@-~]/g, ""); callback();
  }
}
async function until(check: () => boolean): Promise<void> {
  const end = Date.now() + 5_000;
  while (!check()) { if (Date.now() > end) throw Error("TUI fixture timed out."); await new Promise((resolve) => setTimeout(resolve, 10)); }
}
test("real TUI Plugins presents preview, cancels then confirms install without a provider turn", { timeout: 15_000 }, async (t) => {
  const root = await mkdtemp(join(tmpdir(), "dragons-tui-plugins-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const directory = join(root, "plugins"); const input = new Input(); const output = new Output();
  const providers = createProviderRegistry([{ id: "fixture", label: "Fixture", defaultModel: "fixture-1", credentialRequirement: "none",
    capabilities: { streaming: false, toolCalls: true, toolResultContinuation: true, usageMetadata: false },
    createModel: () => ({ async respond() { assert.fail("Plugins must not send to model."); } }),
  }]);
  const sessions = createSessionStore(join(root, "sessions"), { providerIds: providers.ids() });
  const running = main(["--tui"], { workingDirectory: root, configPath: join(root, "config.json"), config: { version: 1, provider: "fixture" },
    providerRegistry: providers, skillsDirectory: directory, memoryDirectory: join(root, "memory"), sessionStore: sessions,
    input, tuiOutput: output, write: (text) => { output.text += text; } });
  t.after(async () => { input.end(); await running; });
  await until(() => output.text.includes("fixture / fixture-1 | READY"));
  input.write("/plugins install bundled hello 1.0.0\r");
  await until(() => output.text.includes("Type yes then Enter"));
  assert.match(output.text, /sha256/); assert.match(output.text, /enablementRevision/);
  input.write("no\r"); await until(() => output.text.includes("CANCELLED"));
  await assert.rejects(lstat(join(directory, "hello")), { code: "ENOENT" });
  output.text = ""; output.emit("resize"); await until(() => output.text.includes("READY"));
  input.write("/plugins install bundled hello 1.0.0\r");
  await until(() => output.text.includes("Type yes then Enter")); input.write("yes\r");
  await until(() => output.text.includes("install committed"));
  assert.match(await readFile(join(directory, "hello", "plugin.json"), "utf8"), /hello/);
  assert.ok((await sessions.list()).every((session) => !session.skills?.length));
  input.end(); await running; assert.equal(input.isRaw, false);
});

test("real local TUI explicitly enables then denies/allows EXECUTE on successive foreground turns", { timeout: 15_000 }, async (t) => {
  const root = await mkdtemp(join(tmpdir(), "dragons-tui-plugin-execute-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const service = createPluginManagementService(root); await pluginMutate(service, "install"); await service.close();
  const input = new Input(); const output = new Output(); let models = 0, completed = 0;
  const providers = fixtureProviders(() => { const index = models++; let turn = 0; return { async respond(request) {
    assert.ok(request.tools.some((tool) => tool.name === helloCall.name));
    if (!turn++) return { responseId: `attempt-${index}`, text: "", toolCalls: [helloCall] };
    if (index === 0) assert.match(request.toolOutputs[0]!.output, /denied/i);
    else assert.match(request.toolOutputs[0]!.output, /Hello, Ada!/);
    completed++; return { responseId: `done-${index}`, text: `turn-${index}-done`, toolCalls: [] };
  } }; });
  const running = main(["--tui"], { workingDirectory: root, configPath: join(root, "config.json"), config: { version: 1, provider: "fixture" },
    providerRegistry: providers, tools: [], skillsDirectory: join(root, "skills"), memoryDirectory: join(root, "memory"),
    sessionStore: createSessionStore(join(root, "sessions"), { providerIds: providers.ids() }),
    input, tuiOutput: output, write: (text) => { output.text += text; } });
  t.after(async () => { input.end(); await running; });
  await until(() => output.text.includes("fixture / fixture-1 | READY"));
  input.write("/plugins enable bundled hello 1.0.0\r");
  await until(() => output.text.includes("Type yes then Enter")); assert.equal(models, 0); input.write("yes\r");
  await until(() => output.text.includes("enable committed"));
  for (const allow of [false, true]) {
    output.text = ""; output.emit("resize"); await until(() => output.text.includes("READY"));
    input.write(`greet ${allow ? "allow" : "deny"}\r`);
    await until(() => output.text.includes("PERMISSION: EXECUTE plugin_hello_greet"));
    if (allow) { input.write("\t"); await until(() => output.text.includes("[ALLOW ONCE]")); }
    input.write("\r"); await until(() => completed === (allow ? 2 : 1));
    await until(() => output.text.includes(`turn-${allow ? 1 : 0}-done`));
  }
  input.end(); await running; assert.equal(input.isRaw, false); assert.equal(models, 2); assert.equal(completed, 2);
});
