import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { ReviewedPluginCatalog } from "../../dist/plugin-catalog.js";
import { validatePluginManifest } from "../../dist/plugins.js";
import {
  PluginManagementContractError, PLUGIN_MANAGEMENT_ERROR_CODES,
  validatePluginManagementRequest as request, validatePluginManagementResult as result,
  validateDesktopPluginManagementCommand as command,
  type PluginManagementRequest,
} from "../../dist/plugin-management-contracts.js";

const first = { source: "bundled", id: "hello", version: "1.0.0", sha256: "a".repeat(64) } as const;
const next = { ...first, version: "1.1.0", sha256: "b".repeat(64) };
const revision = "12345678-1234-1234-1234-123456789abc";
const changed = "12345678-1234-1234-1234-123456789abd";
const list = { action: "list", source: "bundled", scope: "PROFILE" } as const;
const show = { action: "show", source: "bundled", scope: "PROFILE", id: "hello", version: "1.0.0" } as const;
const install = { action: "install", scope: "PROFILE", target: first, expectedInstalled: null,
  expectedEnabled: null, expectedEnablementRevision: null, confirmed: true } as const;
const enable = { ...install, action: "enable", expectedInstalled: first, expectedEnablementRevision: revision } as const;
const update = { ...enable, action: "update", target: next, expectedEnabled: first } as const;
const disable = { ...enable, action: "disable", expectedEnabled: first } as const;
const remove = { ...disable, action: "remove" } as const;
const entry = () => ({ target: first, sourceState: "available", installed: { state: "installed_unchanged", revision: first },
  enablement: { state: "disabled" }, ui: { state: "none" } });
const inventory = () => ({ ok: true, action: "list", scope: "PROFILE", source: "bundled", enablementRevision: revision, entries: [entry()] });
const contribution = () => ({ pluginId: "hello", version: "1.0.0",
  panels: [{ id: "greeting", title: "Hello", slot: "sidebar", body: "<img src=x onerror=alert(1)>" }],
  slots: [{ id: "status", slot: "status", text: "<script>inert</script>" }],
  appearance: { state: "unsupported", reason: "ACCENT_NOT_SUPPORTED" }, layout: { state: "supported", preset: "default" } });
const visible = () => ({ ...entry(), ui: { state: "visible", target: first, contribution: contribution() } });
const rejects = (value: unknown, code = "INVALID_MESSAGE") => assert.throws(() => request(value),
  (error: unknown) => error instanceof PluginManagementContractError && error.code === code);
const badResult = (value: unknown, input: PluginManagementRequest = list) => assert.throws(() => result(value, input), PluginManagementContractError);

function receipt(input: typeof install | typeof enable | typeof update | typeof disable | typeof remove) {
  return { ok: true, action: input.action, scope: "PROFILE", target: input.target, previous: input.expectedInstalled,
    current: input.action === "remove" ? null : input.target, previousEnabled: input.expectedEnabled,
    currentEnabled: input.action === "enable" ? input.target : null, enablementRevision: changed };
}

test("plugin contract admits all seven actions with detached full consent pins", () => {
  for (const input of [list, show, install, update, remove, enable, disable]) {
    const parsed = request(input);
    assert.deepEqual(parsed, input); assert.notEqual(parsed, input);
    if ("target" in parsed) assert.notEqual(parsed.target, (input as typeof install).target);
  }
  assert.deepEqual(request(Object.assign(Object.create(null), list)), list);
});

