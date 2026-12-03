import { posix } from "node:path";
import { recognizePage } from "./document-ocr.js";
import { SaxesParser, type SaxesTag } from "saxes";
import yauzl, { type Entry, type ZipFile } from "yauzl";

export const MAX_DOCUMENT_BYTES = 12 * 1024 * 1024;
const MAX_ARCHIVE_ENTRIES = 4096;
const MAX_ARCHIVE_TOTAL_BYTES = 32 * 1024 * 1024;
const MAX_PART_BYTES = 2 * 1024 * 1024;
const MAX_TEXT_BYTES = 1024 * 1024;
const decoder = new TextDecoder("utf-8", { fatal: true });

export function isDocument(path: string): boolean {
  return /\.(pdf|docx|pptx|xlsx|odt|ods|odp|epub)$/i.test(path);
}

type Format = "docx" | "pptx" | "xlsx" | "odt" | "ods" | "odp" | "epub";

function wanted(format: Format, name: string): boolean {
  if (format === "docx") return name === "[Content_Types].xml" || name === "word/document.xml";
  if (format === "pptx") return name === "[Content_Types].xml" || /^ppt\/slides\/slide\d+\.xml$/.test(name);
  if (format === "xlsx") return name === "[Content_Types].xml" || name === "xl/sharedStrings.xml" || /^xl\/worksheets\/[^/]+\.xml$/.test(name);
  if (format === "epub") return name === "mimetype" || name === "META-INF/container.xml" || /\.(opf|xhtml|html)$/i.test(name);
  return name === "mimetype" || name === "content.xml";
}

async function readArchive(bytes: Buffer, format: Format, signal?: AbortSignal): Promise<Map<string, Buffer>> {
  const archive = await new Promise<ZipFile>((resolve, reject) => {
    yauzl.fromBuffer(bytes, { lazyEntries: true, strictFileNames: true, validateEntrySizes: true, autoClose: false }, (error, zip) => {
      if (error || !zip) reject(error ?? new Error("Invalid ZIP archive."));
      else resolve(zip);
    });
  });
  try {
    return await new Promise<Map<string, Buffer>>((resolve, reject) => {
      const parts = new Map<string, Buffer>();
      const seen = new Set<string>();
      let count = 0;
      let total = 0;
      let settled = false;
      const fail = (error: Error) => { if (!settled) { settled = true; reject(error); archive.close(); } };
      archive.on("error", fail);
      archive.on("end", () => { if (!settled) { settled = true; resolve(parts); } });
      archive.on("entry", (entry: Entry) => {
        if (signal?.aborted) return fail(new Error("Document extraction cancelled."));
        const name = entry.fileName;
        if (++count > MAX_ARCHIVE_ENTRIES || name.startsWith("/") || name.includes("\\") || name.includes("\0")
          || name.split("/").some((part) => part === "..") || seen.has(name) || entry.generalPurposeBitFlag & 1) {
          return fail(new Error("Invalid or unsupported document archive."));
        }
        seen.add(name);
        total += entry.uncompressedSize;
        if (total > MAX_ARCHIVE_TOTAL_BYTES) return fail(new Error("Document archive exceeds the extraction limit."));
        if (!wanted(format, name)) { archive.readEntry(); return; }
        if (entry.uncompressedSize > MAX_PART_BYTES) return fail(new Error("Document part exceeds the extraction limit."));
        archive.openReadStream(entry, (error, stream) => {
          if (error || !stream) return fail(error ?? new Error("Invalid document part."));
          const chunks: Buffer[] = [];
          let size = 0;
          stream.on("error", fail);
          stream.on("data", (chunk: Buffer) => {
            size += chunk.length;
            if (size > MAX_PART_BYTES || signal?.aborted) {
              fail(new Error("Document extraction limit or cancellation reached."));
              stream.destroy();
              return;
            }
            chunks.push(chunk);
          });
          stream.on("end", () => {
            if (settled) return;
            parts.set(name, Buffer.concat(chunks));
            archive.readEntry();
          });
        });
      });
      archive.readEntry();
    });
  } finally {
    archive.close();
  }
}

function xml(part: Buffer): string { return decoder.decode(part); }

