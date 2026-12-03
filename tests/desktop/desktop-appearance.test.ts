import assert from "node:assert/strict";
import test from "node:test";
import { parseDesktopAppearance } from "../../dist/config.js";

const legacy = { compactLayout: false, sidebarRight: false, hudMode: false, sidebarWidth: 224, inspectorWidth: 340 };
test("appearance round-trips only supported app-specific pixel motion modes", () => {
  for (const pixelMotion of ["system", "animated", "reduced", "static"]) {
    const appearance = { ...legacy, customization: { pixelMotion } };
    assert.deepEqual(parseDesktopAppearance(appearance), appearance);
  }
  for (const pixelMotion of ["off", "fast", true, null, 0, {}, []]) {
    assert.throws(() => parseDesktopAppearance({ ...legacy, customization: { pixelMotion } }));
  }
});
test("appearance preserves legacy documents and round-trips bounded customization", () => {
  assert.deepEqual(parseDesktopAppearance(legacy), legacy);
  const appearance = { ...legacy, customization: { theme: "catppuccin", mode: "light", uiScale: 125, chatScale: 110, chatFont: "Georgia", terminalFont: "Menlo", introSplash: false, pet: "dragon", petSize: 75, petEnabled: true } };
  assert.deepEqual(parseDesktopAppearance(appearance), appearance);
});
test("appearance rejects unknown keys, non-finite/range values and unsafe font input", () => {
  for (const customization of [null, [], { unknown: true }, { theme: "remote-url" }, { mode: "auto" }, { uiScale: 400 }, { chatScale: 101 }, { petSize: -1 }, { messageTransparency: NaN }, { chatFont: "url(https://invalid.test/font)" }, { terminalFont: "x; color: red" }, { introSplash: "false" }, { pet: "download" }, { textDirection: "sideways" }, { chatFont: "x".repeat(129) }]) {
    assert.throws(() => parseDesktopAppearance({ ...legacy, customization }));
  }
});
