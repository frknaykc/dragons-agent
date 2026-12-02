import assert from "node:assert/strict";
import test from "node:test";
import { PassThrough } from "node:stream";
import { SelectionMenu } from "../../dist/cli/selection-menu.js";
import { createLineInput } from "../../dist/cli/line-input.js";
import { modelSelectionConfig, pickModel } from "../../dist/cli/model-picker.js";
import { createProviderRegistry } from "../../dist/provider/registry.js";
import type { MenuPage, MenuResult } from "../../dist/cli/selection-menu.js";

const page: MenuPage = { title: "Selection", description: "Current setting", choices: Array.from({ length: 65 }, (_, i) => ({ value: String(i), label: `Model ${i}` })) };

test("menu scrolls through every choice and fits narrow/short and resized terminals", () => {
  const menu = new SelectionMenu(page);
  for (let i = 0; i < 65; i++) {
    assert.deepEqual(menu.key(undefined, { name: "enter" }), { action: "select", value: String(i) });
    for (const [columns, rows] of [[80, 24], [40, 10], [12, 5], [1, 3]]) {
      const frame = menu.rows(columns!, rows!);
      assert.ok(frame.length <= rows! - 2);
      assert.ok(frame.every((line) => line.length <= Math.max(1, columns! - 1)));
    }
    menu.key(undefined, { name: "down" });
  }
  assert.deepEqual(menu.key(undefined, { name: "enter" }), { action: "select", value: "0" });
  menu.key(undefined, { name: "up" });
  assert.deepEqual(menu.key(undefined, { name: "enter" }), { action: "select", value: "64" });
  menu.key(undefined, { name: "home" });
  menu.key(undefined, { name: "pagedown" });
  assert.deepEqual(menu.key(undefined, { name: "enter" }), { action: "select", value: "6" });
  menu.key(undefined, { name: "pageup" });
  menu.key("Model 39", {});
  assert.deepEqual(menu.key(undefined, { name: "enter" }), { action: "select", value: "39" });
  menu.key(undefined, { name: "backspace" });
  assert.deepEqual(menu.key(undefined, { name: "enter" }), { action: "select", value: "3" });
  menu.key("z", {});
  assert.equal(menu.key(undefined, { name: "enter" }), undefined);
  menu.key(undefined, { name: "u", ctrl: true });
  assert.deepEqual(menu.key(undefined, { name: "enter" }), { action: "select", value: "0" });
});

test("menu metadata cannot emit control sequences and cancel/back are distinct", () => {
  const menu = new SelectionMenu({ ...page, title: "bad\x1b[2J\r\n", description: "\x07", choices: [{ value: "ok", label: "a\x1b[31mb" }] });
  assert.doesNotMatch(menu.rows(80, 24).join(""), /[\x00-\x1f\x7f]/);
  assert.deepEqual(menu.key(undefined, { name: "escape" }), { action: "back" });
  assert.deepEqual(menu.key(undefined, { name: "left" }), { action: "back" });
  assert.deepEqual(menu.key(undefined, { name: "c", ctrl: true }), { action: "cancel" });
  assert.deepEqual(menu.key(undefined, { name: "d", ctrl: true }), { action: "cancel" });
});

test("non-TTY selection never emits ANSI or consumes the next plain answer", async () => {
  const input = new PassThrough();
  let output = "";
  const lines = createLineInput({ input, terminal: false, write: (text) => { output += text; }, choices: () => [], interrupt() {} });
  try {
    assert.equal(lines.interactive, false);
    assert.deepEqual(await lines.select(page), { action: "cancel" });
    input.end("hello\n");
    assert.equal((await lines.next()).value, "hello");
    assert.equal(output, "");
  } finally { lines.close(); }
});

const providers = createProviderRegistry([{
  id: "fixture", label: "Fixture", defaultModel: "unknown-model", modelCatalogue: ["known-model"],
  reasoningModels: { "known-model": ["none", "low", "high"] }, credentialRequirement: "none",
  capabilities: { streaming: true, toolCalls: true, toolResultContinuation: true, usageMetadata: false },
  createModel() { assert.fail("navigation must not construct a provider"); },
}]);

for (const effort of ["keep", "default", "effort:none"]) {
  test(`reasoning ${effort} preserves or resets only the chosen model's preference`, async () => {
    const results: MenuResult[] = [
      { action: "select", value: "provider:fixture" }, { action: "select", value: "model:known-model" }, { action: "select", value: effort },
    ];
    const config = { models: { fixture: "known-model" }, reasoning: { fixture: { "known-model": "high" as const } } };
    const selection = await pickModel({ select: async () => results.shift()! }, providers, config, { provider: "fixture", model: "known-model" });
    const next = modelSelectionConfig(config, selection!, providers);
    assert.equal(next.reasoning!.fixture!["known-model"], effort === "keep" ? "high" : effort === "default" ? undefined : "none");
    assert.equal(config.reasoning.fixture["known-model"], "high");
  });
}

test("unknown model has no invented reasoning levels; configured custom ID remains selectable", async () => {
  let pageIndex = 0;
  const selection = await pickModel({ select: async (page) => {
    if (pageIndex++ === 0) return { action: "select", value: "provider:fixture" };
    if (pageIndex === 2) {
      assert.ok(page.choices.some((choice) => choice.value === "model:custom-model"));
      return { action: "select", value: "model:custom-model" };
    }
    assert.deepEqual(page.choices.map((choice) => choice.value), ["keep", "back", "cancel"]);
    return { action: "select", value: "keep" };
  } }, providers, { models: { fixture: "custom-model" } }, { provider: "fixture", model: "unknown-model" });
  assert.deepEqual(selection, { provider: "fixture", model: "custom-model" });
});