function parseXml(content: string, callbacks: {
  open?: (tag: SaxesTag) => void;
  text?: (text: string) => void;
  close?: (name: string) => void;
}): void {
  const parser = new SaxesParser({ xmlns: false });
  parser.on("doctype", () => { throw new Error("Document type declarations are not supported."); });
  parser.on("opentag", (tag) => callbacks.open?.(tag));
  parser.on("text", (text) => callbacks.text?.(text));
  parser.on("closetag", (tag) => callbacks.close?.(tag.name));
  parser.write(content).close();
}

class TextCollector {
  private size = 0;
  private parts: string[] = [];
  add(text: string): void {
    this.size += Buffer.byteLength(text);
    if (this.size > MAX_TEXT_BYTES) throw new Error("Document text exceeds the extraction limit.");
    this.parts.push(text);
  }
  value(): string { return this.parts.join("").replace(/[ \t]+\n/g, "\n").trim(); }
}

function officeText(content: string, format: Format, collector: TextCollector): void {
  const textTag = format === "docx" ? "w:t" : format === "pptx" ? "a:t" : "text:p";
  const paragraph = format === "docx" ? "w:p" : format === "pptx" ? "a:p" : "text:p";
  let inside = false;
  parseXml(content, {
    open: (tag) => {
      if (tag.name === textTag) inside = true;
      if (format === "docx" && tag.name === "w:tab") collector.add("\t");
      if (format === "docx" && tag.name === "w:br") collector.add("\n");
    },
    text: (text) => { if (inside) collector.add(text); },
    close: (name) => {
      if (name === textTag) inside = false;
      if (name === paragraph) collector.add("\n");
    },
  });
}

function sheetText(content: string, shared: string[], collector: TextCollector): void {
  let cellType = "";
  let field = "";
  let value = "";
  parseXml(content, {
    open: (tag) => {
      if (tag.name === "c") { cellType = String(tag.attributes.t ?? ""); value = ""; }
      if (tag.name === "v" || tag.name === "t") field = tag.name;
    },
    text: (text) => { if (field) value += text; },
    close: (name) => {
      if (name === field) field = "";
      if (name === "c") {
        if (cellType === "s") {
          const index = Number(value);
          if (!Number.isSafeInteger(index) || index < 0 || index >= shared.length) throw new Error("Invalid shared string index.");
          value = shared[index]!;
        }
        collector.add(`${value}\t`);
      }
      if (name === "row") collector.add("\n");
    },
  });
}

function sharedStrings(content: string): string[] {
  const strings: string[] = [];
  let inText = false;
  let value = "";
  parseXml(content, {
    open: (tag) => { if (tag.name === "si") value = ""; if (tag.name === "t") inText = true; },
    text: (text) => { if (inText) value += text; },
    close: (name) => { if (name === "t") inText = false; if (name === "si") strings.push(value); },
  });
  return strings;
}

function epubText(content: string, collector: TextCollector): void {
  let body = 0;
  let skip = 0;
  parseXml(content, {
    open: (tag) => {
      const name = tag.name.toLowerCase().replace(/^.*:/, "");
      if (name === "body") body++;
      if (["script", "style", "svg", "head"].includes(name)) skip++;
      if (body && !skip && name === "br") collector.add("\n");
    },
    text: (text) => { if (body && !skip) collector.add(text); },
    close: (tagName) => {
      const name = tagName.toLowerCase().replace(/^.*:/, "");
      if (body && !skip && ["p", "div", "h1", "h2", "h3", "li", "tr"].includes(name)) collector.add("\n");
      if (["script", "style", "svg", "head"].includes(name)) skip--;
      if (name === "body") body--;
    },
  });
}

function epubChapters(parts: Map<string, Buffer>): string[] {
  const container = parts.get("META-INF/container.xml");
  if (!container) throw new Error("Missing EPUB container.");
  let opfPath = "";
  parseXml(xml(container), { open: (tag) => {
    if (tag.name === "rootfile" && typeof tag.attributes["full-path"] === "string") opfPath = tag.attributes["full-path"];
  } });
  const opf = parts.get(opfPath);
  if (!opf) throw new Error("Missing EPUB package.");
  const manifest = new Map<string, string>();
  const spine: string[] = [];
  parseXml(xml(opf), { open: (tag) => {
    if (tag.name === "item" && typeof tag.attributes.id === "string" && typeof tag.attributes.href === "string"
      && ["application/xhtml+xml", "text/html"].includes(String(tag.attributes["media-type"]))) {
      const path = posix.normalize(posix.join(posix.dirname(opfPath), tag.attributes.href));
      if (path.startsWith("../") || path.startsWith("/") || path.includes("?") || path.includes("#")) throw new Error("Invalid EPUB chapter path.");
      manifest.set(tag.attributes.id, path);
    }
    if (tag.name === "itemref" && typeof tag.attributes.idref === "string") spine.push(tag.attributes.idref);
  } });
  if (spine.length > MAX_ARCHIVE_ENTRIES) throw new Error("EPUB spine exceeds the extraction limit.");
  return spine.map((id) => {
    const path = manifest.get(id);
    if (!path || !parts.has(path)) throw new Error("Missing EPUB chapter.");
    return path;
  });
}

