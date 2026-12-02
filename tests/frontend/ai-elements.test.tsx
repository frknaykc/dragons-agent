import { createRef, type ReactElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { workspaceView } from "../../desktop/src/workspace-view.js";
import { Chat } from "../../desktop/src/components/ai-elements/conversation.js";
import { Confirmation, ModelSelector, PromptInput } from "../../desktop/src/components/ai-elements/composer.js";
import { Reasoning, Sources, InlineCitation, StackTrace, Subagent, TestResults, type SourceRecord } from "../../desktop/src/components/ai-elements/conditional.js";
import { ComposerShortcuts } from "../../desktop/src/ConversationChrome.js";
import { SessionDetails } from "../../desktop/src/SessionDetails.js";
import { SessionConfiguration } from "../../desktop/src/SessionConfiguration.js";
import { presentation, sessionConfiguration } from "../../desktop/src/presentation.js";

const session = "00000000-0000-0000-0000-000000000001";
const request = vi.fn();
beforeEach(() => {
  workspaceView.options("model"); workspaceView.suggestions(null);
  request.mockReset(); vi.stubGlobal("dragons", { request });
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  presentation.status({ busy: false, stopped: false }); presentation.attachSession(session);
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe("renderer-owned AI Elements", () => {
  it("fills only an empty first-use draft, focuses the persistent field and never submits or approves", () => {
    request.mockResolvedValue({ ok: false });
    render(<><PromptInput workspace={null} shortcuts={<ComposerShortcuts />} /><Confirmation /></>);
    expect(request.mock.calls).toEqual([[{ type: "voice_status" }]]); request.mockClear();
    const prompt = screen.getByRole<HTMLTextAreaElement>("textbox", { name: "Coding request" });
    const submit = vi.fn(), allow = vi.fn(); prompt.form!.addEventListener("submit", submit); document.getElementById("allow")!.addEventListener("click", allow);
    const menu = screen.getByLabelText("Add context and options");
    const open = () => { fireEvent.click(menu); return screen.getByRole("button", { name: "Summarize this project" }); };
    fireEvent.click(open()); expect(prompt.value).toBe("Summarize this project"); expect(document.activeElement).toBe(prompt);
    expect(menu.getAttribute("aria-expanded")).toBe("false"); prompt.value = "  "; fireEvent.click(open()); expect(prompt.value).toBe("  ");
    const old = open(); act(() => presentation.attachSession(session)); prompt.value = ""; fireEvent.click(old);
    expect(old.isConnected).toBe(false); expect(prompt.value).toBe("");
    expect(document.getElementById("prompt")).toBe(prompt); expect(document.querySelectorAll("#composer")).toHaveLength(1);
    expect(submit).not.toHaveBeenCalled(); expect(allow).not.toHaveBeenCalled(); expect(request).not.toHaveBeenCalled();
  });

  it("retains the reading position on append, returns to the live end, and resets on same-session reattach", async () => {
    const viewport = createRef<HTMLElement>();
    const tree = (text: string) => <Chat viewport={viewport}><p>{text}</p></Chat>;
    const view = render(tree("old")); const el = viewport.current!;
    Object.defineProperties(el, { clientHeight: {value: 200}, scrollHeight: {value: 900} });
    el.scrollTop = 50; fireEvent.scroll(el); view.rerender(tree("new")); await act(async () => {});
    expect(el.scrollTop).toBe(50); fireEvent.click(screen.getByRole("button", { name: "Scroll to end" })); expect(el.scrollTop).toBe(900);
    el.scrollTop = 20; fireEvent.scroll(el); act(() => presentation.attachSession(session));
    expect(viewport.current).toBe(el); expect(screen.queryByText("Scroll to end")).toBeNull(); expect(el.scrollTop).toBe(900);
  });

  it("selects slash suggestions by keyboard or click while retaining the current draft focus", async () => {
    Object.defineProperty(Element.prototype, "scrollIntoView", { configurable: true, writable: true, value: vi.fn() });
    const select = vi.fn(), dismiss = vi.fn();
    render(<PromptInput workspace={null} shortcuts={null} />);
    const prompt = screen.getByRole("textbox", { name: "Coding request" });
    prompt.focus();
    act(() => workspaceView.suggestions({ items: [{ value: "/login a", label: "First" }, { value: "/login b", label: "Second" }], select, dismiss }));
    const first = await screen.findByRole("option", { name: "/login a — First" });
    const second = screen.getByRole("option", { name: "/login b — Second" });
    await waitFor(() => expect(prompt.getAttribute("aria-activedescendant")).toBe(first.id));
    expect(prompt.getAttribute("aria-controls")).toBe(screen.getByRole("listbox").id);
    fireEvent.keyDown(prompt, { key: "ArrowDown" });
    await waitFor(() => expect(prompt.getAttribute("aria-activedescendant")).toBe(second.id));
    fireEvent.keyDown(prompt, { key: "Tab" }); expect(select).toHaveBeenCalledWith("/login b");
    fireEvent.keyDown(prompt, { key: "ArrowUp" }); fireEvent.keyDown(prompt, { key: "Enter" });
    expect(select).toHaveBeenCalledWith("/login a");
    fireEvent.mouseDown(second); fireEvent.click(second); expect(select).toHaveBeenLastCalledWith("/login b");
    fireEvent.keyDown(prompt, { key: "Escape" }); expect(dismiss).toHaveBeenCalledOnce();
    expect(document.activeElement).toBe(prompt); expect(request).not.toHaveBeenCalled();
  });

  it("reflects the controller's available models without mounting another input or applying a session change", async () => {
    sessionConfiguration.set(null);
    render(<SessionConfiguration><ModelSelector /></SessionConfiguration>);
    const input = screen.getByLabelText<HTMLInputElement>("Model");
    expect(screen.queryByRole("button", { name: "Provider models" })).toBeNull();
    act(() => workspaceView.options("model", [{ label: "Fixture label", value: "fixture-model" }]));
    act(() => sessionConfiguration.set("model"));
    const trigger = await screen.findByRole("button", { name: "Provider models" }); fireEvent.keyDown(trigger, { key: "ArrowDown" });
    const option = await screen.findByRole("menuitem", { name: "fixture-model" });
    expect(option.closest('[role="dialog"]')).toBe(input.closest('[role="dialog"]'));
    fireEvent.keyDown(option, { key: "Enter" });
    expect(input.value).toBe("fixture-model"); expect(request).not.toHaveBeenCalled();
    fireEvent.change(input, { target: { value: "manual" } }); expect(input.value).toBe("manual");
    act(() => sessionConfiguration.set(null));
  });

  it("derives completion and queue filters from one ordered, read-only transcript snapshot", async () => {
    const tasks = ["TODO", "IN_PROGRESS", "BLOCKED", "DONE"].map((status, i) => ({ id: `task-${i}`, title: `Step ${i}`, status }));
    request.mockResolvedValue({ ok: true, value: { skills: [], plan: { tasks } } }); render(<SessionDetails />);
    expect(await screen.findByText("1 of 4 completed")).toBeTruthy();
    const progress = screen.getByRole("progressbar", { name: "Plan completion" });
    expect(progress.getAttribute("aria-valuenow")).toBe("1");
    expect(progress.getAttribute("aria-valuemax")).toBe("4");
    expect(progress.getAttribute("aria-valuetext")).toBe("1 of 4 completed");
    expect(progress.querySelector<HTMLElement>('[data-slot="progress-indicator"]')?.style.transform).toBe("translateX(-75%)");
    fireEvent.click(screen.getByRole("radio", { name: "Remaining" })); expect(screen.getAllByRole("listitem").map(e => e.textContent)).toEqual([" Step 0 · TODO", " Step 1 · IN_PROGRESS", " Step 2 · BLOCKED"]);
    fireEvent.click(screen.getByRole("radio", { name: "Completed" })); expect(screen.getAllByRole("listitem")[0]?.textContent).toContain("Step 3 · DONE");
    expect(request.mock.calls).toEqual([[{ type: "session_transcript", sessionId: session }]]);
  });
});

const msg = "msg-1", op = "op-1";
const record: SourceRecord = { id: "src-1", messageId: msg, title: "Reference", url: "https://docs.example.org/page" };
const citation = { kind: "plain-text-range", messageId: msg, start: 0, end: 4, quote: "Text", sourceId: record.id } as const;
const fixtures: [string, string, ReactElement][] = [
  ["Published reasoning summary", "Published explanation", <Reasoning messageId={msg} value={{ kind: "published-summary", messageId: msg, summary: "Published explanation" }} />],
  ["Sources (1)", "docs.example.org", <Sources messageId={msg} records={[record, record]} />],
  ["Error frames (1)", "parser · line 12", <StackTrace operationId={op} failed value={{ kind: "public-error-frames", operationId: op, frames: [{ label: "parser", line: 12 }] }} />],
  ["Child run: Index", "Index complete", <Subagent parentId={op} value={{ kind: "child-run", parentId: op, childId: "child-1", name: "Index", events: [{ phase: "completed", label: "Index complete" }] }} />],
  ["Test suite: Parser", "Expected a name", <TestResults operationId={op} value={{ kind: "test-suite", operationId: op, name: "Parser", cases: [{ name: "missing identifier", status: "failed", failure: "Expected a name" }] }} />],
];
describe("conditional structured projections", () => {
  it.each(fixtures)("opens and closes %s only on demand", (label, detail, view) => {
    render(view); const toggle = screen.getByRole("button", { name: label }); expect(screen.queryByText(detail, { exact: false })).toBeNull();
    fireEvent.click(toggle); expect(screen.getByText(detail, { exact: false })).toBeTruthy(); fireEvent.click(toggle);
    expect(toggle.getAttribute("aria-expanded")).toBe("false"); expect(request).not.toHaveBeenCalled();
  });
  it("refuses absent, unrelated, malformed or private data without manufacturing a card", () => {
    const { container } = render(<><Reasoning messageId={msg} /><Reasoning messageId={msg} value={{ kind: "published-summary", messageId: msg, summary: "Summary", privateReasoning: "hidden" } as never} />
      <Sources messageId={msg} records={[null as never, { ...record, messageId: "other" }]} /><StackTrace operationId={op} failed value={{ kind: "public-error-frames", operationId: op, frames: [] }} />
      <Subagent parentId={op} value={{ kind: "child-run", parentId: "other", childId: "child-1", name: "Child", events: [] }} /><TestResults operationId={op} value={"PASS 8" as never} /></>);
    expect(container.textContent).toBe(""); expect(container.querySelector("button")).toBeNull();
  });
  it("opens a citation on hover, focus or click and closes with Escape, without a link, request or window", async () => {
    const fetch = vi.fn(), open = vi.fn(); vi.stubGlobal("fetch", fetch); vi.stubGlobal("open", open);
    render(<InlineCitation text="Text follows" messageId={msg} records={[record]} citation={citation} />);
    const marker = screen.getByRole("button", { name: "Source: Reference" });
    fireEvent.pointerEnter(marker, {pointerType: "mouse"}); expect(await screen.findByText("docs.example.org")).toBeTruthy();
    fireEvent.keyDown(marker, { key: "Escape" }); await waitFor(() => expect(marker.getAttribute("aria-expanded")).toBe("false"));
    fireEvent.focus(marker); expect(await screen.findByText("docs.example.org")).toBeTruthy(); fireEvent.blur(marker);
    fireEvent.click(marker); expect(await screen.findByText("docs.example.org")).toBeTruthy();
    expect(document.querySelector("a[href],img,iframe")).toBeNull(); expect(fetch).not.toHaveBeenCalled(); expect(open).not.toHaveBeenCalled(); expect(request).not.toHaveBeenCalled();
  });
  it.each(["file:///a", "javascript:void(0)", "https://user:pw@docs.example.org/", "https://docs.example.org/\u202efoo", "https://docs.example.org/\nfoo"])("rejects unsafe source %s and leaves text intact", url => {
    const {container} = render(<InlineCitation text="Text follows" messageId={msg} records={[{ ...record, url }]} citation={citation} />);
    expect(container.textContent).toBe("Text follows"); expect(container.querySelector("button")).toBeNull();
  });
  it("rejects a mismatched quote, ambiguous ID or different message, and leaves code/HTML inert", () => {
    const text = 'Text <img src=x> `PASS`'; const { container, rerender } = render(<InlineCitation text={text} messageId={msg} records={[record]} citation={{ ...citation, start: 1 }} />);
    expect(container.textContent).toBe(text); expect(container.querySelector("button,img")).toBeNull();
    rerender(<InlineCitation text={text} messageId={msg} records={[record, { ...record, url: record.url + "-other" }]} citation={citation} />); expect(container.querySelector("button")).toBeNull();
    rerender(<InlineCitation text={text} messageId={msg} records={[record]} citation={{...citation, messageId: "other"}} />); expect(container.textContent).toBe(text); expect(container.querySelector("button")).toBeNull();
  });
});
