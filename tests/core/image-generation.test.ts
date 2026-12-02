import assert from "node:assert/strict";
import test from "node:test";
import { mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { deflateSync } from "node:zlib";
import { createImageArtifact, validateGeneratedPng } from "../../dist/image-generation.js";

function chunk(type: string, data: Buffer): Buffer {
  const length = Buffer.alloc(4); length.writeUInt32BE(data.length);
  const payload = Buffer.concat([Buffer.from(type), data]);
  let crc = 0xffffffff;
  for (const byte of payload) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
  }
  const checksum = Buffer.alloc(4); checksum.writeUInt32BE((crc ^ 0xffffffff) >>> 0);
  return Buffer.concat([length, payload, checksum]);
}
function png(): Buffer {
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(1, 0); ihdr.writeUInt32BE(1, 4); ihdr[8] = 8; ihdr[9] = 6;
  return Buffer.concat([Buffer.from("89504e470d0a1a0a", "hex"), chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(Buffer.from([0, 255, 0, 0, 255]))), chunk("IEND", Buffer.alloc(0))]);
}

test("WRITE approval precedes generation and workspace delivery", async () => {
  const root = await mkdtemp(join(tmpdir(), "image-gen-"));
  const calls: string[] = [];
  try {
    const artifact = await createImageArtifact({ workspace: root, filename: "preview.png", prompt: "A bird",
      authorize: async (scope) => { assert.deepEqual(scope, { operation: "WRITE", path: "preview.png" }); calls.push("approve"); return true; },
      generator: { generate: async (request) => { assert.equal(request.prompt, "A bird"); calls.push("generate"); return png(); } },
    });
    assert.deepEqual(calls, ["approve", "generate"]);
    assert.deepEqual(await readFile(artifact.path), png());
    assert.equal(artifact.bytes, png().length);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test("denial and invalid input fail before provider invocation", async () => {
  const root = await mkdtemp(join(tmpdir(), "image-gen-"));
  let invoked = 0;
  const generator = { generate: async () => { invoked++; return png(); } };
  try {
    await assert.rejects(createImageArtifact({ workspace: root, filename: "safe.png", prompt: "A bird", authorize: async () => false, generator }), /approval/i);
    await assert.rejects(createImageArtifact({ workspace: root, filename: "../escape.png", prompt: "A bird", authorize: async () => true, generator }), /filename/i);
    await assert.rejects(createImageArtifact({ workspace: root, filename: "safe.png", prompt: " ", authorize: async () => true, generator }), /prompt/i);
    assert.equal(invoked, 0);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test("exclusive artifact creation refuses symlinks and existing files", async () => {
  const root = await mkdtemp(join(tmpdir(), "image-gen-"));
  const outside = await mkdtemp(join(tmpdir(), "image-outside-"));
  const opts = { workspace: root, filename: "safe.png", prompt: "A bird", authorize: async () => true, generator: { generate: async () => png() } };
  try {
    await writeFile(join(root, "safe.png"), "original");
    await assert.rejects(createImageArtifact(opts), /exists|destination/i);
    assert.equal(await readFile(join(root, "safe.png"), "utf8"), "original");
    await symlink(join(outside, "external.png"), join(root, "link.png"));
    await assert.rejects(createImageArtifact({ ...opts, filename: "link.png" }), /exists|destination/i);
    await assert.rejects(readFile(join(outside, "external.png")));
  } finally { await rm(root, { recursive: true, force: true }); await rm(outside, { recursive: true, force: true }); }
});

test("PNG signature, checksums, structure, dimensions and bound are validated before delivery", async () => {
  const good = png(); validateGeneratedPng(good);
  const ihdr = good.subarray(8, 33);
  const fakeCompressed = Buffer.concat([Buffer.from("89504e470d0a1a0a", "hex"), ihdr,
    chunk("IDAT", Buffer.from("not deflate")), chunk("IEND", Buffer.alloc(0))]);
  for (const bad of [Buffer.from("not an image"), good.subarray(0, -1), Buffer.concat([good, Buffer.from([0])]),
    Buffer.from(good), fakeCompressed, Buffer.alloc(8 * 1024 * 1024 + 1)]) {
    if (bad.length === good.length) bad[20] ^= 1;
    assert.throws(() => validateGeneratedPng(bad), /PNG|image/i);
  }
  const root = await mkdtemp(join(tmpdir(), "image-gen-"));
  try {
    await assert.rejects(createImageArtifact({ workspace: root, filename: "bad.png", prompt: "A bird", authorize: async () => true,
      generator: { generate: async () => Buffer.from("not an image") } }), /PNG|image/i);
    await assert.rejects(readFile(join(root, "bad.png")));
  } finally { await rm(root, { recursive: true, force: true }); }
});

test("generation deadline aborts a stalled provider without writing", async () => {
  const root = await mkdtemp(join(tmpdir(), "image-gen-"));
  let capturedSignal: AbortSignal | undefined;
  try {
    await assert.rejects(createImageArtifact({ workspace: root, filename: "late.png", prompt: "A bird", timeoutMs: 10,
      authorize: async () => true, generator: { generate: async ({ signal }) => { capturedSignal = signal; return new Promise<Uint8Array>(() => {}); } },
    }), /cancel|timed out/i);
    assert.equal(capturedSignal?.aborted, true);
    await assert.rejects(readFile(join(root, "late.png")));
  } finally { await rm(root, { recursive: true, force: true }); }
});

test("cancellation before approval and during generation never writes", async () => {
  const root = await mkdtemp(join(tmpdir(), "image-gen-"));
  const controller = new AbortController();
  let invoked = 0;
  try {
    controller.abort();
    await assert.rejects(createImageArtifact({ workspace: root, filename: "a.png", prompt: "A bird", signal: controller.signal,
      authorize: async () => true, generator: { generate: async () => { invoked++; return png(); } } }), /cancel/i);
    assert.equal(invoked, 0);
    const during = new AbortController();
    await assert.rejects(createImageArtifact({ workspace: root, filename: "b.png", prompt: "A bird", signal: during.signal,
      authorize: async () => true, generator: { generate: async () => { during.abort(); return png(); } } }), /cancel/i);
    await assert.rejects(readFile(join(root, "b.png")));
  } finally { await rm(root, { recursive: true, force: true }); }
});
