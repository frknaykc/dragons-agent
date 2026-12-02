import assert from "node:assert/strict";
import { mkdtemp, writeFile, mkdir, symlink, link, rm, realpath } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { createAttachmentTool } from "../../dist/artifacts.js";
import { TerminalRenderer } from "../../dist/terminal/renderer.js";

test("local attachment exposes only bounded metadata and safe text preview", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "dragons-artifacts-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  await mkdir(join(root, "out"));
  await writeFile(join(root, "out", "report.md"), "Report\nDetails\n");
  const tool = createAttachmentTool(root);
  assert.equal(tool.operation, "READ");
  const result = await tool.execute({ path: "out/report.md" });
  assert.deepEqual(result, { ok: true, output: "Local attachment: out/report.md (15 bytes, text/markdown).",
    artifact: { path: "out/report.md", absolutePath: join(await realpath(root), "out", "report.md"), mimeType: "text/markdown", bytes: 15, preview: "Report\nDetails\n" } });
  let output = "";
  const renderer = new TerminalRenderer({ write: (text) => { output += text; }, isTTY: false, color: false, width: 80 });
  renderer.renderToolCompleted("attach_file", true, undefined, undefined, undefined, result.artifact);
  assert.match(output, /Attachment: out\/report\.md/);
  assert.match(output, /Preview:\nReport/);
  assert.match(output, /Open \/ download:/);
  renderer.dispose();
});

test("attachment rejects links, sensitive paths, escapes, oversized or mislabeled data", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "dragons-artifacts-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const outside = await mkdtemp(join(tmpdir(), "dragons-outside-"));
  t.after(() => rm(outside, { recursive: true, force: true }));
  await writeFile(join(root, "normal.png"), "bad image");
  await writeFile(join(root, "big.txt"), Buffer.alloc(16 * 1024 * 1024 + 1));
  await writeFile(join(root, ".env"), "not a real secret");
  await symlink(join(outside, "escape.txt"), join(root, "soft.txt"));
  await link(join(root, "normal.png"), join(root, "hard.png"));
  const tool = createAttachmentTool(root);
  for (const path of ["../escape.txt", "/outside", ".env", "soft.txt", "hard.png", "big.txt", "normal.png", "missing.txt", "a/../b"]) {
    const result = await tool.execute({ path });
    assert.equal(result.ok, false, path);
    assert.equal(result.artifact, undefined);
    assert.doesNotMatch(result.output, /not a real secret/);
  }
  const controller = new AbortController(); controller.abort();
  assert.equal((await tool.execute({ path: "normal.png" }, { signal: controller.signal })).ok, false);
});
