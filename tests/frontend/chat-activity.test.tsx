import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { Chat, MessageActions } from "../../desktop/src/Chat.js";
import { ConversationOutline, RichMessageText, ToolCard, UsageMetadata } from "../../desktop/src/ConversationActivity.js";
import { customizationDraft, setCustomization } from "../../desktop/src/appearance.js";
import { presentation, type ToolActivity } from "../../desktop/src/presentation.js";
import type { ChatOperationProjection } from "../../src/chat-presentation-contracts.js";

let sequence = 0;
let sessionId: string;
let runId: string;
beforeEach(() => {
  presentation.status({ busy: false, stopped: false }); presentation.reset();
  sessionId = `session-${++sequence}`; runId = `run-${sequence}`;
  presentation.attachSession(sessionId);
});
afterEach(() => { cleanup(); customizationDraft.set(undefined); vi.restoreAllMocks(); });
function event(value: Record<string, unknown>) { presentation.event({ sessionId, runId, ...value }); }
function start() { event({ type: "run_started" }); }
function completeTool(output = "fixture output", operation = "EXECUTE") {
  event({ type: "tool_activity", toolName: "fixture_tool", phase: "started", operation });
  event({ type: "tool_activity", toolName: "fixture_tool", phase: "completed", operation, ok: true, output });
}

function patchTool(): ToolActivity {
  const patch: ChatOperationProjection = {
    version: 1, sessionId: crypto.randomUUID(), lifecycle: crypto.randomUUID(), runId: crypto.randomUUID(), operationId: crypto.randomUUID(),
    completion: "partial", changes: { state: "available", receiptId: crypto.randomUUID(), omittedFiles: 1, uncertainPaths: true, files: [
      { path: "src/first.ts", change: "modified", patch: { state: "available", truncated: true, omittedRows: 7,
        counts: { scope: "displayed", added: 1, deleted: 1 }, hunks: [{ oldStart: 1, newStart: 1, rows: [
          { kind: "context", text: "keep" }, { kind: "deleted", text: "  old" }, { kind: "added", text: "<img src=x>\t" },
        ] }] } },
      { path: "second.txt", change: "added", patch: { state: "available", truncated: false, omittedRows: 0,
        counts: { scope: "complete", added: 1, deleted: 0 }, hunks: [{ oldStart: 0, newStart: 1, rows: [{ kind: "added", text: "second" }] }] } },
      { path: "data.bin", change: "modified", patch: { state: "unavailable", reason: "binary" } },
    ] },
  };
  return { id: "tool-fixture", runId: patch.runId, operationId: patch.operationId, toolName: "apply_patch", operation: "WRITE", phase: "completed",
    ok: false, interrupted: false, truncated: false, output: "Operation output, not a patch", mutationWarning: "Some writes could not be verified.", patch };
}

