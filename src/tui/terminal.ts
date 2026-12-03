import { SecretInput } from "./secret-input.js";
import { ConfirmationInput } from "./confirmation-input.js";
import { SlashPicker } from "../slash-choices.js";
import type { ReadStream } from "node:tty";
import type { Writable } from "node:stream";
import { StringDecoder } from "node:string_decoder";
import type { DragonsRuntime } from "../runtime.js";
import { TuiController } from "./controller.js";
import type { TuiLocalCommands } from "./local-commands.js";
import { InputDecoder, type InputAction } from "./input.js";
import { graphemes, MAX_DRAFT, renderScreenFrame, screenSize, type ViewState } from "./screen.js";

export type TuiInput = NodeJS.ReadableStream & Partial<Pick<ReadStream, "isTTY" | "isRaw" | "setRawMode">>;
export type TuiOutput = Writable & { isTTY?: boolean; columns?: number; rows?: number };
export type TuiOptions = {
  input?: TuiInput;
  output?: TuiOutput;
  localCommands?: TuiLocalCommands;
  resume?: string;
  provider?: string;
  model?: string;
};

/** Full-screen terminal adapter. No model, tool, store, or authorization policy lives here. */
export async function runTui(runtime: DragonsRuntime, options: TuiOptions = {}): Promise<void> {
  const input = options.input ?? process.stdin;
  const output = options.output ?? process.stdout;
  if (!input.isTTY || !output.isTTY || !input.setRawMode) {
    await runtime.dispose();
    throw new Error("TUI requires a TTY on stdin and stdout. Use dragons without --tui for plain/headless mode.");
  }
  const view: ViewState = { draft: "", cursor: 0, scroll: 0, panel: "conversation", allowSelected: false };
  let timer: NodeJS.Timeout | undefined;
  let escapeTimer: NodeJS.Timeout | undefined;
  let stopped = false;
  let blocked = false;
  let previous: string[] = [];
  let pageRows = 0;
  let scrollLimit = 0;
  let approvalId: string | undefined;
  let presentedApprovalId: string | undefined;
  let confirmationPresented = false;
  let presentationEpoch = 0;
  let finish!: () => void;
  const done = new Promise<void>((resolve) => { finish = resolve; });
  const secret = new SecretInput();
  const confirmation = new ConfirmationInput();
  const localCommands = options.localCommands;
  const controller = new TuiController(runtime, schedule, localCommands ? {
    names: localCommands.names,
    execute: (command, context) => localCommands.execute(command, {
      ...context, requestSecret: (signal) => secret.request(signal, schedule),
      confirm: () => {
        presentationEpoch++;
        previous = [];
        confirmationPresented = false;
        view.panel = "conversation";
        view.scroll = 0;
        return confirmation.request(context.signal, schedule);
      },
    }),
  } : undefined);
  const decoder = new InputDecoder();
  const picker = new SlashPicker();
  const utf8 = new StringDecoder("utf8");
  const wasRaw = input.isRaw ?? false;
  const wasFlowing = (input as { readableFlowing?: boolean | null }).readableFlowing === true;
  let terminalEntered = false;
  let stopPromise: Promise<void> | undefined;

  function schedule(): void {
    if (controller.exitRequested) { setImmediate(stopEvent); return; }
    if (stopped || blocked || timer) return;
    timer = setTimeout(() => { timer = undefined; paint(); }, 33);
  }
  function paint(): void {
    if (stopped || blocked) return;
    if (approvalId !== controller.state.approval?.approvalId) {
      approvalId = controller.state.approval?.approvalId;
      view.allowSelected = false;
    }
    const choices = !controller.state.busy && !picker.dismissed ? controller.choices(view.draft) : [];
    const start = Math.max(0, picker.selected - 4);
    view.choices = choices.slice(start, start + 5).map((c, i) => `${start + i === picker.selected ? "›" : " "} ${c.value} — ${c.description}`);
    const frame = renderScreenFrame(controller.state, secret.active ? { ...view, draft: secret.mask, cursor: 0, choices: [] }
      : confirmation.active ? { ...view, draft: confirmation.prompt, cursor: 0, choices: [] } : view, output.columns ?? 80, output.rows ?? 24);
    let diff = "";
    frame.lines.forEach((line, index) => {
      if (previous[index] !== line) diff += `\x1b[${index + 1};1H\x1b[2K${line}`;
    });
    previous = frame.lines;
    pageRows = Math.min(10, frame.visibleRows);
    scrollLimit = frame.maxScroll;
    if (pageRows > 0) view.scroll = Math.min(view.scroll, scrollLimit);
    if (diff) {
      try {
        const epoch = presentationEpoch, approval = approvalId;
        const showConfirmation = frame.visibleRows > 0 && confirmation.active && !secret.active && !approval;
        blocked = !output.write(diff, error => {
          if (error || stopped || epoch !== presentationEpoch) return;
          if (approval && approval === controller.state.approval?.approvalId) presentedApprovalId = approval;
          if (showConfirmation && confirmation.active && !secret.active && !controller.state.approval) confirmationPresented = true;
        });
      }
      catch { void stop(); }
    }

  }
  function restore(): void {
    if (timer) clearTimeout(timer);
    if (escapeTimer) clearTimeout(escapeTimer);
    input.removeListener("data", data);
    input.removeListener("end", stopEvent);
    input.removeListener("close", stopEvent);
    input.removeListener("error", stopEvent);
    output.removeListener("resize", resize);
    output.removeListener("drain", drain);
    for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const) process.removeListener(signal, stopEvent);
    try { input.setRawMode!(wasRaw); } catch { /* Continue restoring other owned modes. */ }
    if (!wasFlowing) input.pause();
    if (terminalEntered) {
      try { output.write("\x1b[?2004l\x1b[0m\x1b[?25h\x1b[?1049l"); } catch { /* Closed output cannot be restored. */ }
    }
  }
  function stop(): Promise<void> {
    if (stopPromise) return stopPromise;
    stopped = true;
    secret.cancel();
    confirmation.cancel();
    // Restore terminal before awaiting potentially slow provider cleanup.
    restore();
    stopPromise = controller.close().finally(() => {
      if (controller.exitRequested) {
        try { output.write("Dragons closed. Restart Dragons to use the selected profile and current credentials.\n"); } catch { /* Closed output. */ }
      }
      finish();
    });
    return stopPromise;
  }
  function stopEvent(): void { void stop().catch(() => {}); }
  function drain(): void { blocked = false; schedule(); }
  function resize(): void { presentationEpoch++; previous = []; pageRows = 0; presentedApprovalId = undefined; confirmationPresented = false; view.allowSelected = false; schedule(); }
  function handle(action: InputAction): void {
    if (stopped) return;
    if (secret.active) { secret.handle(action); schedule(); return; }
    if (confirmation.active && !["pageup", "pagedown"].includes(action.type)) {
      if ((confirmationPresented && !blocked && !controller.state.approval) || ["cancel", "interrupt", "quit"].includes(action.type)) confirmation.handle(action);
      schedule(); return;
    }
    if (action.type === "quit") { stopEvent(); return; }
    if (action.type === "interrupt") {
      if (controller.state.busy) controller.cancel(); else stopEvent();
      return;
    }
    if (!controller.state.busy && !controller.state.approval) {
      const choices = picker.dismissed ? [] : controller.choices(view.draft);
      if (choices.length && ["up", "down", "enter", "tab", "cancel"].includes(action.type)) {
        const value = picker.key(action.type, choices);
        if (value !== undefined) { view.draft = value; view.cursor = graphemes(value).length; picker.reset(); }
        schedule(); return;
      }
      if (["insert", "backspace", "delete"].includes(action.type)) picker.reset();
    }
    if (action.type === "cancel") { controller.cancel(); return; }
    if (controller.state.approval) {
      // No unseen or preselected approval on a new request, resize, or truncated frame.
      if (approvalId !== controller.state.approval.approvalId) { view.allowSelected = false; approvalId = controller.state.approval.approvalId; }
      const size = screenSize(output.columns ?? 80, output.rows ?? 24);
      if (size.width < 24 || size.height < 9 || blocked || presentedApprovalId !== controller.state.approval.approvalId) { view.allowSelected = false; return; }
      if (action.type === "tab") view.allowSelected = !view.allowSelected;
      if (action.type === "enter") { controller.decide(view.allowSelected ? "allow_once" : "deny"); view.allowSelected = false; }
      schedule();
      return;
    }
    if (action.type === "refresh") { void controller.refresh(); return; }
    if (action.type === "tab") { view.panel = view.panel === "conversation" ? "activity" : "conversation"; view.scroll = 0; }
    if (action.type === "pageup" && pageRows) view.scroll = Math.min(scrollLimit, view.scroll + pageRows);
    if (action.type === "pagedown" && pageRows) view.scroll = Math.max(0, view.scroll - pageRows);
    if (!controller.state.busy) {
      const parts = graphemes(view.draft);
      if (action.type === "left") view.cursor = Math.max(0, view.cursor - 1);
      if (action.type === "right") view.cursor = Math.min(parts.length, view.cursor + 1);
      if (action.type === "home") view.cursor = 0;
      if (action.type === "end") view.cursor = parts.length;
      if (action.type === "backspace" && view.cursor) { parts.splice(--view.cursor, 1); view.draft = parts.join(""); }
      if (action.type === "delete") { parts.splice(view.cursor, 1); view.draft = parts.join(""); }
      if (action.type === "insert") {
        const added = action.text.replace(/\n/g, " ").slice(0, Math.max(0, MAX_DRAFT - view.draft.length));
        const before = parts.slice(0, view.cursor).join("") + added;
        view.draft = before + parts.slice(view.cursor).join("");
        view.cursor = graphemes(before).length;
      }
      if (action.type === "enter" && view.draft.trim()) {
        const content = view.draft;
        view.draft = ""; view.cursor = 0; view.scroll = 0; view.panel = "conversation";
        void controller.submit(content);
      }
    }
    schedule();
  }
  function data(chunk: Buffer | string): void {
    if (escapeTimer) clearTimeout(escapeTimer);
    for (const action of decoder.feed(typeof chunk === "string" ? chunk : utf8.write(chunk))) handle(action);
    escapeTimer = setTimeout(() => { for (const action of decoder.flushEscape()) handle(action); }, 80);
  }

  output.on("error", stopEvent);
  try {
    for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const) process.on(signal, stopEvent);
    input.on("data", data);
    input.on("end", stopEvent);
    input.on("close", stopEvent);
    input.on("error", stopEvent);
    output.on("resize", resize);
    output.on("drain", drain);
    input.setRawMode(true);
    terminalEntered = true;
    blocked = !output.write("\x1b[?1049h\x1b[?25l\x1b[?2004h\x1b[2J");
    input.resume();
    paint();
    await controller.initialize({ resume: options.resume, provider: options.provider, model: options.model });
    schedule();
    await done;
  } finally {
    await stop().catch(() => {});
    output.removeListener("error", stopEvent);
  }
}
