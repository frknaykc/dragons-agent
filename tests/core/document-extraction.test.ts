import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { deflateSync } from "node:zlib";
import { createCanvas } from "@napi-rs/canvas";
import { mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { zipSync, strToU8 } from "fflate";

import { createReadTools } from "../../dist/tools.js";
import { extractDocument, extractPdfTextPreview } from "../../dist/document-extraction.js";

function archive(parts: Record<string, string>): Buffer {
  return Buffer.from(zipSync(Object.fromEntries(Object.entries(parts).map(([path, text]) => [path, strToU8(text)]))));
}

function pdfFixture(): Buffer {
  const stream = "BT /F1 12 Tf 50 750 Td (Hello PDF) Tj ET\n";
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
  data += `trailer\n<< /Size ${positions.length} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(data);
}

test("PDF preview extracts bounded text without opening a renderer or running OCR", async () => {
  assert.equal(await extractPdfTextPreview(pdfFixture()), "Hello PDF");
  await assert.rejects(extractPdfTextPreview(Buffer.from("%PDF-not-valid")));
  await assert.rejects(extractPdfTextPreview(Buffer.alloc(256 * 1024 + 1)));
});

const officeManifest = { "[Content_Types].xml": "<Types/>" };
const fixtures: Record<string, Buffer> = {
  "sample.pdf": pdfFixture(),
  "sample.docx": archive({ ...officeManifest, "word/document.xml": '<w:document xmlns:w="urn:w"><w:body><w:p><w:r><w:t>Hello Word</w:t></w:r></w:p></w:body></w:document>' }),
  "sample.pptx": archive({ ...officeManifest, "ppt/slides/slide2.xml": '<p:sld xmlns:p="urn:p" xmlns:a="urn:a"><a:p><a:r><a:t>Second Slide</a:t></a:r></a:p></p:sld>', "ppt/slides/slide1.xml": '<p:sld xmlns:p="urn:p" xmlns:a="urn:a"><a:p><a:r><a:t>First Slide</a:t></a:r></a:p></p:sld>' }),
  "sample.xlsx": archive({ ...officeManifest, "xl/sharedStrings.xml": "<sst><si><t>Hello Sheet</t></si></sst>", "xl/worksheets/sheet1.xml": '<worksheet><sheetData><row><c t="s"><v>0</v></c><c><v>42</v></c></row></sheetData></worksheet>' }),
  "sample.odt": archive({ mimetype: "application/vnd.oasis.opendocument.text", "content.xml": '<office:document xmlns:office="urn:office" xmlns:text="urn:text"><text:p>Hello OpenText</text:p></office:document>' }),
  "sample.ods": archive({ mimetype: "application/vnd.oasis.opendocument.spreadsheet", "content.xml": '<office:document xmlns:office="urn:office" xmlns:text="urn:text"><text:p>Hello OpenSheet</text:p></office:document>' }),
  "sample.odp": archive({ mimetype: "application/vnd.oasis.opendocument.presentation", "content.xml": '<office:document xmlns:office="urn:office" xmlns:text="urn:text"><text:p>Hello OpenSlides</text:p></office:document>' }),
  "sample.epub": archive({
    mimetype: "application/epub+zip",
    "META-INF/container.xml": '<container><rootfiles><rootfile full-path="OEBPS/content.opf"/></rootfiles></container>',
    "OEBPS/content.opf": '<package><manifest><item id="a" href="a.xhtml" media-type="application/xhtml+xml"/><item id="b" href="b.xhtml" media-type="application/xhtml+xml"/></manifest><spine><itemref idref="b"/><itemref idref="a"/></spine></package>',
    "OEBPS/a.xhtml": '<html><head><title>hidden</title></head><body><p>Second Chapter</p></body></html>',
    "OEBPS/b.xhtml": '<html><body><p>First Chapter</p><script>hidden script</script></body></html>',
  }),
};

test("read_file extracts text from PDF, Office, OpenDocument, and EPUB with line bounds", async () => {
  const workspace = await mkdtemp(join(tmpdir(), "dragons-doc-"));
  try {
    const read = (await createReadTools(workspace)).find((tool) => tool.name === "read_file")!;
    for (const [name, bytes] of Object.entries(fixtures)) {
      await writeFile(join(workspace, name), bytes);
      const result = await read.execute({ path: name });
      assert.equal(result.ok, true, `${name}: ${result.output}`);
      assert.match(result.output, /Hello|First (?:Slide|Chapter)/);
    }
    const slides = await read.execute({ path: "sample.pptx" });
    assert.ok(slides.output.indexOf("First Slide") < slides.output.indexOf("Second Slide"));
    const book = await read.execute({ path: "sample.epub" });
    assert.ok(book.output.indexOf("First Chapter") < book.output.indexOf("Second Chapter"));
    assert.equal(book.output.includes("hidden"), false);
    assert.deepEqual(await read.execute({ path: "sample.docx", startLine: 1, endLine: 1 }), { ok: true, output: "1:Hello Word" });
  } finally { await rm(workspace, { recursive: true, force: true }); }
});

test("read_file rejects corrupt, huge, external, or metadata-only documents", async () => {
  const workspace = await mkdtemp(join(tmpdir(), "dragons-doc-"));
  const outside = await mkdtemp(join(tmpdir(), "dragons-outside-"));
  try {
    const read = (await createReadTools(workspace)).find((tool) => tool.name === "read_file")!;
    await writeFile(join(workspace, "sample.pdf"), fixtures["sample.pdf"]!);
    await writeFile(join(workspace, "bad.pdf"), Buffer.from("%PDF-not-real secret"));
    await writeFile(join(workspace, "broken.pdf"), Buffer.from("%PDF-1.7\nsecret"));
    await writeFile(join(workspace, "bad.docx"), Buffer.from("not a zip secret"));
    await writeFile(join(workspace, "bomb.docx"), archive({ ...officeManifest, "word/document.xml": "x".repeat(2 * 1024 * 1024 + 1) }));
    await writeFile(join(workspace, "many.docx"), archive({ ...officeManifest, "word/document.xml": "<w:document/>", ...Object.fromEntries(Array.from({ length: 4096 }, (_, i) => [`unused/${i}`, "x"])) }));
    await writeFile(join(workspace, "invalid-xml.docx"), archive({ ...officeManifest, "word/document.xml": "<w:document><w:p></w:document>" }));
    await writeFile(join(workspace, "verbose.docx"), archive({ ...officeManifest, "word/document.xml": `<w:document><w:p><w:t>${"x".repeat(1024 * 1024 + 1)}</w:t></w:p></w:document>` }));
    await writeFile(join(workspace, "empty.docx"), archive({ ...officeManifest, "word/document.xml": "<w:document/>" }));
    await writeFile(join(workspace, "entity.docx"), archive({ ...officeManifest, "word/document.xml": '<!DOCTYPE a [<!ENTITY x SYSTEM "file:///etc/passwd">]><w:document><w:p><w:t>&x;</w:t></w:p></w:document>' }));
    await writeFile(join(workspace, "bad.epub"), archive({ mimetype: "application/epub+zip", "META-INF/container.xml": '<container><rootfile full-path="../secret.xhtml"/></container>' }));
    await writeFile(join(workspace, "large.pdf"), Buffer.alloc(12 * 1024 * 1024 + 1, 32));
    await writeFile(join(outside, "outside.pdf"), fixtures["sample.pdf"]!);
    await symlink(join(outside, "outside.pdf"), join(workspace, "linked.pdf"));
    for (const name of ["bad.pdf", "broken.pdf", "bad.docx", "bomb.docx", "many.docx", "invalid-xml.docx", "verbose.docx", "empty.docx", "entity.docx", "bad.epub", "large.pdf", "linked.pdf"]) {
      const result = await read.execute({ path: name });
      assert.equal(result.ok, false, name);
      assert.doesNotMatch(result.output, /secret|passwd|not a zip/);
    }
    assert.match((await read.execute({ path: "large.pdf" })).output, /input limit/);
    assert.match((await read.execute({ path: "linked.pdf" })).output, /working directory/);
    const controller = new AbortController(); controller.abort();
    assert.equal((await read.execute({ path: "sample.pdf" }, { signal: controller.signal })).ok, false);
  } finally {
    await rm(workspace, { recursive: true, force: true });
    await rm(outside, { recursive: true, force: true });
  }
});

function scannedPdfFixture(width = 400, height = 100): Buffer {
  const canvas = createCanvas(width, height);
  const context = canvas.getContext("2d");
  context.fillStyle = "white";
  context.fillRect(0, 0, width, height);
  context.fillStyle = "black";
  context.font = "bold 42px Arial";
  context.fillText("SCANNED", 24, 62);
  const pixels = context.getImageData(0, 0, width, height).data;
  const rgb = Buffer.alloc(width * height * 3);
  for (let i = 0; i < width * height; i++) {
    rgb[i * 3] = pixels[i * 4]!;
    rgb[i * 3 + 1] = pixels[i * 4 + 1]!;
    rgb[i * 3 + 2] = pixels[i * 4 + 2]!;
  }
  const compressed = deflateSync(rgb);
  const image = Buffer.concat([
    Buffer.from(`<< /Type /XObject /Subtype /Image /Width ${width} /Height ${height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /FlateDecode /Length ${compressed.length} >>\nstream\n`),
    compressed, Buffer.from("\nendstream"),
  ]);
  const stream = `q ${width} 0 0 ${height} 0 0 cm /Im0 Do Q\n`;
  const objects = [
    Buffer.from("<< /Type /Catalog /Pages 2 0 R >>"),
    Buffer.from("<< /Type /Pages /Kids [3 0 R] /Count 1 >>"),
    Buffer.from(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${width} ${height}] /Contents 4 0 R /Resources << /XObject << /Im0 5 0 R >> >> >>`),
    Buffer.from(`<< /Length ${stream.length} >>\nstream\n${stream}endstream`),
    image,
  ];
  const fragments = [Buffer.from("%PDF-1.4\n")];
  const positions = [0];
  let size = fragments[0]!.length;
  for (const [i, object] of objects.entries()) {
    positions.push(size);
    const item = Buffer.concat([Buffer.from(`${i + 1} 0 obj\n`), object, Buffer.from("\nendobj\n")]);
    fragments.push(item);
    size += item.length;
  }
  const xref = `xref\n0 ${positions.length}\n0000000000 65535 f \n${positions.slice(1).map((offset) => `${String(offset).padStart(10, "0")} 00000 n \n`).join("")}trailer\n<< /Size ${positions.length} /Root 1 0 R >>\nstartxref\n${size}\n%%EOF\n`;
  return Buffer.concat([...fragments, Buffer.from(xref)]);
}