describe("Operation patch cards", () => {
  it("folds a verified historical directory or file without hiding its siblings", () => {
    render(<ToolCard tool={patchTool()} />);
    fireEvent.click(screen.getByRole("button", { name: /apply_patch WRITE/ }));
    const directory = screen.getByRole("button", { name: "Folder src" });
    fireEvent.click(directory); expect(screen.queryByRole("group", { name: "src/first.ts" })).toBeNull();
    expect(screen.getByRole("group", { name: "second.txt" })).toBeTruthy();
    fireEvent.click(directory); const file = screen.getByRole("button", { name: "Patch details for src/first.ts" });
    fireEvent.click(file); expect(screen.queryByRole("region", { name: "Patch rows for src/first.ts" })).toBeNull();
    fireEvent.click(file); expect(screen.getByRole("region", { name: "Patch rows for src/first.ts" }).textContent).toContain("-  old");
  });

  it("copies only one file’s visible signed rows, labels partial data and never opens workspace changes implicitly", async () => {
    const copy = vi.fn().mockResolvedValue(undefined), workspace = vi.fn();
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: copy } });
    const { container } = render(<><ToolCard tool={patchTool()} /><button id="tab-git" onClick={workspace}>Git</button></>);
    expect(screen.getByText("Some writes could not be verified.").closest("[hidden]")).toBeNull();
    expect(screen.getByText(/Other paths may have changed/).closest("[hidden]")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /apply_patch WRITE/ }));
    const first = within(screen.getByRole("group", { name: "src/first.ts" }));
    const rows = first.getByRole("region", { name: /patch rows/i });
    expect(rows.tabIndex).toBe(0); expect(rows.textContent).toBe(" keep\n-  old\n+<img src=x>\t");
    expect(first.getByText(/displayed rows/i)).toBeTruthy(); expect(first.getByText(/7 rows omitted/i)).toBeTruthy();
    expect(screen.getByText(/1 file omitted/i)).toBeTruthy(); expect(screen.getByText(/binary file/i)).toBeTruthy();
    expect(container.querySelector("img")).toBeNull();
    fireEvent.click(first.getByRole("button", { name: /copy partial patch/i }));
    expect(await first.findByText("Copied")).toBeTruthy(); expect(copy).toHaveBeenLastCalledWith(rows.textContent);
    const second = within(screen.getByRole("group", { name: "second.txt" }));
    expect(second.getByText(/file totals/i)).toBeTruthy(); copy.mockRejectedValueOnce(new Error("denied"));
    fireEvent.click(second.getByRole("button", { name: /copy patch/i }));
    expect(await second.findByText(/Copy unavailable/)).toBeTruthy(); expect(copy).toHaveBeenLastCalledWith("+second");
    expect(workspace).not.toHaveBeenCalled();
  });

  it("drops pending copy feedback and expansion on same-session reattach, including late patch events", async () => {
    const { patch } = patchTool();
    if (!patch) throw new Error("Missing fixture patch");
    sessionId = patch.sessionId; runId = patch.runId;
    presentation.attachSession(sessionId);
    event({ type: "run_started", operationLifecycle: patch.lifecycle });
    const row = { type: "tool_activity", toolName: "apply_patch", operation: "WRITE", operationId: patch.operationId, phase: "completed" };
    event(row); event({ type: "operation_patch", projection: patch });
    let finish!: () => void;
    const copy = vi.fn(() => new Promise<void>(resolve => { finish = resolve; }));
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: copy } });
    act(() => presentation.status({ busy: true, stopped: false }));
    render(<Chat />); fireEvent.click(screen.getByRole("button", { name: "apply_patch WRITE Partially completed" }));
    fireEvent.click(screen.getByRole("button", { name: "Copy partial patch" }));
    expect(copy).toHaveBeenCalledTimes(1);
    act(() => {
      presentation.reset(); presentation.attachSession(sessionId); runId = crypto.randomUUID();
      event({ type: "run_started", operationLifecycle: crypto.randomUUID() }); event(row);
      event({ type: "operation_patch", projection: patch });
    });
    const summary = screen.getByRole("button", { name: "apply_patch WRITE Finished" });
    expect(summary.getAttribute("aria-expanded")).toBe("false"); fireEvent.click(summary);
    await act(async () => finish());
    expect(screen.getByText(/Operation patch unavailable/)).toBeTruthy();
    expect(screen.queryByText("Copied")).toBeNull(); expect(screen.queryByRole("region", { name: /patch rows/i })).toBeNull();
  });

  it("hides code rows and patch copying in technical mode without hiding warnings", () => {
    setCustomization("toolDisplay", "technical"); setCustomization("hideCodeDiffs", true);
    render(<ToolCard tool={patchTool()} />);
    expect(screen.getByRole("button", { name: /apply_patch WRITE/ }).getAttribute("aria-expanded")).toBe("true");
    expect(screen.getByText(/patch rows hidden/i)).toBeTruthy();
    expect(screen.queryByRole("button", { name: /copy (partial )?patch/i })).toBeNull();
    expect(screen.queryByText(/<img src=x>/)).toBeNull();
    expect(screen.getByText("Some writes could not be verified.")).toBeTruthy(); expect(screen.getByText(/Other paths may have changed/)).toBeTruthy();
  });
});

