import { Label } from "./components/ui/label.js";
import { EmptyState } from "./components/ui/empty.js";
import { LoadingStatus } from "./components/ui/spinner.js";
import { FeedbackMessage } from "./components/ui/alert.js";
import { useEffect, useState } from "react";
import { useStore } from "@nanostores/react";
import { File, FolderOpen, X } from "lucide-react";
import { Button } from "./components/ui/button.js";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle } from "./components/ui/dialog.js";
import { Input } from "./components/ui/input.js";
import { presentation } from "./presentation.js";
import "./composer-attachments.css";

export type AttachmentKind = "image" | "folder" | "file" | "url";
const labels = { image: "Image", folder: "Folder", file: "File", url: "URL" };
type Entry = { name: string; path: string; kind: "file" | "directory" };
function validValue(kind: AttachmentKind, value: string): boolean {
  if (!value || value.length > 2048 || /[\p{C}()`\\]/u.test(value) || value.trim() !== value) return false;
  if (kind !== "url") return (kind === "folder" && value === ".") || (!value.includes(":") && value.split("/").every((part) => !!part && part !== "." && part !== ".."));
  try {
    const url = new URL(value);
    return url.protocol === "https:" && !url.username && !url.password && !url.port && !url.search && !url.hash
      && url.href === value && !/\s/.test(value) && url.hostname.includes(".") && !/^[\d.]+$/.test(url.hostname)
      && !url.hostname.endsWith(".") && !/(?:^|\.)(?:localhost|local|internal|test|invalid|example|onion)$/.test(url.hostname);
  } catch { return false; }
}

/** Draft-only selection. File resolution and URL approval remain in the runtime on send. */
export function ComposerAttachmentDialog({ kind, onClose }: { kind: AttachmentKind; onClose: () => void }) {
  const activity = useStore(presentation.activity);
  const session = useStore(presentation.currentSession);
  const [originSession] = useState(session);
  const lifecycle = useStore(presentation.sessionLifecycle);
  const [originLifecycle] = useState(lifecycle);
  const [path, setPath] = useState("");
  const [value, setValue] = useState("");
  const [entries, setEntries] = useState<Entry[]>([]);
  const [listing, setListing] = useState<"loading" | "ready" | "unavailable">("loading");
  const [truncated, setTruncated] = useState(false);
  const [error, setError] = useState("");
  const blocked = activity.busy || activity.stopped || session !== originSession || lifecycle !== originLifecycle;
  useEffect(() => { if (blocked) onClose(); }, [blocked, onClose]);
  useEffect(() => {
    if (kind === "url" || blocked) return;
    let live = true;
    setEntries([]); setListing("loading"); setTruncated(false);
    void window.dragons.request({ type: "workspace_list", path }).then((reply) => {
      if (!live) return;
      if (!reply.ok || !reply.value || typeof reply.value !== "object") throw new Error();
      const result = reply.value as { path?: unknown; entries?: Entry[]; truncated?: unknown };
      if (result.path !== path || !Array.isArray(result.entries) || result.entries.length > 100
        || !result.entries.every((entry) => entry && typeof entry.name === "string" && entry.name.length <= 256
          && typeof entry.path === "string" && entry.path.length <= 512 && validValue("file", entry.path)
          && (entry.kind === "file" || entry.kind === "directory"))) throw new Error();
      setEntries(result.entries); setTruncated(result.truncated === true); setListing("ready");
    }).catch(() => { if (live) setListing("unavailable"); });
    return () => { live = false; };
  }, [kind, path, blocked]);
  function add() {
    const state = presentation.activity.get();
    if (state.busy || state.stopped || presentation.sessionLifecycle.get() !== originLifecycle || presentation.currentSession.get() !== originSession) return;
    if (!validValue(kind, value)) {
      setError(kind === "url" ? "Use a canonical public HTTPS URL without credentials, query, fragment or custom port." : "Use a workspace-relative path without traversal, parentheses or control characters."); return;
    }
    const prompt = document.getElementById("prompt") as HTMLTextAreaElement | null;
    if (!prompt || prompt.disabled || prompt.readOnly) { setError("The message draft is not available."); return; }
    const token = `@${kind}(${value})`;
    const draft = `${prompt.value}${prompt.value && !/\s$/.test(prompt.value) ? " " : ""}${token} `;
    if (new TextEncoder().encode(draft).length > 65536) { setError("The message would exceed the inline-context size limit."); return; }
    prompt.value = draft;
    prompt.dispatchEvent(new Event("input", { bubbles: true }));
    onClose();
  }
  const visibleEntries = entries.filter(entry => entry.kind === "directory" ||
    (kind !== "folder" && (kind !== "image" || /\.(png|jpe?g)$/i.test(entry.path))));
  return <Dialog open={!blocked} onOpenChange={(open) => { if (!open) onClose(); }}>
    <DialogContent className="command-dialog attachment-dialog"
      onCloseAutoFocus={(event) => { event.preventDefault(); document.getElementById("prompt")?.focus(); }}>
      <div className="dialog-heading"><DialogTitle>Add {labels[kind]}</DialogTitle><DialogClose variant="ghost" size="icon" type="button" aria-label="Close attachment picker"><X size="var(--icon-lg)" /></DialogClose></div>
      <DialogDescription>{kind === "url" ? "Add a public HTTPS page to your message. Nothing is fetched now; sending requires runtime approval for URL access." : "Choose from this workspace or enter a relative path. Contents are added only when you send; host safety and size limits still apply."}</DialogDescription>
      <form onSubmit={(event) => { event.preventDefault(); event.stopPropagation(); add(); }}>
        <Label>{kind === "url" ? "HTTPS URL" : "Workspace path"}<Input autoFocus value={value} maxLength={2048} onChange={(event) => { setValue(event.target.value); setError(""); }} placeholder={kind === "url" ? "https://example.com/docs" : kind === "folder" ? "src" : kind === "image" ? "images/screenshot.png" : "src/main.ts"} /></Label>
        {kind !== "url" && <section className="attachment-browser" aria-label="Workspace entries">
          <div className="attachment-browser-heading"><span>{path || "Workspace"}</span><Button variant="outline" type="button" disabled={!path} onClick={() => setPath(path.split("/").slice(0, -1).join("/"))}>Up</Button>
            {kind === "folder" && <Button variant="outline" type="button" onClick={() => setValue(path || ".")}>Use this folder</Button>}</div>
          {listing === "loading" && <LoadingStatus>Loading workspace…</LoadingStatus>}
          {listing === "unavailable" && <FeedbackMessage variant="warning">Workspace listing unavailable. Enter a relative path instead.</FeedbackMessage>}
          {listing === "ready" && !visibleEntries.length && <EmptyState size="compact" description={entries.length ? "No matching entries in this listing." : "No entries in this folder."} />}
          <div className="attachment-entry-list">{visibleEntries.map((entry) => <Button variant="outline" key={entry.path} type="button" onClick={() => { if (entry.kind === "directory") { setPath(entry.path); if (kind === "folder") setValue(entry.path); } else setValue(entry.path); }}>
            {entry.kind === "directory" ? <FolderOpen size="var(--icon-md)" /> : <File size="var(--icon-md)" />}<span>{entry.name}</span>
          </Button>)}</div>
          {truncated && <p>Listing limited to 100 entries. Enter the exact path if it is not shown.</p>}
        </section>}
        {error && <FeedbackMessage variant="destructive">{error}</FeedbackMessage>}
        <footer><DialogClose type="button">Cancel</DialogClose><Button variant="outline" type="submit" disabled={blocked || !value}>Add to message</Button></footer>
      </form>
    </DialogContent>
  </Dialog>;
}
