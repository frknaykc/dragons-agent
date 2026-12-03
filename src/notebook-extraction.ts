const MAX_NOTEBOOK_BYTES = 8 * 1024 * 1024;
const MAX_NOTEBOOK_CELLS = 4096;

/** Returns source cells only: execution outputs and metadata are not part of the document text. */
export function extractNotebookSource(bytes: Buffer): string {
  if (bytes.length > MAX_NOTEBOOK_BYTES) throw new Error("Notebook exceeds the 8 MiB extraction limit.");
  let notebook: unknown;
  try { notebook = JSON.parse(bytes.toString("utf8")); }
  catch { throw new Error("Notebook is not valid JSON."); }
  if (!notebook || typeof notebook !== "object" || Array.isArray(notebook)
    || !("cells" in notebook) || !Array.isArray(notebook.cells)) {
    throw new Error("Notebook must contain a cells array.");
  }
  if (notebook.cells.length > MAX_NOTEBOOK_CELLS) throw new Error("Notebook exceeds the cell limit.");
  const sections: string[] = [];
  for (const [index, cell] of notebook.cells.entries()) {
    if (!cell || typeof cell !== "object" || Array.isArray(cell)
      || !("cell_type" in cell) || typeof cell.cell_type !== "string"
      || !["markdown", "code", "raw"].includes(cell.cell_type)
      || !("source" in cell)) throw new Error(`Invalid notebook cell ${index + 1}.`);
    const source = cell.source;
    if (typeof source !== "string" && (!Array.isArray(source) || !source.every((part) => typeof part === "string"))) {
      throw new Error(`Invalid notebook cell ${index + 1} source.`);
    }
    sections.push(`[Cell ${index + 1}: ${cell.cell_type}]\n${Array.isArray(source) ? source.join("") : source}`);
  }
  return sections.join("\n\n");
}