async function extractArchive(bytes: Buffer, format: Format, signal?: AbortSignal): Promise<string> {
  const parts = await readArchive(bytes, format, signal);
  const collector = new TextCollector();
  if (["docx", "pptx", "xlsx"].includes(format) && !parts.has("[Content_Types].xml")) throw new Error("Missing Office package manifest.");
  if (["odt", "ods", "odp"].includes(format) && xml(parts.get("mimetype") ?? Buffer.alloc(0)) !== `application/vnd.oasis.opendocument.${format === "odt" ? "text" : format === "ods" ? "spreadsheet" : "presentation"}`) throw new Error("Invalid OpenDocument package.");
  if (format === "epub" && xml(parts.get("mimetype") ?? Buffer.alloc(0)) !== "application/epub+zip") throw new Error("Invalid EPUB package.");
  if (format === "docx") {
    const part = parts.get("word/document.xml");
    if (!part) throw new Error("Missing Word document body.");
    officeText(xml(part), format, collector);
  } else if (format === "pptx") {
    const slides = [...parts.keys()].filter((name) => /^ppt\/slides\/slide\d+\.xml$/.test(name)).sort((a, b) => Number(a.match(/\d+(?=\.xml$)/)?.[0]) - Number(b.match(/\d+(?=\.xml$)/)?.[0]));
    if (!slides.length) throw new Error("Missing PowerPoint slides.");
    for (const name of slides) { collector.add(`[${name}]\n`); officeText(xml(parts.get(name)!), format, collector); }
  } else if (format === "xlsx") {
    const sheets = [...parts.keys()].filter((name) => /^xl\/worksheets\/[^/]+\.xml$/.test(name)).sort();
    if (!sheets.length) throw new Error("Missing Excel worksheets.");
    const strings = parts.has("xl/sharedStrings.xml") ? sharedStrings(xml(parts.get("xl/sharedStrings.xml")!)) : [];
    for (const name of sheets) { collector.add(`[${name}]\n`); sheetText(xml(parts.get(name)!), strings, collector); }
  } else if (format === "epub") {
    for (const name of epubChapters(parts)) { collector.add(`[${name}]\n`); epubText(xml(parts.get(name)!), collector); collector.add("\n"); }
  } else {
    const part = parts.get("content.xml");
    if (!part) throw new Error("Missing OpenDocument body.");
    officeText(xml(part), format, collector);
  }
  if (!collector.value()) throw new Error("Document has no extractable text.");
  return collector.value();
}

type OcrRunner = (png: Buffer, signal?: AbortSignal) => Promise<string>;

/** Small local PDF text preview: no browser PDF renderer, canvas, OCR or external process. */
export async function extractPdfTextPreview(bytes: Buffer): Promise<string> {
  if (bytes.length > 256 * 1024 || !/^%PDF-[0-9]\.[0-9]/.test(bytes.subarray(0, 8).toString("ascii"))) {
    throw new Error("PDF preview unavailable.");
  }
  const { getDocument } = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const task = getDocument({ data: new Uint8Array(bytes), isEvalSupported: false, useSystemFonts: false, disableFontFace: true, verbosity: 0 });
  try {
    const pdf = await task.promise;
    if (pdf.numPages < 1 || pdf.numPages > 4) throw new Error("PDF preview unavailable.");
    let text = "";
    for (let page = 1; page <= pdf.numPages; page++) {
      const content = await (await pdf.getPage(page)).getTextContent();
      for (const item of content.items) {
        if (!("str" in item)) continue;
        text += `${item.str}${item.hasEOL ? "\n" : " "}`;
        if (Buffer.byteLength(text) > 2_048) throw new Error("PDF preview unavailable.");
      }
    }
    if (!text.trim()) throw new Error("PDF preview unavailable.");
    return text.trim();
  } catch { throw new Error("PDF preview unavailable."); }
  finally { await task.destroy(); }
}

