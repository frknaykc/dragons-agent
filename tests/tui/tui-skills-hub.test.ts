import assert from "node:assert/strict";
import { lstat, mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough, Writable } from "node:stream";
import test from "node:test";
import { main } from "../../dist/cli.js";
import { createProviderRegistry } from "../../dist/provider/registry.js";
import { createSessionStore } from "../../dist/session-store.js";
import { ConfirmationInput } from "../../dist/tui/confirmation-input.js";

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
test("local confirmation requires exact yes and clears on cancellation without touching runtime approval", async () => {
  const confirmation = new ConfirmationInput(); const controller = new AbortController();
  const first = confirmation.request(controller.signal, () => {});
  confirmation.handle({ type: "insert", text: "y" }); confirmation.handle({ type: "enter" }); assert.equal(await first, false);
  const second = confirmation.request(controller.signal, () => {});
  confirmation.handle({ type: "insert", text: "yes" }); confirmation.handle({ type: "enter" }); assert.equal(await second, true);
  const third = confirmation.request(controller.signal, () => {}); controller.abort(); assert.equal(await third, false); assert.equal(confirmation.active, false);
});

test("real TUI Skills Hub presents preview, cancels then confirms install without a provider turn", { timeout: 15_000 }, async (t) => {
  const root = await mkdtemp(join(tmpdir(), "dragons-tui-hub-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const directory = join(root, "skills"); const input = new Input(); const output = new Output();
  const providers = createProviderRegistry([{ id: "fixture", label: "Fixture", defaultModel: "fixture-1", credentialRequirement: "none",
    capabilities: { streaming: false, toolCalls: true, toolResultContinuation: true, usageMetadata: false },
    createModel: () => ({ async respond() { assert.fail("Hub must not send to model."); } }),
  }]);
  const sessions = createSessionStore(join(root, "sessions"), { providerIds: providers.ids() });
  const running = main(["--tui"], { workingDirectory: root, configPath: join(root, "config.json"), config: { version: 1, provider: "fixture" },
    providerRegistry: providers, skillsDirectory: directory, memoryDirectory: join(root, "memory"), sessionStore: sessions,
    input, tuiOutput: output, write: (text) => { output.text += text; } });
  t.after(async () => { input.end(); await running; });
  await until(() => output.text.includes("fixture / fixture-1 | READY"));
  input.write("/skills hub install bundled quick-notes 1.0.0\r");
  await until(() => output.text.includes("Type yes then Enter"));
  assert.match(output.text, /Advisory document/); assert.match(output.text, /sha256=/);
  input.write("no\r"); await until(() => output.text.includes("CANCELLED"));
  await assert.rejects(lstat(join(directory, "quick-notes")), { code: "ENOENT" });
  output.text = ""; output.emit("resize"); await until(() => output.text.includes("READY"));
  input.write("/skills hub install bundled quick-notes 1.0.0\r");
  await until(() => output.text.includes("Type yes then Enter")); input.write("yes\r");
  await until(() => output.text.includes("install committed"));
  assert.match(await readFile(join(directory, "quick-notes", "SKILL.md"), "utf8"), /Quick Notes/);
  assert.ok((await sessions.list()).every((session) => !session.skills?.length));
  input.end(); await running; assert.equal(input.isRaw, false);
});
