const { writeFile } = require("node:fs/promises");
const { isAbsolute } = require("node:path");

// Only this registered human-facing command reads a selection. No listeners or launch-on-open hooks.
exports.activate = function activate(context, vscode = require("vscode")) {
  context.subscriptions.push(vscode.commands.registerCommand("dragons.exportSelectedText", async () => {
    const { MAX_SELECTION_BYTES, encodeDocument } = await import("./document.mjs");
    const ui = vscode.window;
    const editor = ui.activeTextEditor;
    if (vscode.env.remoteName || !editor || !["file", "untitled"].includes(editor.document.uri.scheme)
      || editor.document.uri.authority || editor.selections.length !== 1 || editor.selection.isEmpty) {
      void ui.showWarningMessage("Select one text range in a local editor first."); return;
    }
    let bytes;
    try {
      const selection = editor.selection;
      if (editor.document.offsetAt(selection.end) - editor.document.offsetAt(selection.start) > MAX_SELECTION_BYTES) throw new Error();
      bytes = encodeDocument(editor.document.getText(selection).replace(/\r\n/g, "\n"));
    } catch {
      void ui.showWarningMessage("Select up to 8 KiB of plain text, without commands, links, markup or Dragons context references."); return;
    }
    try {
      const target = await ui.showSaveDialog({ title: "Save selection as a new local Dragons review document", saveLabel: "Save selection", filters: { "Dragons selection": ["dragonsrequest"] } });
      if (!target) return;
      if (target.scheme !== "file" || target.authority || target.query || target.fragment || !isAbsolute(target.fsPath) || !target.fsPath.endsWith(".dragonsrequest")) throw new Error();
      // Never truncate or follow an existing destination. No original pathname or other metadata is written.
      await writeFile(target.fsPath, bytes, { flag: "wx", mode: 0o600 });
      void ui.showInformationMessage("Saved. In Dragons Desktop, choose Add context and options → Import selected text. Delete the local document when finished.");
    } catch {
      void ui.showWarningMessage("Could not save. Choose a new local .dragonsrequest file; existing files are never replaced.");
    }
  }));
};