async function extractPdf(bytes: Buffer, signal?: AbortSignal, ocr: OcrRunner = recognizePage): Promise<string> {
  if (!/^%PDF-[0-9]\.[0-9]/.test(bytes.subarray(0, 8).toString("ascii"))) throw new Error("Invalid PDF header.");
  const { getDocument } = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const task = getDocument({ data: new Uint8Array(bytes), isEvalSupported: false, useSystemFonts: false, disableFontFace: true, verbosity: 0 });
  try {
    const pdf = await task.promise;
    if (pdf.numPages > 128) throw new Error("PDF exceeds the page limit.");
    const collector = new TextCollector();
    let ocrPages = 0;
    for (let page = 1; page <= pdf.numPages; page++) {
      if (signal?.aborted) throw new Error("Document extraction cancelled.");
      const pdfPage = await pdf.getPage(page);
      const content = await pdfPage.getTextContent();
      const text = content.items.filter((item) => "str" in item).map((item) => "str" in item ? item.str : "").join("").trim();
      collector.add(`[Page ${page}]\n`);
      if (text) {
        for (const item of content.items) if ("str" in item) collector.add(`${item.str}${item.hasEOL ? "\n" : " "}`);
      } else {
        if (++ocrPages > 8) throw new Error("PDF exceeds the eight-page OCR limit.");
        const viewport = pdfPage.getViewport({ scale: 1 });
        if (viewport.width * viewport.height > 4_000_000) throw new Error("PDF page exceeds the OCR pixel limit.");
        const scale = Math.min(2, Math.sqrt(4_000_000 / (viewport.width * viewport.height)));
        const rendered = pdfPage.getViewport({ scale });
        const { createCanvas } = await import("@napi-rs/canvas");
        const canvas = createCanvas(Math.ceil(rendered.width), Math.ceil(rendered.height));
        const context = canvas.getContext("2d");
        const render = pdfPage.render({ canvasContext: context as unknown as CanvasRenderingContext2D, viewport: rendered });
        const cancel = () => render.cancel();
        signal?.addEventListener("abort", cancel, { once: true });
        if (signal?.aborted) cancel();
        try { await render.promise; } finally { signal?.removeEventListener("abort", cancel); }
        if (signal?.aborted) throw new Error("Document extraction cancelled.");
        const recognized = (await ocr(canvas.toBuffer("image/png"), signal)).trim();
        if (signal?.aborted) throw new Error("Document extraction cancelled.");
        if (!recognized) throw new Error("OCR found no readable text on a scanned PDF page.");
        collector.add(`[OCR: page ${page}, review for accuracy]\n${recognized}`);
      }
      collector.add("\n");
    }
    return collector.value();
  } finally {
    await task.destroy();
  }
}

/** Local, read-only extraction; errors never include source bytes or parser diagnostics. */
export async function extractDocument(path: string, bytes: Buffer, signal?: AbortSignal, ocr?: OcrRunner): Promise<string> {
  if (bytes.length > MAX_DOCUMENT_BYTES) throw new Error("Document exceeds the 12 MiB input limit.");
  if (signal?.aborted) throw new Error("Document extraction cancelled.");
  try {
    const format = path.toLowerCase().split(".").at(-1);
    return format === "pdf" ? await extractPdf(bytes, signal, ocr) : await extractArchive(bytes, format as Format, signal);
  } catch (error: unknown) {
    if (signal?.aborted) throw new Error("Document extraction cancelled.");
    if (error instanceof Error && [
      "Document extraction cancelled.", "Document archive exceeds the extraction limit.",
      "Document part exceeds the extraction limit.", "Document text exceeds the extraction limit.",
      "Document has no extractable text.", "PDF exceeds the page limit.",
      "PDF exceeds the eight-page OCR limit.", "PDF page exceeds the OCR pixel limit.",
      "OCR unavailable: install Tesseract with English language data.",
      "OCR failed or was cancelled.", "OCR failed; check that Tesseract and English language data are available.",
      "OCR exceeded the 20-second page limit.", "OCR output exceeds the extraction limit.",
      "OCR found no readable text on a scanned PDF page.", "Invalid PDF header.",
    ].includes(error.message)) throw error;
    throw new Error("Document could not be extracted (invalid or unsupported content).");
  }
}
