import assert from "node:assert/strict";
import test from "node:test";
import { parseBrowserConfig, parseDragonsConfig } from "../../dist/config.js";

const pinnedImage = `dragons-browser@sha256:${"a".repeat(64)}`;

test("browser config requires an explicit immutable image and public HTTPS origin list", () => {
  assert.deepEqual(parseBrowserConfig({ image: pinnedImage, allowedOrigins: ["https://docs.example.org"] }), {
    image: pinnedImage, allowedOrigins: ["https://docs.example.org"],
  });
  assert.equal(parseDragonsConfig({ browser: { image: pinnedImage, allowedOrigins: ["https://docs.example.org"] } }).browser?.image, pinnedImage);
  assert.deepEqual(parseBrowserConfig({ image: pinnedImage, allowedOrigins: ["https://docs.example.org"], allowUnmaskedScreenshots: true }),
    { image: pinnedImage, allowedOrigins: ["https://docs.example.org"], allowUnmaskedScreenshots: true });
  for (const invalid of ["true", 1, null, {}, []])
    assert.throws(() => parseBrowserConfig({ image: pinnedImage, allowedOrigins: ["https://docs.example.org"], allowUnmaskedScreenshots: invalid }));
  for (const image of ["node:22-bookworm", "--network=host", "anything@sha256:abc", ""])
    assert.throws(() => parseBrowserConfig({ image, allowedOrigins: ["https://docs.example.org"] }));
  for (const origin of ["http://docs.example.org", "https://docs.example.org/path", "https://docs.example.org:443", "https://user:pass@docs.example.org", "https://127.0.0.1", "https://localhost", "https://docs.example.org@localhost", "https://docs.example.org.", "https://bad..example.org", "https://docs.example.org?q=x"])
    assert.throws(() => parseBrowserConfig({ image: pinnedImage, allowedOrigins: [origin] }), origin);
  assert.throws(() => parseBrowserConfig({ image: pinnedImage, allowedOrigins: [] }));
  assert.throws(() => parseBrowserConfig({ image: pinnedImage, allowedOrigins: ["https://docs.example.org", "https://docs.example.org"] }));
  assert.throws(() => parseBrowserConfig({ image: pinnedImage, allowedOrigins: ["https://docs.example.org"], network: "host" }));
});