describe("Rich conversation", () => {
  it("does not interpret prose, settings or a tool's printed suite summary as structured evidence", () => {
    start(); presentation.message("assistant", "Working… See https://docs.example.org; child-run started.");
    completeTool("PASS 8 tests\nError: example\n at src/test.ts:4");
    const { container } = render(<Chat />);
    fireEvent.click(screen.getByRole("button", { name: "fixture_tool EXECUTE Completed" }));
    expect(container.querySelector(".tool-output")?.textContent).toContain("PASS 8 tests");
    expect(screen.queryByRole("button", { name: /^(sources|source:|published reasoning|test suite|child run|error frames)/i })).toBeNull();
    expect(container.querySelector("a[href],iframe")).toBeNull();
  });

  it("interleaves collapsed live operations with messages in runtime order", () => {
    presentation.message("user", "Inspect this workspace"); start();
    event({ type: "tool_activity", toolName: "read_file", phase: "started", operation: "READ" });
    const { container } = render(<Chat />);
    expect(screen.getByText("Running", { selector: ".tool-state" })).toBeTruthy();
    act(() => {
      event({ type: "tool_activity", toolName: "read_file", phase: "completed", operation: "READ", ok: true, output: "private bounded output" });
      presentation.message("assistant", "Inspection complete");
    });
    expect(Array.from(container.querySelectorAll(".chat-message, .conversation-tool")).map((node) => node.id)).toEqual([
      presentation.messages.get()[0]!.id, presentation.tools.get()[0]!.id, presentation.messages.get()[1]!.id,
    ]);
    const summary = screen.getByRole("button", { name: "read_file READ Completed" });
    const card = summary.closest("article")!;
    const body = document.getElementById(summary.getAttribute("aria-controls")!)!;
    expect(card.querySelectorAll("[aria-expanded]")).toHaveLength(1);
    expect(body.hidden).toBe(true);
    expect(screen.queryByRole("heading", { name: "Run activity" })).toBeNull();
    // Native <button> receives a click with detail=0 for keyboard activation.
    expect(summary).toBeInstanceOf(HTMLButtonElement); summary.focus();
    fireEvent.click(summary, { detail: 0 });
    expect(body.hidden).toBe(false); expect(summary.getAttribute("aria-expanded")).toBe("true");
    fireEvent.click(summary, { detail: 0 });
    expect(document.activeElement).toBe(summary); expect(body.hidden).toBe(true);
  });

  it("keeps the assistant-ui adapter read-only and renders highlighted code as inert text", () => {
    presentation.message("user", "Show code");
    presentation.message("assistant", '```ts\nconst count = 42;\n```\n<script>window.danger = true</script>');
    const { container } = render(<Chat />);
    expect(screen.getByRole("log", { name: "Conversation" })).toBeTruthy();
    expect(container.querySelector(".syntax-keyword")?.textContent).toBe("const");
    expect(container.querySelector(".syntax-number")?.textContent).toBe("42");
    expect(container.querySelector("script")).toBeNull();
    expect(screen.getByRole("button", { name: "Retry draft" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Branch session" })).toBeNull();
  });


  it("renders only paragraphs, flat lists and inline formatting from prose", () => {
    const { container } = render(<RichMessageText text={
      "Opening **bold** and _quiet_ words.\n\n3. `**literal**`\n4. second\n- *first*\n- __next__\n\nClosing."
    } />);
    expect(Array.from(container.querySelectorAll("p"), (p) => p.textContent)).toEqual(["Opening bold and quiet words.", "Closing."]);
    expect(container.querySelector("p strong")?.textContent).toBe("bold");
    expect(container.querySelector("p em")?.textContent).toBe("quiet");
    expect(container.querySelector("ol")?.start).toBe(3);
    expect(Array.from(container.querySelectorAll("li"), (li) => li.textContent)).toEqual(["**literal**", "second", "first", "next"]);
    expect(container.querySelector("ol code")?.textContent).toBe("**literal**");
    expect(container.querySelector("ul em")?.textContent).toBe("first");
    expect(container.querySelector("ul strong")?.textContent).toBe("next");
  });

  it("keeps unsupported markup, resource URLs and HTML as text", () => {
    const source = '# heading\n\n[open](javascript:void(0)) ![pixel](https://fixture.invalid/x) <img src="x"> <a href="file:///fixture">file</a>';
    const { container } = render(<RichMessageText text={source} />);
    expect(container.querySelector("a,img,iframe,script,object,link,button,h1,[src],[href]")).toBeNull();
    expect(container.textContent).toContain(source.split("\n\n")[1]);
  });

  it("keeps incomplete streamed markers visible and does not replace an earlier selection", () => {
    const prefix = "Stable paragraph.\n\n";
    const { container, rerender } = render(<RichMessageText text={prefix + "**stream"} />);
    const stable = screen.getByText("Stable paragraph.");
    const range = document.createRange(); range.selectNodeContents(stable);
    const selection = window.getSelection()!; selection.removeAllRanges(); selection.addRange(range);
    try {
      expect(container.textContent).toContain("**stream");
      rerender(<RichMessageText text={prefix + "**stream** and `value"} />);
      expect(container.querySelector("strong")?.textContent).toBe("stream");
      expect(container.textContent).toContain("`value");
      const partial = "```ts\nconst x = '**literal**';\n``";
      const text = prefix + "**stream** and `value`\n";
      rerender(<RichMessageText text={text + partial} />);
      expect(container.querySelector("p code")?.textContent).toBe("value");
      expect(container.querySelector("pre")).toBeNull();
      expect(container.textContent).toContain(partial);
      rerender(<RichMessageText text={text + partial + "`"} />);
      expect(container.querySelector("pre code")?.textContent).toBe("const x = '**literal**';");
      expect(container.querySelector(".syntax-keyword")?.textContent).toBe("const");
      expect(selection.toString()).toBe("Stable paragraph.");
    } finally { selection.removeAllRanges(); }
  });

  it("retains the accepted 32,000-character tail without expanding dense messages into thousands of elements", () => {
    const tail = ("- `x`\n").repeat(5300).padEnd(32000, "z");
    const { container } = render(<RichMessageText text={"discarded prefix" + tail} />);
    expect(container.textContent).not.toContain("discarded prefix");
    expect(container.textContent?.endsWith("z".repeat(200))).toBe(true);
    expect(container.querySelectorAll("*").length).toBeLessThan(1000);
    expect(container.textContent?.match(/x/g)).toHaveLength(5300);
  });

  it("prepares Edit and Retry as explicit drafts without mutating messages or submitting", () => {
    presentation.message("user", "Original request"); presentation.message("assistant", "Original answer");
    const original = presentation.messages.get();
    const submit = vi.fn(); const input = vi.fn();
    render(<><MessageActions message={original[0]!} /><MessageActions message={original[1]!} />
      <form onSubmit={submit}><textarea id="prompt" onInput={input} /><button id="send">Send</button></form></>);
    const prompt = screen.getByRole("textbox") as HTMLTextAreaElement;
    fireEvent.click(screen.getByRole("button", { name: "Edit draft" }));
    expect(prompt.value).toBe("Original request");
    expect(screen.getByText(/conversation history is unchanged/)).toBeTruthy();
    prompt.value = "keep this";
    fireEvent.click(screen.getByRole("button", { name: "Retry draft" }));
    expect(prompt.value).toBe("keep this");
    expect(screen.getByText(/existing draft was kept/)).toBeTruthy();
    prompt.value = ""; fireEvent.click(screen.getByRole("button", { name: "Retry draft" }));
    expect(prompt.value).toBe("Original request"); expect(input).toHaveBeenCalledTimes(2);
    expect(submit).not.toHaveBeenCalled(); expect(presentation.messages.get()).toBe(original);
    act(() => presentation.status({ busy: true, stopped: false }));
    expect((screen.getByRole("button", { name: "Retry draft" }) as HTMLButtonElement).disabled).toBe(true);
    act(() => presentation.status({ busy: false, stopped: true }));
    expect((screen.getByRole("button", { name: "Edit draft" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("disables stale message actions after reset and respects a host-disabled composer", () => {
    presentation.message("user", "request");
    const message = presentation.messages.get()[0]!;
    render(<><MessageActions message={message} /><textarea id="prompt" /><button id="send" disabled>Send</button></>);
    fireEvent.click(screen.getByRole("button", { name: "Edit draft" }));
    expect((screen.getByRole("textbox") as HTMLTextAreaElement).value).toBe("");
    expect(screen.getByText(/Composer unavailable/)).toBeTruthy();
    act(() => presentation.reset());
    expect((screen.getByRole("button", { name: "Edit draft" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("copies message/code on demand and handles clipboard rejection", async () => {
    const copy = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: copy } });
    const source = "- **copy** `me`";
    presentation.message("user", source);
    render(<><MessageActions message={presentation.messages.get()[0]!} /><RichMessageText text={source} />
      <RichMessageText text={'```json\n{"x": 3}\n```'} /></>);
    expect(screen.getByRole("listitem").textContent).toBe("copy me");
    fireEvent.click(screen.getByRole("button", { name: "Copy message" }));
    expect(copy).toHaveBeenLastCalledWith(source);
    await screen.findByText("Copied");
    copy.mockRejectedValueOnce(new Error("denied"));
    fireEvent.click(screen.getByRole("button", { name: "Copy code" }));
    expect(await screen.findByText(/Copy unavailable/)).toBeTruthy();
    expect(copy).toHaveBeenLastCalledWith('{"x": 3}');
  });

  it("collapses tool cards, opens a keyboard-dismissable full-window read-only viewer, and delegates diff", () => {
    start(); completeTool('<img src=x onerror=alert(1)>\nterminal output');
    const diff = vi.fn();
    window.addEventListener("dragons:navigate-pane", diff, { once: true });
    const { container } = render(<Chat />);
    const summary = screen.getByRole("button", { name: /fixture_tool EXECUTE Completed/ });
    expect(summary.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(summary);
    expect(summary.getAttribute("aria-expanded")).toBe("true");
    expect(container.querySelector("img")).toBeNull();
    expect(screen.getByText(/Operation patch unavailable/)).toBeTruthy();
    expect(diff).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Current workspace changes" }));
    expect(diff).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: "Full window" }));
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByText(/not an interactive terminal/)).toBeTruthy();
    expect(within(dialog).getByText(/terminal output/)).toBeTruthy();
    expect(dialog.querySelector("input,textarea")).toBeNull();
    fireEvent.keyDown(dialog, { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Full window" }));
    act(() => presentation.status({ busy: true, stopped: false }));
    fireEvent.click(screen.getByRole("button", { name: "Close output viewer" }));
    expect(screen.queryByRole("dialog")).toBeNull(); expect(summary.getAttribute("aria-expanded")).toBe("true");
    expect(presentation.activity.get()).toEqual({ busy: true, stopped: false }); expect(presentation.run.get()?.state).toBe("running");
    fireEvent.click(screen.getByRole("button", { name: "Full window" }));
    act(() => presentation.status({ busy: false, stopped: true }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.queryByRole("region", { name: "Run activity" })).toBeNull();
  });

  it("offers message and tool outline targets without changing session state", () => {
    presentation.message("user", "first message"); start(); completeTool();
    const id = presentation.messages.get()[0]!.id;
    const toolId = presentation.tools.get()[0]!.id;
    render(<><ConversationOutline /><div id={id} tabIndex={-1} /><div id={toolId} tabIndex={-1} /></>);
    fireEvent.click(screen.getByRole("button", { name: /Conversation outline/ }));
    fireEvent.click(screen.getByRole("button", { name: "01 first message" }));
    expect(document.activeElement?.id).toBe(id);
    fireEvent.click(screen.getByRole("button", { name: /fixture_tool Completed/ }));
    expect(document.activeElement?.id).toBe(toolId);
    expect(presentation.currentSession.get()).toBe(sessionId);
  });

  it("shows reported usage, denial/failure/interruption and truncation honestly", () => {
    start();
    event({ type: "tool_activity", toolName: "denied_tool", phase: "authorization_completed", allowed: false });
    event({ type: "tool_activity", toolName: "denied_tool", phase: "completed", ok: false, output: "Authorization denied." });
    event({ type: "tool_activity", toolName: "failed_tool", phase: "completed", ok: false, output: "x".repeat(17000), mutationWarning: "Partial write" });
    event({ type: "tool_activity", toolName: "pending_tool", phase: "started" });
    event({ type: "event_stream_truncated" });
    event({ type: "run_cancelled" });
    render(<><Chat /><UsageMetadata /></>);
    expect(screen.getByText("Usage not reported")).toBeTruthy();
    expect(screen.getByText("Denied", { selector: ".tool-state" }).getAttribute("data-variant")).toBe("warning");
    expect(screen.getByText("Interrupted", { selector: ".tool-state" }).getAttribute("data-variant")).toBe("warning");
    expect(screen.getByText("Failed", { selector: ".tool-state" }).getAttribute("data-variant")).toBe("destructive");
    expect(screen.getByText(/Earlier runtime events/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /failed_tool Tool Failed/ }));
    expect(screen.getByText("Partial write")).toBeTruthy();
    expect(screen.getByText(/Output truncated/)).toBeTruthy();
    act(() => { runId = `second-${sequence}`; start(); event({ type: "run_completed", result: { usage: { inputTokens: 0, outputTokens: 42 } } }); });
    expect(screen.getByText("Input 0")).toBeTruthy(); expect(screen.getByText("Output 42")).toBeTruthy();
    expect(screen.queryByText(/^Total /)).toBeNull(); expect(screen.queryByText(/\$/)).toBeNull();
  });

  it("shows pending usage rather than an invented zero during a run", () => {
    start(); render(<UsageMetadata />); expect(screen.getByText("Usage pending")).toBeTruthy();
  });
});
