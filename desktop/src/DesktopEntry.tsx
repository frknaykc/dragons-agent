import { LoadingStatus } from "./components/ui/spinner.js";
import { FeedbackMessage } from "./components/ui/alert.js";
import { useEffect, useRef, useState } from "react";
import { FolderOpen } from "lucide-react";
import { Button } from "./components/ui/button.js";
import { App } from "./App.js";
import "./window-titlebar.css";
import "./desktop-home.css";

type Startup = "loading" | "unavailable" | "home" | "workspace";
const projectError = "Unable to open the project. Choose an accessible folder and try again.";

/** The host decides whether a workspace exists. Routes cannot start a runtime. */
export function DesktopEntry() {
  const [startup, setStartup] = useState<Startup>("loading");
  const [attempt, setAttempt] = useState(0);
  const [notice, setNotice] = useState("");
  const [pending, setPending] = useState(false);
  const active = useRef(false);
  const locked = useRef(false);
  useEffect(() => {
    let current = true;
    active.current = true;
    setStartup("loading");
    void (async () => {
      try {
        const reply = await window.dragons.request({ type: "desktop_startup" });
        if (!current) return;
        const value = reply.ok ? reply.value : undefined;
        if (!value || typeof value !== "object" || !("mode" in value) ||
          (value.mode !== "home" && value.mode !== "workspace")) throw new Error("Unavailable");
        setStartup(value.mode);
        if ("failed" in value && value.failed === true) setNotice(projectError);
      } catch { if (current) setStartup("unavailable"); }
    })();
    return () => { current = false; active.current = false; };
  }, [attempt]);
  const openProject = async () => {
    if (locked.current || startup !== "home") return;
    locked.current = true; setPending(true); setNotice("");
    try {
      const reply = await window.dragons.request({ type: "desktop_open_workspace" });
      if (!active.current) return;
      if (!reply.ok) setNotice(projectError);
      // On success the host owns the window/runtime transition. A reply or URL
      // change alone must never mount the workspace in this projectless window.
    } catch { if (active.current) setNotice(projectError); }
    finally {
      locked.current = false;
      if (active.current) setPending(false);
    }
  };
  if (startup === "workspace") return <App />;
  const macOS = typeof navigator !== "undefined" && /Mac/.test(navigator.platform);
  return <div className="desktop-home">
    <header className={`window-titlebar${macOS ? " macos-titlebar" : ""}`}>
      <span>Dragons Agent</span><span className="titlebar-spacer" /><span className="muted">Home</span>
    </header>
    <main className="home-content" aria-label="Home">
      <section className="home-welcome" aria-labelledby="home-heading">
        <p className="home-eyebrow">DRAGONS AGENT</p>
        <h1 id="home-heading">Your workspace, when you’re ready.</h1>
        <p className="home-description">Open a project to start a conversation, explore your files, and work with your agent.</p>
        {startup === "home" ? <>
          <Button variant="outline" className="home-open" disabled={pending} onClick={() => void openProject()}>
            <FolderOpen size="var(--icon-lg)" aria-hidden="true" />{pending ? "Opening project…" : "Open project"}
          </Button>
          <p className="home-note">No project is open. No agent or background tasks are running.</p>
        </> : startup === "loading" ? <LoadingStatus>Opening Dragons Agent…</LoadingStatus> : <>
          <FeedbackMessage variant="destructive">Desktop is unavailable. Retry or reopen the app.</FeedbackMessage>
          <Button variant="outline" onClick={() => setAttempt((value) => value + 1)}>Retry</Button>
        </>}
        {notice && <FeedbackMessage variant="destructive">{notice}</FeedbackMessage>}
      </section>
    </main>
  </div>;
}
