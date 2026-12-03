import assert from "node:assert/strict";
import { mkdtemp, mkdir, rm, symlink, writeFile, link } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import { createDesktopWorkspaceBrowser } from "../../dist/desktop/workspace-browser.js";

function pdfFixture(text: string): Buffer {
  const stream = `BT /F1 12 Tf 50 750 Td (${text}) Tj ET\n`;
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 600 800] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>",
    `<< /Length ${Buffer.byteLength(stream)} >>\nstream\n${stream}endstream`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  ];
  let data = "%PDF-1.4\n";
  const positions = [0];
  for (const [i, object] of objects.entries()) {
    positions.push(Buffer.byteLength(data));
    data += `${i + 1} 0 obj\n${object}\nendobj\n`;
  }
  const xref = Buffer.byteLength(data);
  data += `xref\n0 ${positions.length}\n0000000000 65535 f \n`;
  for (const offset of positions.slice(1)) data += `${String(offset).padStart(10, "0")} 00000 n \n`;
  return Buffer.from(`${data}trailer\n<< /Size ${positions.length} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
}

test("workspace browser lists bounded safe entries and previews a text attachment without absolute paths", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "dragons-workspace-browser-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  await mkdir(join(root, "docs"));
  await writeFile(join(root, "docs", "note.txt"), "Safe preview\n");
  await writeFile(join(root, ".env"), "not for the UI");
  const browser = createDesktopWorkspaceBrowser(root);
  const top = await browser.list("");
  assert.deepEqual(top.entries, [{ name: "docs", path: "docs", kind: "directory" }]);
  assert.equal(top.truncated, false);
  const nested = await browser.list("docs");
  assert.deepEqual(nested.entries, [{ name: "note.txt", path: "docs/note.txt", kind: "file" }]);
  const preview = await browser.preview("docs/note.txt");
  assert.deepEqual(preview, { path: "docs/note.txt", mimeType: "text/plain", bytes: 13, preview: "Safe preview\n" });
  assert.deepEqual(await browser.pick(join(root, "docs", "note.txt")), preview);
  assert.equal(JSON.stringify(preview).includes(root), false);
  for (const selected of [root, join(root, ".env"), join(root, "docs", "..", ".env"), join(root, "..", "elsewhere")]) {
    await assert.rejects(browser.pick(selected));
  }
  for (const path of ["../etc/passwd", "/etc/passwd", "docs/../.env", "docs//note.txt", ".env", "docs\\note.txt"]) {
    await assert.rejects(browser.preview(path));
    await assert.rejects(browser.list(path));
  }
});

test("workspace browser hides links, hardlinks, private names and denies unsafe previews", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "dragons-workspace-browser-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  await mkdir(join(root, "visible"));
  await writeFile(join(root, "visible", "safe.txt"), "Clean\n");
  await writeFile(join(root, "visible", "auth.json"), "private");
  await symlink("visible", join(root, "alias"));
  await link(join(root, "visible", "safe.txt"), join(root, "linked.txt"));
  const browser = createDesktopWorkspaceBrowser(root);
  assert.deepEqual((await browser.list("")).entries.map((entry) => entry.name), ["visible"]);
  assert.deepEqual((await browser.list("visible")).entries.map((entry) => entry.name), []);
  await assert.rejects(browser.list("alias"));
  await assert.rejects(browser.preview("linked.txt"));
  await assert.rejects(browser.preview("visible/auth.json"));
  await assert.rejects(browser.preview("visible/safe.txt"));
  await assert.rejects(browser.pick(join(root, "alias", "safe.txt")));
  await assert.rejects(browser.pick(join(root, "linked.txt")));
});

test("workspace browser limits directory results and blocks secret-like preview content", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "dragons-workspace-browser-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  await Promise.all(Array.from({ length: 102 }, (_, index) => writeFile(join(root, `file-${String(index).padStart(3, "0")}.txt`), "ordinary")));
  await writeFile(join(root, "notes.txt"), "api_token=private");
  const browser = createDesktopWorkspaceBrowser(root);
  const list = await browser.list("");
  assert.equal(list.entries.length, 100);
  assert.equal(list.truncated, true);
  await assert.rejects(browser.preview("notes.txt"));
});

test("workspace browser bounds directory scanning even when entries are hidden", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "dragons-workspace-browser-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  await Promise.all(Array.from({ length: 1_025 }, (_, index) => writeFile(join(root, `.hidden-${index}`), "private")));
  const listing = await createDesktopWorkspaceBrowser(root).list("");
  assert.deepEqual(listing.entries, []);
  assert.equal(listing.truncated, true);
});

test("workspace browser inlines only bounded signature-checked PNG/JPEG files without disclosing paths", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "dragons-workspace-image-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLytQAAAABJRU5ErkJggg==", "base64");
  const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xd9]);
  await writeFile(join(root, "tiny.png"), png);
  await writeFile(join(root, "tiny.jpg"), jpeg);
  await writeFile(join(root, "fake.png"), "not a PNG");
  await writeFile(join(root, "cut.png"), png.subarray(0, 8));
  await writeFile(join(root, "large.png"), Buffer.concat([png, Buffer.alloc(256 * 1024)]));
  await symlink("tiny.png", join(root, "alias.png"));
  await link(join(root, "tiny.png"), join(root, "linked.png"));
  const browser = createDesktopWorkspaceBrowser(root);
  // A second link makes the original inaccessible as well; use a separate clean copy.
  await writeFile(join(root, "clean.png"), png);
  const image = await browser.preview("clean.png");
  assert.deepEqual(image, { path: "clean.png", mimeType: "image/png", bytes: png.length, imageBase64: png.toString("base64") });
  assert.equal(JSON.stringify(image).includes(root), false);
  assert.deepEqual(await browser.preview("tiny.jpg"), { path: "tiny.jpg", mimeType: "image/jpeg", bytes: jpeg.length, imageBase64: jpeg.toString("base64") });
  for (const path of ["fake.png", "cut.png", "large.png", "alias.png", "linked.png", "../tiny.png", ".env.png"]) {
    await assert.rejects(browser.preview(path));
  }
});

test("workspace browser previews bounded PDF text but rejects secret-like, corrupt, oversized and linked PDFs", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "dragons-workspace-pdf-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const pdf = pdfFixture("Hello PDF");
  await writeFile(join(root, "safe.pdf"), pdf);
  await writeFile(join(root, "private.pdf"), pdfFixture("api_token=private"));
  await writeFile(join(root, "bad.pdf"), "%PDF-1.4\ninvalid");
  await writeFile(join(root, "large.pdf"), Buffer.concat([pdf, Buffer.alloc(256 * 1024)]));
  await symlink("safe.pdf", join(root, "alias.pdf"));
  const browser = createDesktopWorkspaceBrowser(root);
  assert.deepEqual(await browser.preview("safe.pdf"), {
    path: "safe.pdf", mimeType: "application/pdf", bytes: pdf.length, preview: "Hello PDF",
  });
  for (const path of ["private.pdf", "bad.pdf", "large.pdf", "alias.pdf", ".env.pdf"]) {
    await assert.rejects(browser.preview(path));
  }
});
