import { useEffect, useState, type CSSProperties } from "react";
import { useStore } from "@nanostores/react";
import { Button } from "./components/ui/button.js";
import { customization, resolvedPalette, SCALE_STEPS, setCustomization } from "./appearance.js";
import { presentation } from "./presentation.js";
import "./appearance.css";

/** Presentation only. Never executes a tool, loads a remote resource or mutates a session. */
export function AppearanceEffects() {
  const value = useStore(customization);
  useEffect(() => {
    const root = document.documentElement;
    const media = window.matchMedia?.("(prefers-color-scheme: dark)");
    const apply = () => {
      const { palette, mode } = resolvedPalette(value, media?.matches ?? true);
      root.dataset.appearanceTheme = value.theme; root.dataset.appearanceMode = mode;
      root.style.colorScheme = mode;
      for (const [key, color] of Object.entries(palette)) root.style.setProperty(`--color-${key}`, color);
      root.style.setProperty("--chat-scale", String(value.chatScale / 100));
      root.style.setProperty("--chat-font", value.chatFont || "var(--font-sans)");
      root.style.setProperty("--terminal-font", value.terminalFont || "var(--font-mono)");
      root.style.setProperty("--message-fill", `${100 - value.messageTransparency}%`);
      root.style.setProperty("zoom", String(value.uiScale / 100));
      root.style.setProperty("--ui-scale", String(value.uiScale / 100));
      root.dataset.interfaceMode = value.interfaceMode;
      root.dataset.appActions = value.appActions;
      root.dataset.chatBackdrop = String(value.chatBackdrop);
      const prompt = document.getElementById("prompt");
      prompt?.setAttribute("dir", value.textDirection);
    };
    apply(); media?.addEventListener?.("change", apply);
    return () => { media?.removeEventListener?.("change", apply); };
  }, [value]);
  useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      if (!(event.metaKey || event.ctrlKey) || event.altKey || !["+", "=", "-", "0"].includes(event.key)) return;
      event.preventDefault();
      const current = customization.get().uiScale;
      const index = SCALE_STEPS.indexOf(current as typeof SCALE_STEPS[number]);
      const next = event.key === "0" ? 100 : SCALE_STEPS[Math.max(0, Math.min(SCALE_STEPS.length - 1, index + (event.key === "-" ? -1 : 1)))]!;
      setCustomization("uiScale", next);
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, []);
  useEffect(() => () => {
    const root = document.documentElement;
    for (const key of ["background", "surface", "raised", "foreground", "muted-foreground", "signal", "accent-ink"]) root.style.removeProperty(`--color-${key}`);
    for (const key of ["zoom", "color-scheme", "--ui-scale", "--chat-scale", "--chat-font", "--terminal-font", "--message-fill"]) root.style.removeProperty(key);
    for (const key of ["appearanceTheme", "appearanceMode", "interfaceMode", "appActions", "chatBackdrop"]) delete root.dataset[key];
  }, []);
  return null;
}

export const PETS = [{ id: "dragon", name: "Dragon", description: "Your little fire keeper" }, { id: "cat", name: "Mochi", description: "A curious coding companion" }, { id: "fox", name: "Ember", description: "A bright-eyed forest friend" }] as const;
/** Original bundled vector artwork: no external downloads or copied reference sprites. */
export function PetArt({ kind }: { kind: "dragon" | "cat" | "fox" }) {
  const color = kind === "dragon" ? "#d15b47" : kind === "cat" ? "#9c92c7" : "#d4843c";
  return <svg viewBox="0 0 100 100" aria-hidden="true" className="pet-art">
    <ellipse cx="50" cy="91" rx="29" ry="5" fill="#000" opacity=".16" />
    <g stroke="#352b39" strokeWidth="2.3" strokeLinejoin="round">
      <path d="M67 80 Q94 85 88 55 Q79 75 66 66" fill={color} />
      {kind === "dragon" && <><path d="M33 66 9 39 12 70 31 78M66 65 91 39 88 71 68 78" fill="#af3b40" /><path d="m30 32-2-22 14 14m20 0 13-15-2 24" fill="#efc975" /></>}
      <ellipse cx="50" cy="71" rx="23" ry="22" fill={color} />
      <ellipse cx="50" cy="75" rx="12" ry="14" fill="#f3d6ad" />
      {kind !== "dragon" && <path d="m26 38-4-28 23 17m12 0 22-17-5 28" fill={color} />}
      <path d={kind === "fox" ? "M24 34Q50 15 76 34L81 49 50 67 19 49Z" : "M23 36Q23 20 50 21Q77 20 77 36L76 48Q73 65 50 65Q27 65 24 48Z"} fill={color} />
      <path d="M33 52Q50 42 67 52Q62 64 50 63Q38 64 33 52" fill="#fff0d6" stroke="none" />
      <path d="M40 88 30 91M60 88 70 91" fill="none" strokeWidth="6" />
    </g>
    <g fill="#252333"><ellipse className="pet-eye" cx="37" cy="43" rx="3.7" ry="5" /><ellipse className="pet-eye" cx="63" cy="43" rx="3.7" ry="5" /><path d="m46 51 4 4 4-4Z" /></g>
    <g fill="#fff"><circle cx="38" cy="41" r="1.4" /><circle cx="64" cy="41" r="1.4" /></g>
    <path d="M43 58q7 6 14 0" stroke="#352b39" strokeWidth="1.7" fill="none" />
  </svg>;
}

export function DesktopPet() {
  const value = useStore(customization);
  const activity = useStore(presentation.activity);
  const run = useStore(presentation.run);
  const [greeting, setGreeting] = useState(false);
  useEffect(() => { if (!greeting) return; const timer = setTimeout(() => setGreeting(false), 2200); return () => clearTimeout(timer); }, [greeting]);
  if (!value.petEnabled) return null;
  const state = activity.stopped ? "disconnected" : activity.busy ? "working" : run?.state === "failed" ? "sad" : run?.state === "completed" ? "happy" : "idle";
  return <div className="desktop-pet" data-roam={value.petRoam && state === "idle"} data-state={state} style={{ "--pet-size": `${value.petSize}px` } as CSSProperties}>
    {greeting && <span className="pet-greeting">{state === "working" ? "On it!" : state === "sad" ? "Let's try again." : state === "disconnected" ? "Connection closed." : "Ready when you are."}</span>}
    <Button variant="ghost" type="button" onClick={() => setGreeting(true)} aria-label={`${PETS.find((pet) => pet.id === value.pet)!.name} companion: ${state}`} title={`Companion · ${state}`}><PetArt kind={value.pet} /></Button>
  </div>;
}

export const TIPS = ["Cmd/Ctrl+K opens the command menu. Navigation never executes a tool.", "Use the session menu to rename, pin or organize a conversation.", "Write and execute operations require explicit approval.", "Appearance previews are window-local until you choose Save appearance."];
export const tipIndex = { current: 0 };
export function InAppTip() {
  const value = useStore(customization);
  const [index, setIndex] = useState(tipIndex.current);
  if (!value.inAppTips || index >= TIPS.length) return null;
  return <aside className="appearance-tip" aria-label="Desktop tip"><p>{TIPS[index]}</p><Button variant="outline" type="button" aria-label="Dismiss tip" onClick={() => { tipIndex.current = index + 1; setIndex(index + 1); }}>Got it</Button></aside>;
}
