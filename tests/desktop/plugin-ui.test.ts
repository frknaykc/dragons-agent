import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import { ReviewedPluginCatalog } from "../../dist/plugin-catalog.js";
import { validatePluginUiContribution } from "../../dist/desktop/plugin-ui.js";
import { validatePluginManifest } from "../../dist/plugins.js";

const manifest = validatePluginManifest({ apiVersion: 1, id: "hello", version: "1.1.0", name: "Reviewed Hello", capabilities: ["tools"] });
const contribution = () => ({ pluginId: "hello", version: "1.1.0",
  panels: [{ id: "greeting", title: "Hello", slot: "sidebar", body: "<img src=x onerror=alert(1)>" }],
  slots: [{ id: "status", slot: "status", text: "<script>not executed</script>" }],
  theme: { accent: "#AAbbCC" }, layout: { preset: "focus" } });

test("Desktop plugin UI DTO permits only bounded inert text and enumerated placement/theme/layout", () => {
  const dto = validatePluginUiContribution(contribution(), manifest);
  assert.equal(dto.panels[0]?.body, "<img src=x onerror=alert(1)>");
  assert.equal(dto.slots[0]?.text, "<script>not executed</script>");
  assert.deepEqual(dto.theme, { accent: "#aabbcc" });
  assert.deepEqual(dto.layout, { preset: "focus" });
  for (const mutate of [
    (data: ReturnType<typeof contribution>) => Object.assign(data, { script: "./evil.js" }),
    (data: ReturnType<typeof contribution>) => Object.assign(data.panels[0]!, { html: "<iframe>" }),
    (data: ReturnType<typeof contribution>) => Object.assign(data.slots[0]!, { onclick: "run" }),
    (data: ReturnType<typeof contribution>) => Object.assign(data, { version: "1.0.0" }),
    (data: ReturnType<typeof contribution>) => Object.assign(data.panels[0]!, { slot: "browser" }),
    (data: ReturnType<typeof contribution>) => Object.assign(data.slots[0]!, { slot: "sidebar" }),
    (data: ReturnType<typeof contribution>) => Object.assign(data, { theme: { accent: "url(javascript:evil())" } }),
    (data: ReturnType<typeof contribution>) => Object.assign(data, { layout: { preset: "javascript:evil()" } }),
    (data: ReturnType<typeof contribution>) => Object.assign(data.panels[0]!, { body: "x".repeat(2049) }),
    (data: ReturnType<typeof contribution>) => Object.assign(data.slots[0]!, { text: "bad\ntext" }),
    (data: ReturnType<typeof contribution>) => Object.assign(data.slots[0]!, { id: "greeting" }),
    (data: ReturnType<typeof contribution>) => Object.assign(data, { panels: Array.from({ length: 5 }, () => data.panels[0]) }),
  ]) {
    const data = contribution(); mutate(data);
    assert.throws(() => validatePluginUiContribution(data, manifest));
  }
  assert.throws(() => validatePluginUiContribution({ ...contribution(), panels: [new Date()] }, manifest));
  assert.throws(() => validatePluginUiContribution({ ...contribution(), panels: [Object.assign(Object.create(null), { id: "__proto__", title: "x", slot: "sidebar", body: "x" })] }, manifest));
});

test("only intact installed reviewed versions yield Desktop UI, with no manifest-supplied code", async () => {
  const root = await mkdtemp(join(tmpdir(), "dragons-plugin-ui-"));
  try {
    const catalog = new ReviewedPluginCatalog(join(root, "plugins"));
    assert.deepEqual(await catalog.listInstalledUi(), []);
    await catalog.install("hello", "1.0.0");
    assert.deepEqual(await catalog.listInstalledUi(), []);
    await catalog.update("hello", "1.1.0");
    const [ui] = await catalog.listInstalledUi();
    assert.ok(ui);
    assert.equal(ui.pluginId, "hello");
    assert.equal(ui.version, "1.1.0");
    assert.deepEqual(ui.panels.map(({ slot }) => slot), ["sidebar"]);
    assert.deepEqual(ui.slots.map(({ slot }) => slot), ["status"]);
    assert.deepEqual(ui.layout, { preset: "default" });
    (ui.panels[0] as { body: string }).body = "mutated";
    assert.notEqual((await catalog.listInstalledUi())[0]?.panels[0]?.body, "mutated");
    const path = join(root, "plugins", "hello", "plugin.json");
    const original = await readFile(path);
    await writeFile(path, JSON.stringify({ ...JSON.parse(original.toString("utf8")), renderer: "file:///evil.js" }));
    await assert.rejects(catalog.listInstalledUi(), { code: "CORRUPT_INSTALLATION" });
    await writeFile(path, JSON.stringify({ ...JSON.parse(original.toString("utf8")), name: "Modified Hello" }));
    await assert.rejects(catalog.listInstalledUi(), { code: "MODIFIED_INSTALLATION" });
    await writeFile(path, original);
    await catalog.remove("hello");
    assert.deepEqual(await catalog.listInstalledUi(), []);
  } finally { await rm(root, { recursive: true, force: true }); }
});
