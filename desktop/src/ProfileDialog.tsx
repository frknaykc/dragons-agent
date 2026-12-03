import { FeedbackMessage } from "./components/ui/alert.js";
import { Label } from "./components/ui/label.js";
import { useRef, useState } from "react";
import { useStore } from "@nanostores/react";
import { X } from "lucide-react";
import { Button } from "./components/ui/button.js";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle } from "./components/ui/dialog.js";
import { Input } from "./components/ui/input.js";
import { presentation, profileDialogOpen } from "./presentation.js";

export function ProfileDialog() {
  const open = useStore(profileDialogOpen);
  const activity = useStore(presentation.activity);
  const [name, setName] = useState("");
  const [notice, setNotice] = useState("");
  const prepared = useRef(false);
  const input = useRef<HTMLInputElement>(null);
  const validName = /^[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?$/.test(name);
  return <Dialog open={open} onOpenChange={profileDialogOpen.set}>
    <DialogContent overlayClassName="dialog-overlay profile-overlay" className="profile-dialog" onOpenAutoFocus={(event) => { event.preventDefault(); input.current?.focus(); }} onCloseAutoFocus={(event) => {
        event.preventDefault();
        const target = prepared.current ? document.getElementById("prompt") : document.querySelector<HTMLButtonElement>('[aria-label="New profile"]');
        target?.focus(); prepared.current = false;
      }}>
        <div className="dialog-heading"><DialogTitle>New profile</DialogTitle><DialogClose variant="ghost" size="icon" className="icon-button" aria-label="Close new profile"><X size="var(--icon-md)" /></DialogClose></div>
        <DialogDescription>Create a separate local agent profile.</DialogDescription>
        <form onSubmit={(event) => {
          event.preventDefault();
          const live = presentation.activity.get();
          if (!validName || live.busy || live.stopped) return;
          const prompt = document.getElementById("prompt") as HTMLTextAreaElement | null;
          if (!prompt) return;
          if (prompt.value.trim()) { setNotice("Your draft is not empty. Send or clear it before preparing this command."); return; }
          prompt.value = `/profile create ${name}`;
          prompt.dispatchEvent(new Event("input", { bubbles: true }));
          prepared.current = true;
          presentation.showPane(null);
          profileDialogOpen.set(false);
          setNotice("");
        }}>
          <Label>Profile name<Input ref={input} value={name} maxLength={64} onChange={(event) => { setName(event.target.value); setNotice(""); }} placeholder="my-agent" autoComplete="off" /></Label>
          <p>Lowercase letters, digits and hyphens; start and end with a letter or digit.</p>
          <p>The command is placed in your draft, not executed. Send it to create the profile. Refresh Manage profiles afterward; selecting it reopens this workspace automatically.</p>
          {notice && <FeedbackMessage variant="warning">{notice}</FeedbackMessage>}
          <div className="profile-dialog-actions"><DialogClose type="button">Cancel</DialogClose><Button variant="outline" type="submit" disabled={!validName || activity.busy || activity.stopped}>Prepare create command</Button></div>
        </form>
      </DialogContent>
  </Dialog>;
}
