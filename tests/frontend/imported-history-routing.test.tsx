import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { HashRouter, useNavigate } from "react-router";
import { App } from "../../desktop/src/App.js";
import { presentation } from "../../desktop/src/presentation.js";
import { customizationDraft } from "../../desktop/src/appearance.js";

// Preserve the real App → Workspace → Inspector → ShellPanels → SessionDetails
// chain. Only controller startup and the unrelated preferences page are inert.
vi.mock("../../desktop/renderer.js", () => ({}));
vi.mock("../../desktop/src/Settings.js", () => ({ Settings: () => <h1>Preferences fixture</h1> }));
const target = "11111111-1111-4111-8111-111111111111";
function reply(text: string) {
  return { ok: true, value: { messages: [], skills: [], plan: { tasks: [] }, snapshotDisplay: {
    version: 1, targetId: target, history: { state: "present", sourceId: "22222222-2222-4222-8222-222222222222",
      capturedAt: "2026-11-25T12:00:00.000Z", sourceUpdatedAt: null, text, displayAdjusted: false,
      sourceOmissions: { omittedMessages: 0, truncatedMessages: 0, omittedTextBytes: 0 },
      formatOmissions: { omittedMessages: 0, truncatedMessages: 0, omittedTextChars: 0 } } } } };
}
function Navigation() {
  const navigate = useNavigate();
  return <>
    <button onClick={() => navigate("/preferences")}>Route away</button>
    <button onClick={() => navigate("/")}>Route home</button>
    <button onClick={() => { navigate("/preferences"); navigate("/"); }}>Route round trip in one batch</button>
  </>;
}
let request: ReturnType<typeof vi.fn>;
let hold: boolean;
let body: string;
let pending: ((value: unknown) => void)[];
const flush = async () => { await act(async () => {}); };
const historyNodes = () => document.querySelectorAll('[aria-label="Literal imported history"]');
const readCount = () => request.mock.calls.filter(([command]) => command.type === "session_transcript").length;
beforeEach(() => {
  window.history.replaceState(null, "", "/#/");
  presentation.currentSession.set(null); presentation.reset(); presentation.showPane(null);
  presentation.status({ busy: false, stopped: false }); presentation.profiles.set(null);
  customizationDraft.set(undefined); hold = false; body = "DELIVERED PRIVATE BODY"; pending = [];
  request = vi.fn((command: { type: string }) => {
    if (command.type !== "session_transcript") return Promise.resolve({ ok: false });
    return hold ? new Promise((resolve) => pending.push(resolve)) : Promise.resolve(reply(body));
  });
  Object.defineProperty(window, "dragons", { configurable: true, value: { request } });
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); customizationDraft.set(undefined); });
async function mount(pane: "context" | "conversation") {
  render(<HashRouter><Navigation /><App /></HashRouter>);
  await act(async () => presentation.attachSession(target));
  if (pane === "context") await act(async () => presentation.showPane("context"));
  await screen.findByLabelText("Literal imported history");
  expect(historyNodes()).toHaveLength(1);
  if (pane === "context") expect(document.querySelector("#workspace-inspector .session-detail-panel pre")).toBeTruthy();
  const prompt = document.getElementById("prompt") as HTMLTextAreaElement;
  prompt.value = "PRESERVE DRAFT";
  return prompt;
}

describe.each(["context", "conversation"] as const)("real HashRouter history lifecycle: %s", (pane) => {
  it("removes delivered private text even from hidden DOM on navigate, preserves the controller island, and rereads on return", async () => {
    const hashchange = vi.fn(); window.addEventListener("hashchange", hashchange);
    try {
      const prompt = await mount(pane);
      const reads = readCount();
      fireEvent.click(screen.getByRole("button", { name: "Route away" }));
      expect(window.location.hash).toBe("#/preferences");
      expect(document.getElementById("desktop-workspace")!.hidden).toBe(true);
      expect(historyNodes()).toHaveLength(0);
      expect(document.body.textContent).not.toContain("DELIVERED PRIVATE BODY");
      expect(document.getElementById("prompt")).toBe(prompt);
      expect(prompt.value).toBe("PRESERVE DRAFT");
      await flush(); expect(readCount()).toBe(reads);
      expect(hashchange).not.toHaveBeenCalled(); // pushState navigation, not a synthetic hashchange.
      body = "FRESH RETURN BODY";
      fireEvent.click(screen.getByRole("button", { name: "Route home" }));
      expect(historyNodes()).toHaveLength(0);
      await screen.findByText("FRESH RETURN BODY");
      expect(readCount()).toBe(reads + 1);
      expect(document.body.textContent).not.toContain("DELIVERED PRIVATE BODY");
      expect(document.getElementById("prompt")).toBe(prompt);
    } finally { window.removeEventListener("hashchange", hashchange); }
  });

  it.each(["success", "error"])("rejects old pending %s after away/return and a same-batch round trip", async (outcome) => {
    await mount(pane);
    hold = true;
    fireEvent.click(screen.getByRole("button", { name: "Refresh imported context" })); await flush();
    expect(pending).toHaveLength(1);
    const reads = readCount();
    fireEvent.click(screen.getByRole("button", { name: "Route away" })); await flush();
    expect(historyNodes()).toHaveLength(0); expect(readCount()).toBe(reads);
    fireEvent.click(screen.getByRole("button", { name: "Route home" })); await flush();
    expect(historyNodes()).toHaveLength(0); expect(pending).toHaveLength(2);
    await act(async () => pending[1]!(reply("CURRENT BODY")));
    await act(async () => pending[0]!(outcome === "success" ? reply("STALE BODY") : { ok: false }));
    expect(screen.getByLabelText("Literal imported history").textContent).toBe("CURRENT BODY");
    fireEvent.click(screen.getByRole("button", { name: "Route round trip in one batch" }));
    expect(historyNodes()).toHaveLength(0);
    await flush(); expect(pending).toHaveLength(3);
    // Navigate again before the previous return read settles; final URL/target are unchanged.
    fireEvent.click(screen.getByRole("button", { name: "Route round trip in one batch" })); await flush();
    expect(pending).toHaveLength(4);
    await act(async () => pending[3]!(reply("NEWEST BODY")));
    await act(async () => pending[2]!(outcome === "success" ? reply("STALE BODY") : { ok: false }));
    expect(screen.getByLabelText("Literal imported history").textContent).toBe("NEWEST BODY");
    expect(document.body.textContent).not.toContain("STALE BODY");
  });
});
