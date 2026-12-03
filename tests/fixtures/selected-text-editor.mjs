import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { activate } = require('../../extensions/vscode-selected-text/extension.cjs');
const manifest = require('../../extensions/vscode-selected-text/package.json');

// Editor / native dialog doubles only. The registered extension command, exclusive filesystem write,
// document codec, and (in the frontend fixture) import UI are production code.
export function selectedTextEditor(text, destination) {
  const f = { rangeReads: 0, pickers: 0, warnings: [], notices: [], command: async () => { throw Error('No command registered'); } };
  const selection = { start: 11, end: 11 + text.length, isEmpty: !text };
  f.editor = { selection, selections: [selection], document: {
    uri: { scheme: 'untitled', authority: '' }, offsetAt: n => n,
    getText(range) { if (range !== selection) throw Error('Unexpected whole-document read'); f.rangeReads++; return text; },
  } };
  f.api = { env: {}, commands: { registerCommand(id, command) {
    if (id !== manifest.contributes.commands[0].command) throw Error('Command is not exposed by the manifest');
    f.command = command; return { dispose() {} };
  } }, window: { activeTextEditor: f.editor,
    async showSaveDialog() { f.pickers++; return f.target; },
    showWarningMessage: msg => f.warnings.push(msg), showInformationMessage: msg => f.notices.push(msg),
  } };
  f.target = destination && { scheme: 'file', authority: '', fsPath: destination, query: '', fragment: '' };
  activate({ subscriptions: [] }, f.api);
  return f;
}