test("plugin requests reject authority, source/scope, unsupported actions and path aliases", () => {
  for (const input of [null, [], {}, { ...list, root: "/private" }, { ...install, factory: "hello" },
    { ...show, url: "https://example.test" }, { ...list, action: "activate" }, { ...enable, tools: [] },
    { ...install, target: { ...first, path: "plugin.json" } }]) rejects(input);
  rejects({ ...list, source: "npm" }, "UNSUPPORTED_SOURCE");
  rejects({ ...list, scope: "USER" }, "UNSUPPORTED_SCOPE");
  for (const id of ["../hello", "a/b", "a\\b", "1hello", "A", "a".repeat(33), "hello\n", "hello\r", 12]) rejects({ ...show, id });
  for (const version of ["latest", "01.0.0", "1.0.0-beta", "1.0.0+build", "1.0.0\n", "9999999999.0.0"]) rejects({ ...show, version });
  for (const sha256 of ["a".repeat(63), "A".repeat(64), "a".repeat(64) + "\n"]) rejects({ ...install, target: { ...first, sha256 } });
  assert.equal(request({ ...show, id: "a-", version: "999999999.0.0" }).action, "show", "actual plugin ID grammar permits trailing hyphen");
});

test("every mutation requires explicit consent, installation and enablement revision", () => {
  for (const input of [install, update, remove, enable, disable]) {
    for (const confirmed of [false, undefined, "true", 1]) rejects({ ...input, confirmed }, "CONFIRMATION_REQUIRED");
    const { expectedEnablementRevision: _revision, ...missing } = input; rejects(missing);
    rejects({ ...input, expectedEnablementRevision: revision.toUpperCase() });
    rejects({ ...input, expectedEnabled: { ...first, id: "other" } });
  }
  rejects({ ...install, expectedInstalled: first });
  rejects({ ...install, expectedEnabled: first });
  rejects({ ...update, target: first }, "CONFLICT");
  rejects({ ...update, expectedInstalled: next }, "CONFLICT");
  rejects({ ...remove, target: next });
  rejects({ ...enable, target: next });
  rejects({ ...enable, expectedEnabled: first }, "CONFLICT");
  rejects({ ...disable, expectedEnabled: null }, "CONFLICT");
  rejects({ ...disable, expectedEnablementRevision: null });
  // A stale persisted pin may be explicitly replaced/revoked, never silently adopted.
  assert.equal(request({ ...enable, target: next, expectedInstalled: next, expectedEnabled: first }).action, "enable");
});

test("mutation receipts enforce no auto-enable and new optimistic generation", () => {
  for (const input of [install, update, remove, enable, disable]) {
    const reply = receipt(input);
    assert.deepEqual(result(reply, input), reply);
    badResult({ ...reply, currentEnabled: input.action === "enable" ? null : input.target }, input);
    badResult({ ...reply, previousEnabled: next }, input);
    badResult({ ...reply, enablementRevision: input.expectedEnablementRevision }, input);
    badResult({ ...reply, current: input.action === "remove" ? first : null }, input);
    badResult({ ...reply, target: { ...input.target, sha256: "c".repeat(64) } }, input);
    badResult({ ...reply, activeNow: true }, input);
  }
});

test("inventory separates lifecycle, persisted enablement and inert UI visibility", () => {
  for (const installed of [{ state: "not_installed" }, { state: "installed_unchanged", revision: first },
    { state: "locally_modified", reason: "CONTENT_CHANGED" }, { state: "locally_modified", reason: "FOREIGN_FILES" },
    { state: "locally_modified", reason: "UNMANAGED" }, { state: "unavailable", reason: "CORRUPT_INSTALLATION" }]) {
    const reply = { ...inventory(), entries: [{ ...entry(), installed }] };
    assert.deepEqual(result(reply, list), reply);
  }
  const enabled = { ...entry(), enablement: { state: "enabled", target: first } };
  const invalidated = { ...entry(), enablement: { state: "invalidated", target: next, reason: "INSTALLATION_CHANGED" } };
  for (const item of [enabled, invalidated, visible(), { ...entry(), enablement: { state: "unavailable", reason: "CORRUPT_ENABLEMENT" } }]) {
    const reply = { ...inventory(), entries: [item] }; assert.deepEqual(result(reply, list), reply);
  }
  badResult({ ...inventory(), entries: [{ ...enabled, installed: { state: "not_installed" } }] });
  badResult({ ...inventory(), entries: [{ ...enabled, enablement: { state: "enabled", target: next } }] });
  badResult({ ...inventory(), enablementRevision: null, entries: [enabled] });
  badResult({ ...inventory(), entries: [{ ...visible(), installed: { state: "locally_modified", reason: "CONTENT_CHANGED" } }] });
  badResult({ ...inventory(), entries: [{ ...visible(), ui: { state: "visible", target: next, contribution: contribution() } }] });
  badResult({ ...inventory(), entries: [entry(), { ...entry(), target: next, enablement: { state: "enabled", target: first } }] });
});