test("scanned PDF pages render for bounded OCR, while text-layer pages skip OCR", async () => {
  let calls = 0;
  const scanned = scannedPdfFixture();
  const result = await extractDocument("scan.pdf", scanned, undefined, async (png) => {
    calls++;
    assert.ok(png.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])));
    return "SCANNED";
  });
  assert.match(result, /\[OCR: page 1, review for accuracy\]\nSCANNED/);
  assert.equal(calls, 1);
  assert.match(await extractDocument("text.pdf", pdfFixture(), undefined, async () => { throw new Error("OCR should not run"); }), /Hello PDF/);
  await assert.rejects(extractDocument("scan.pdf", scanned, undefined, async () => ""), /OCR found no readable text/);
  await assert.rejects(extractDocument("scan.pdf", scanned, undefined, async () => { throw new Error("OCR unavailable: install Tesseract with English language data."); }), /OCR unavailable/);
  const controller = new AbortController();
  await assert.rejects(extractDocument("scan.pdf", scanned, controller.signal, async () => { controller.abort(); return "stale"; }), /cancelled/);
  await assert.rejects(extractDocument("scan.pdf", scannedPdfFixture(2200, 1900), undefined, async () => "x"), /OCR pixel limit/);
});

test("read_file recognizes a scanned PDF with installed Tesseract", { skip: spawnSync("tesseract", ["--version"], { stdio: "ignore" }).status !== 0 }, async () => {
  const workspace = await mkdtemp(join(tmpdir(), "dragons-ocr-"));
  try {
    await writeFile(join(workspace, "scan.pdf"), scannedPdfFixture());
    const read = (await createReadTools(workspace)).find((tool) => tool.name === "read_file")!;
    const result = await read.execute({ path: "scan.pdf" });
    assert.equal(result.ok, true, result.output);
    assert.match(result.output, /SCANNED/i);
  } finally { await rm(workspace, { recursive: true, force: true }); }
});
