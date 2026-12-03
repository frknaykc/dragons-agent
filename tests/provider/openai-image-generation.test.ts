import assert from "node:assert/strict";
import test from "node:test";
import { createOpenAIImageGenerator } from "../../dist/provider/openai-image-generation.js";

test("OpenAI images requests one PNG with a fixed model and propagates cancellation", async () => {
  const calls: unknown[] = [];
  const generator = createOpenAIImageGenerator({ generateImpl: async (params, opts) => {
    calls.push(params);
    assert.equal(opts.signal.aborted, false);
    return { data: [{ b64_json: Buffer.from("fixture").toString("base64") }] };
  } });
  const controller = new AbortController();
  assert.equal(Buffer.from(await generator.generate({ prompt: "A bird", signal: controller.signal })).toString(), "fixture");
  assert.deepEqual(calls, [{ model: "gpt-image-1", prompt: "A bird", n: 1, output_format: "png", stream: false }]);
  controller.abort();
  await assert.rejects(generator.generate({ prompt: "A bird", signal: controller.signal }), /cancel/i);
  assert.equal(calls.length, 1);
});

test("provider rejects URLs, multiple images, malformed and oversized base64 without dereferencing", async () => {
  for (const response of [
    { data: [{ url: "https://127.0.0.1/secret" }] },
    { data: [{ b64_json: "AA==" }, { b64_json: "AA==" }] },
    { data: [{ b64_json: "%%%" }] },
    { data: [{ b64_json: "A".repeat(12 * 1024 * 1024) }] },
  ]) {
    const generator = createOpenAIImageGenerator({ generateImpl: async () => response });
    await assert.rejects(generator.generate({ prompt: "A bird", signal: new AbortController().signal }), /failed/i);
  }
});

test("provider errors cannot leak credentials or private prompt", async () => {
  const generator = createOpenAIImageGenerator({ generateImpl: async () => {
    throw new Error("Bearer secret-key private prompt");
  } });
  await assert.rejects(generator.generate({ prompt: "private prompt", signal: new AbortController().signal }), (error: Error) => {
    assert.equal(error.message, "OpenAI image generation failed.");
    return true;
  });
});
