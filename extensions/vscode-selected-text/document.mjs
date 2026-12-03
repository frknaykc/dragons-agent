// Shared by the VS Code exporter and Desktop importer. No platform or I/O capabilities.
export const MAX_SELECTION_BYTES = 8192;
export const MAX_DOCUMENT_BYTES = 2 * MAX_SELECTION_BYTES + 64; // worst-case JSON escaping for the admitted alphabet

function validate(text) {
  if (typeof text !== "string" || text.length > MAX_SELECTION_BYTES || !text.trim()
    || new TextEncoder().encode(text).length > MAX_SELECTION_BYTES
    || /[\p{Cc}\p{Cf}\p{Cs}]/u.test(text.replace(/[\n\t]/g, ""))
    || text.trimStart().startsWith("/") || /@(?:file\(|folder\(|image\(|url\(|diff(?:\s|$))/.test(text)
    || /<(?:\/?[a-z][\w:-]*(?=[\s/>])|!|\?)/i.test(text)
    || /\b(?:[a-z][a-z\d+.-]*:\/\/|(?:javascript|data|command|vscode|file):)/i.test(text)) {
    throw new Error("Unsupported selected text.");
  }
}

export function encodeDocument(text) {
  validate(text);
  return new TextEncoder().encode(JSON.stringify({ version: 1, text }));
}

/** @param {ArrayBuffer} bytes @returns {string} */
export function decodeDocument(bytes) {
  if (!bytes.byteLength || bytes.byteLength > MAX_DOCUMENT_BYTES) throw new Error("Unsupported document.");
  const data = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
  const doc = JSON.parse(data);
  // Exact wire representation: no duplicate fields, extras, alternate encoding, or action metadata.
  const text = doc?.text;
  if (doc?.version !== 1 || data !== JSON.stringify({ version: 1, text })) throw new Error("Unsupported document.");
  validate(text);
  return text;
}
