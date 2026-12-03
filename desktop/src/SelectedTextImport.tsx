import { Label } from "./components/ui/label.js";
import { FeedbackMessage } from "./components/ui/alert.js";
import { useContext, useEffect, useRef, useState } from "react";
import { useStore } from "@nanostores/react";
import { Button } from "./components/ui/button.js";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle } from "./components/ui/dialog.js";
import { Input } from "./components/ui/input.js";
import { Textarea } from "./components/ui/textarea.js";
import { MAX_DOCUMENT_BYTES, decodeDocument } from "../../extensions/vscode-selected-text/document.mjs";
import { presentation } from "./presentation.js";
import { WorkspaceReadRoute } from "./workspace-route.js";

/** File capability comes from the user's chooser. Never give the host a path or send the selection over IPC. */
export function SelectedTextImport({ onClose }: { onClose: () => void }) {
  const activity = useStore(presentation.activity);
  const lifecycle = useStore(presentation.sessionLifecycle), session = useStore(presentation.currentSession);
  const route = useContext(WorkspaceReadRoute), pane = useStore(presentation.pane);
  const [origin] = useState({ lifecycle, session, route, pane });
  const blocked = activity.busy || activity.stopped || !session || !route || route !== origin.route || pane !== origin.pane || lifecycle !== origin.lifecycle || session !== origin.session;
  const version = useRef(0);
  const [text, setText] = useState("");
  const [error, setError] = useState("");
  useEffect(() => () => { version.current++; }, []);
  useEffect(() => { if (blocked) onClose(); }, [blocked, onClose]);
  function current() {
    const state = presentation.activity.get();
    return !blocked && !state.busy && !state.stopped && presentation.sessionLifecycle.get() === origin.lifecycle
      && presentation.currentSession.get() === origin.session && presentation.pane.get() === origin.pane;
  }
  async function read(file?: File) {
    const ticket = ++version.current;
    setText(""); setError("");
    if (!file || !current()) return;
    try {
      if (!file.name.endsWith(".dragonsrequest") || !file.size || file.size > MAX_DOCUMENT_BYTES) throw new Error();
      const content = decodeDocument(await file.arrayBuffer());
      if (ticket === version.current && current()) setText(content);
    } catch {
      if (ticket === version.current && current()) setError("Choose a valid .dragonsrequest with up to 8 KiB of plain selected text. Commands, context references, links and markup are not supported.");
    }
  }
  function add() {
    if (!text || !current()) return;
    const prompt = document.getElementById("prompt");
    if (!(prompt instanceof HTMLTextAreaElement) || prompt.disabled || prompt.readOnly) { setError("The message draft is not available."); return; }
    if (prompt.value !== "") { setError("Your existing draft was kept. Cancel and clear it before importing."); return; }
    prompt.value = text;
    prompt.dispatchEvent(new Event("input", { bubbles: true }));
    onClose();
  }
  return <Dialog open={!blocked} onOpenChange={open => { if (!open) onClose(); }}>
    <DialogContent className="command-dialog attachment-dialog selection-import"
      onCloseAutoFocus={e => { e.preventDefault(); if (current()) document.getElementById("prompt")?.focus(); }}>
      <DialogTitle>Import selected text</DialogTitle>
      <DialogDescription>Choose a .dragonsrequest exported from VS Code. Review the text before adding it to an empty draft. Nothing is sent.</DialogDescription>
      <Label>Selection document<Input type="file" accept=".dragonsrequest" onChange={e => {
        const files = e.currentTarget.files;
        const file = files?.length === 1 ? files[0] : undefined;
        e.currentTarget.value = ""; void read(file);
      }} /></Label>
      {text && <Label>Selection preview<Textarea value={text} readOnly rows={6} spellCheck={false} /></Label>}
      {error && <FeedbackMessage variant="destructive">{error}</FeedbackMessage>}
      <footer><DialogClose type="button">Cancel</DialogClose><Button variant="outline" type="button" disabled={!text || blocked} onClick={add}>Add to empty draft</Button></footer>
    </DialogContent>
  </Dialog>;
}