test("show returns only the real manifest schema bound to the selected catalog version", () => {
  const manifest = { apiVersion: 1, id: "hello", version: "1.0.0", name: "Reviewed Hello", capabilities: ["tools"] };
  const reply = { ok: true, action: "show", scope: "PROFILE", enablementRevision: revision, entry: entry(), manifest };
  assert.deepEqual(result(reply, show), reply);
  for (const patch of [{ apiVersion: 2 }, { capabilities: ["tools", "network"] }, { version: "1.1.0" }, { entrypoint: "./evil.js" }, { name: "bad\nname" }]) {
    badResult({ ...reply, manifest: { ...manifest, ...patch } }, show);
  }
  badResult({ ...reply, entry: { ...entry(), sourceState: "unavailable" } }, show);
  badResult({ ...reply, entry: { ...entry(), target: next } }, show);
});

test("UI only accepts inert text and existing supported presets; unsupported mappings are explicit", () => {
  const reply = (ui: unknown) => ({ ...inventory(), entries: [{ ...entry(), ui: { state: "visible", target: first, contribution: ui } }] });
  const parsed = result(reply(contribution()), list);
  assert.ok(parsed.ok && parsed.action === "list");
  const ui = parsed.entries[0]!.ui;
  assert.ok(ui.state === "visible"); assert.match(ui.contribution.panels[0]!.body, /<img/);
  for (const patch of [{ theme: { accent: "#398675" } }, { html: "<p>" }, { url: "https://example.test" },
    { css: "body{}" }, { script: "x()" }, { appearance: { state: "supported", theme: "#398675" } },
    { layout: { state: "supported", preset: "split" } }, { layout: { state: "supported", preset: "custom" } },
    { pluginId: "other" }, { panels: [{ ...contribution().panels[0], onclick: "x()" }] },
    { slots: [{ ...contribution().slots[0], id: "greeting" }] }]) badResult(reply({ ...contribution(), ...patch }));
  for (const preset of ["default", "basic", "focus", "terminal-deck", "quad"]) {
    assert.ok(result(reply({ ...contribution(), appearance: { state: "supported", theme: "dragon" }, layout: { state: "supported", preset } }), list).ok);
  }
  assert.ok(result(reply({ ...contribution(), layout: { state: "unsupported", reason: "SPLIT_NOT_SUPPORTED" } }), list).ok);
});

test("exact data descriptors reject accessors, symbols, hidden/inherited properties and serialization hooks", () => {
  let calls = 0;
  const getter = () => { calls++; return first; };
  for (const input of [Object.create(install), Object.defineProperty({ ...install }, "target", { get: getter, enumerable: true }),
    Object.defineProperty({ ...install }, "hidden", { value: true }), { ...install, [Symbol()]: true },
    { ...install, toJSON() { calls++; return install; } },
    { ...install, target: Object.defineProperty({ ...first }, "id", { get: getter, enumerable: true }) }]) rejects(input);
  badResult({ ...inventory(), entries: Object.defineProperty([entry()], "0", { get: getter, enumerable: true }) });
  const ui = contribution();
  Object.defineProperty(ui.panels[0], "body", { get: getter, enumerable: true });
  badResult({ ...inventory(), entries: [{ ...visible(), ui: { state: "visible", target: first, contribution: ui } }] });
  assert.equal(calls, 0);
});

test("bounded collections reject holes, exotic arrays, duplicates and aggregate UTF-8 oversize", () => {
  for (const entries of [new Array(1), Object.assign([entry()], { path: "private" }), Array(65).fill(entry()), [entry(), entry()],
    Object.setPrototypeOf([entry()], null)]) badResult({ ...inventory(), entries });
  const reply = (panels: unknown) => ({ ...inventory(), entries: [{ ...visible(), ui: { state: "visible", target: first, contribution: { ...contribution(), panels } } }] });
  for (const panels of [new Array(1), Array(5).fill(contribution().panels[0]),
    [{ ...contribution().panels[0], body: "x".repeat(2049) }], [{ ...contribution().panels[0], body: "bad\ud800" }],
    [{ ...contribution().panels[0], body: "bad\u001b" }], [{ ...contribution().panels[0], body: "bad\u009b" }],
    Array.from({ length: 4 }, (_, i) => ({ ...contribution().panels[0], id: `panel-${i}`, body: "界".repeat(2000) }))]) badResult(reply(panels));
  const entries = Array.from({ length: 32 }, (_, i) => {
    const target = { ...first, id: `plugin-${i}` };
    return { ...entry(), target, installed: { state: "installed_unchanged", revision: target }, ui: { state: "visible", target,
      contribution: { ...contribution(), pluginId: target.id, panels: [{ ...contribution().panels[0], body: "x".repeat(2048) }] } } };
  });
  badResult({ ...inventory(), entries });
});

test("flat Desktop envelope validates JSON, exact canonical session and byte budget", () => {
  const input = { type: "plugins", sessionId: revision, content: JSON.stringify(update) };
  assert.deepEqual(command(input), input);
  for (const patch of [{ type: "skills_hub" }, { request: update }, { sessionId: revision.toUpperCase() },
    { sessionId: "../session" }, { content: update }, { content: "{" }, { content: " ".repeat(4097) },
    { content: JSON.stringify({ ...list, root: "/private" }) }]) assert.throws(() => command({ ...input, ...patch }), PluginManagementContractError);
});

test("public failures are finite codes without arbitrary exceptions or private fields", () => {
  for (const code of PLUGIN_MANAGEMENT_ERROR_CODES) {
    const failure = { ok: false, error: { code } }; assert.deepEqual(result(failure, list), failure);
  }
  for (const error of [{ code: "EACCES" }, { code: "BUSY", message: "/private" }, { code: "CONFLICT", stack: "secret" }]) badResult({ ok: false, error });
  badResult(receipt(enable));
});

test("real reviewed catalog pins and SDK manifest shape survive the product projection", async () => {
  // list() is pure: this unused root is never created or read by the test.
  const catalog = new ReviewedPluginCatalog("unused-contract-test-root");
  for (const reviewed of catalog.list()) {
    const bytes = await readFile(new URL(`../../catalog/plugins/${reviewed.id}/${reviewed.version}/plugin.json`, import.meta.url));
    assert.equal(createHash("sha256").update(bytes).digest("hex"), reviewed.sha256);
    const manifest = validatePluginManifest(JSON.parse(bytes.toString("utf8")) as unknown);
    const target = { source: "bundled", id: reviewed.id, version: reviewed.version, sha256: reviewed.sha256 } as const;
    const input = request({ ...show, id: target.id, version: target.version });
    const reply = { ok: true, action: "show", scope: "PROFILE", enablementRevision: null,
      entry: { target, sourceState: "available", installed: { state: "not_installed" }, enablement: { state: "disabled" }, ui: { state: "none" } }, manifest };
    assert.deepEqual(result(reply, input), reply);
  }
});

test("nested result and consent values are detached from input owners", () => {
  const source = { ...update, expectedEnabled: { ...first } };
  const parsed = request(source); source.expectedEnabled.sha256 = "c".repeat(64);
  assert.ok("expectedEnabled" in parsed); assert.equal(parsed.expectedEnabled?.sha256, first.sha256);
  const sourceReply = { ...inventory(), entries: [visible()] };
  const parsedReply = result(sourceReply, list); sourceReply.entries[0]!.ui.contribution.panels[0]!.body = "changed";
  assert.ok(parsedReply.ok && parsedReply.action === "list");
  const ui = parsedReply.entries[0]!.ui; assert.ok(ui.state === "visible"); assert.match(ui.contribution.panels[0]!.body, /<img/);
});
