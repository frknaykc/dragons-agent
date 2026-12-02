import { contextUrlFromArguments, INLINE_URL_TOOL } from "../inline-context-url.js";
import { formatLspApproval, lspApprovalFromArguments } from "../lsp-approval.js";
import { toolMutationWarning } from "../tool-mutation-warning.js";
import type { ToolOperation, ToolResult } from "../tools.js";
import { pathToFileURL } from "node:url";
import stringWidth from "string-width";
import { DRAGONS_ART, DRAGONS_MOTTO, DRAGONS_TITLE } from "./banner.js";

export type ActivityState = "idle" | "thinking" | "reading" | "searching" | "editing" | "running" | "approval" | "cancelled" | "error";

export type TerminalRendererOptions = {
  write: (text: string) => void;
  isTTY: boolean;
  color: boolean;
  width: number;
  resizeSource?: NodeJS.EventEmitter & { columns?: number };
  now?: () => number;
};

export type StatusLineOptions = {
  model: string;
  state: ActivityState;
  frame: number;
  sessionElapsedMs: number;
  runElapsedMs?: number;
  width?: number;
};

export type ToolPresentation = {
  name: string;
  operation: ToolOperation;
  arguments: string;
};

export type ApprovalPresentation = ToolPresentation;

type StartupMetadata = {
  provider: string;
  model: string;
  workingDirectory: string;
};

const ACTIVE_BAR_WIDTH = 10;
const SPINNER_FRAMES = ["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"];
const ANSI = {
  reset: "\x1b[0m",
  dim: "\x1b[2m",
  cyan: "\x1b[36m",
  yellow: "\x1b[33m",
  orange: "\x1b[33m",
  brightYellow: "\x1b[93m",
  green: "\x1b[32m",
  red: "\x1b[31m",
};

const FIRE_GOLD = [255, 185, 45] as const;
const FIRE_RED = [230, 57, 46] as const;

function truncate(text: string, width: number): string {
  if (stringWidth(text) <= width) return text;
  if (width <= 1) return "…";
  return `${fitLine(text, width - 1)}…`;
}

function style(text: string, sequence: string, color: boolean): string {
  return color ? `${sequence}${text}${ANSI.reset}` : text;
}

/** A continuous gold-to-red ramp, rather than repeating color stripes. */
function fireGradient(text: string, color: boolean): string {
  const lines = text.split("\n");
  return lines.map((line, index) => {
    const progress = index / Math.max(1, lines.length - 1);
    const rgb = FIRE_GOLD.map((start, channel) => Math.round(start + (FIRE_RED[channel]! - start) * progress));
    return style(line, `\x1b[38;2;${rgb.join(";")}m`, color);
  }).join("\n");
}

function fitLine(text: string, width: number): string {
  let result = "";
  for (const character of text) {
    if (stringWidth(result + character) > width) break;
    result += character;
  }
  return result;
}

function centered(text: string, width: number): string {
  return text.split("\n").map((line) => {
    const content = fitLine(line.trim(), width);
    return " ".repeat(Math.max(0, Math.floor((width - stringWidth(content)) / 2))) + content;
  }).join("\n");
}

function dragonFrame(width: number, color: boolean): string {
  const columns = Math.max(4, Math.floor(width));
  const inner = columns - 4;
  const art = DRAGONS_ART.split("\n");
  const artWidth = Math.max(...art.map((line) => stringWidth(line)));
  const padding = " ".repeat(Math.max(0, Math.floor((inner - artWidth) / 2)));
  const border = (text: string) => style(text, ANSI.red, color);
  const painted = fireGradient(art.map((line) => {
    const content = fitLine(padding + line, inner);
    return content + " ".repeat(inner - stringWidth(content));
  }).join("\n"), color).split("\n");
  return [
    border(`╭${"─".repeat(columns - 2)}╮`),
    ...painted.map((line) => `${border("│")} ${line} ${border("│")}`),
    border(`╰${"─".repeat(columns - 2)}╯`),
  ].join("\n");
}

function activityBar(state: ActivityState, frame: number): string {
  if (state === "idle") return "░".repeat(ACTIVE_BAR_WIDTH);
  const filled = Math.min(ACTIVE_BAR_WIDTH, 1 + ((frame % 5) * 2));
  return `${"▓".repeat(filled)}${"░".repeat(ACTIVE_BAR_WIDTH - filled)}`;
}

function conciseArgument(arguments_: string): string {
  try {
    const parsed = JSON.parse(arguments_) as Record<string, unknown>;
    if (typeof parsed.patch === "string") {
      const files = [...parsed.patch.matchAll(/^\+\+\+ (?:[ab]\/)?([^\n\t ]+)/gm)].map((match) => match[1]).filter(Boolean).slice(0, 4);
      return files.length ? `patch: ${files.join(", ")}${parsed.patch.length > 2_000 ? " (large)" : ""}` : "patch";
    }
    const value = parsed.command ?? parsed.path ?? parsed.pattern ?? parsed.query ?? parsed.name;
    if (typeof value !== "string" || !value) return "";
    return parsed.pattern === value || parsed.query === value ? JSON.stringify(value) : value;
  } catch {
    return "";
  }
}

export function formatElapsedTime(elapsedMs: number): string {
  const totalSeconds = Math.max(0, Math.floor(elapsedMs / 1_000));
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return minutes === 0 ? `${seconds}s` : `${minutes}m ${String(seconds).padStart(2, "0")}s`;
}

export function formatSeparator(width: number): string {
  return "─".repeat(Math.max(1, Math.floor(width)));
}

export function formatStatusLine(options: StatusLineOptions): string {
  const runElapsed = options.runElapsedMs ?? 0;
  const spinner = options.state === "idle" ? "" : `${SPINNER_FRAMES[options.frame % SPINNER_FRAMES.length]} `;
  const line = `⚕ ${options.model} │ [${activityBar(options.state, options.frame)}] ${spinner}${options.state} │ ${formatElapsedTime(options.sessionElapsedMs)} │ ⏲ ${formatElapsedTime(runElapsed)}`;
  return options.width === undefined ? line : truncate(line, Math.max(1, options.width));
}

export function formatToolEvent(presentation: ToolPresentation): string {
  const marker = presentation.operation === "READ" ? "◇" : presentation.operation === "WRITE" ? "◆" : "▶";
  const argument = conciseArgument(presentation.arguments);
  return `${marker} ${presentation.name}${argument ? `  ${argument}` : ""}`;
}

export function formatToolCompletion(name: string, ok: boolean): string {
  return `${ok ? "✓" : "✗"} ${name}`;
}

export function formatApproval(presentation: ApprovalPresentation, width: number): string {
  const usableWidth = Math.max(28, Math.floor(width));
  const title = " Permission required ";
  const top = `╭─${title}${"─".repeat(Math.max(1, usableWidth - title.length - 3))}╮`;
  const scope = presentation.name === "lsp_diagnostics_start" ? lspApprovalFromArguments(presentation.arguments) : undefined;
  if (presentation.name === "lsp_diagnostics_start" && !scope) return "LSP approval unavailable: scope cannot be safely displayed. Denied.\n";
  const url = presentation.name === INLINE_URL_TOOL ? contextUrlFromArguments(presentation.arguments) : undefined;
  if (presentation.name === INLINE_URL_TOOL && !url) return "URL approval scope unavailable. Denied.\n";
  const summary = url ? `HTTPS GET (one request, no redirects): ${url}` : scope ? formatLspApproval(scope) : conciseArgument(presentation.arguments);
  const lines = [top, `│ ${presentation.operation} · ${presentation.name}`];
  if (summary) lines.push(`│ ${summary}`);
  lines.push(`╰${"─".repeat(Math.max(1, usableWidth - 2))}╯`, url ? "One network request. Allow once? [y]  Deny? [N] " : scope ? "One document, one process. Allow once? [y]  Deny? [N] " : "Allow once? [y]  Allow matching scope for session? [session]  Deny? [N] ");
  return lines.join("\n");
}

export class TerminalRenderer {
  private readonly startedAt: number;
  private readonly now: () => number;
  private frame = 0;
  private state: ActivityState = "idle";
  private runStartedAt: number | undefined;
  private timer: NodeJS.Timeout | undefined;
  private transientVisible = false;
  private transientCells = 0;
  private metadata: StartupMetadata | undefined;

  constructor(private readonly options: TerminalRendererOptions) {
    this.now = options.now ?? Date.now;
    this.startedAt = this.now();
    if (options.isTTY) options.resizeSource?.on("resize", this.resize);
  }

  private get width(): number {
    const width = this.options.resizeSource?.columns ?? this.options.width;
    return Number.isFinite(width) && width >= 1 ? Math.floor(width) : 80;
  }

  private readonly resize = (): void => {
    if (!this.transientVisible) return;
    this.clearTransient();
    this.renderTransient();
  };

  renderStartup(metadata: StartupMetadata): void {
    this.metadata = metadata;
    if (!this.options.isTTY) return;
    const title = centered(DRAGONS_TITLE, this.width);
    this.options.write(`${style(title, ANSI.red, this.options.color)}\n\n${dragonFrame(this.width, this.options.color)}\n\n${fireGradient(centered(DRAGONS_MOTTO, this.width), this.options.color)}\n${style(centered(`${metadata.provider} · ${metadata.model}`, this.width), ANSI.yellow, this.options.color)}\n${style(centered(metadata.workingDirectory, this.width), ANSI.dim, this.options.color)}\n\n`);
  }

  renderComposer(model?: string): void {
    if (this.metadata && model !== undefined) this.metadata = { ...this.metadata, model };
    if (!this.options.isTTY) {
      this.options.write("> ");
      return;
    }
    const line = this.statusLine();
    const separator = style(formatSeparator(this.width), ANSI.red, this.options.color);
    const identity = style("𓆩 DRAGON 𓆪", ANSI.orange, this.options.color);
    const hint = style(fitLine("Ask anything, or type / for commands…", Math.max(0, this.width - stringWidth("  𓆩 DRAGON 𓆪  › ") - 1)), ANSI.dim, this.options.color);
    const cursor = style("›", ANSI.brightYellow, this.options.color);
    this.options.write(`${line}\n${separator}\n\n${separator}\x1b[1A\r  ${identity} ${hint} ${cursor} `);
  }

  finishComposer(): void {
    if (!this.options.isTTY) return;
    this.options.write(`\r\x1b[2K${style(formatSeparator(this.width), ANSI.red, this.options.color)}\n`);
  }

  startRun(state: ActivityState = "thinking"): void {
    this.stopTransient();
    this.state = state;
    this.runStartedAt = this.now();
    if (!this.options.isTTY) return;
    this.renderTransient();
    this.timer = setInterval(() => {
      this.frame += 1;
      this.renderTransient();
    }, 120);
    this.timer.unref();
  }

  setActivity(state: ActivityState): void {
    this.stopTransient();
    this.state = state;
    if (this.options.isTTY && this.runStartedAt !== undefined && state !== "approval") {
      this.renderTransient();
      this.timer = setInterval(() => {
        this.frame += 1;
        this.renderTransient();
      }, 120);
      this.timer.unref();
    }
  }

  renderMessage(text: string): void {
    this.stopTransient();
    this.options.write(text);
  }

  renderToolStarted(presentation: ToolPresentation): void {
    this.stopTransient();
    if (!this.options.isTTY) {
      this.options.write(`\n• ${presentation.name}\n`);
      return;
    }
    const output = style(formatToolEvent(presentation), presentation.operation === "READ" ? ANSI.cyan : ANSI.yellow, this.options.color);
    this.options.write(`\n${output}\n`);
    const state = presentation.operation === "READ"
      ? (presentation.name === "grep" || presentation.name === "search_files" ? "searching" : "reading")
      : presentation.operation === "WRITE" ? "editing" : "running";
    this.setActivity(state);
  }

  renderToolCompleted(name: string, ok: boolean, changedPaths?: string[], rollbackCoverage?: ToolResult["rollbackCoverage"],
    lspDiagnostics?: string, artifact?: ToolResult["artifact"]): void {
    this.stopTransient();
    if (lspDiagnostics) this.options.write(`\n${lspDiagnostics}\n`);
    const warning = toolMutationWarning({ ok, changedPaths, rollbackCoverage });
    if (warning) this.options.write(`\n${warning}\n`);
    if (!this.options.isTTY) {
      this.options.write(`\n${formatToolCompletion(name, ok)}\n`);
    } else {
      const output = style(formatToolCompletion(name, ok), ok ? ANSI.green : ANSI.red, this.options.color);
      this.options.write(`\n${output}\n`);
      if (ok) this.setActivity("thinking");
    }
    if ((name !== "attach_file" && name !== "generate_image") || !ok || !artifact || !/^[^\x00-\x1f\x7f]{1,512}$/.test(artifact.path)
      || !/^[^\x00-\x1f\x7f]{1,2048}$/.test(artifact.absolutePath)) return;
    const action = this.options.isTTY
      ? `\x1b]8;;${pathToFileURL(artifact.absolutePath).href}\x1b\\Open / download\x1b]8;;\x1b\\`
      : `Open / download: ${artifact.absolutePath}`;
    const preview = artifact.preview?.replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g, "").slice(0, 2048);
    this.options.write(`\nAttachment: ${artifact.path} (${artifact.bytes} bytes, ${artifact.mimeType})\n${preview ? `Preview:\n${preview}\n` : ""}${action}\n`);
  }

  renderApproval(presentation: ApprovalPresentation): void {
    this.stopTransient();
    this.state = "approval";
    if (!this.options.isTTY && presentation.name === "lsp_diagnostics_start") {
      const scope = lspApprovalFromArguments(presentation.arguments);
      this.options.write(scope ? `\n? Allow EXECUTE lsp_diagnostics_start\n${formatLspApproval(scope)}\nOne document, one process. [y/N] ` : "LSP approval unavailable: scope cannot be safely displayed. Denied.\n");
      return;
    }
    if (!this.options.isTTY) {
      this.options.write(`\n? Allow ${presentation.operation} ${presentation.name} with ${presentation.arguments}? [y/N] `);
      return;
    }
    this.options.write(`\n${style(formatApproval(presentation, this.width), ANSI.yellow, this.options.color)}`);
  }

  renderCancelled(): void {
    this.stopTransient();
    this.state = "cancelled";
    this.options.write(this.options.isTTY ? "\n⊘ cancelled\n" : "\nCancelled.\n");
  }

  renderError(message: string): void {
    this.stopTransient();
    this.state = "error";
    const output = this.options.isTTY ? `✗ ${message}` : `Error: ${message}`;
    this.options.write(`\n${style(output, ANSI.red, this.options.color)}\n`);
  }

  finishRun(): void {
    this.stopTransient();
    this.state = "idle";
    this.runStartedAt = undefined;
  }

  dispose(): void {
    this.stopTransient();
    this.options.resizeSource?.removeListener("resize", this.resize);
  }

  private statusLine(): string {
    return style(formatStatusLine({
      model: this.metadata?.model ?? "--",
      state: this.state,
      frame: this.frame,
      sessionElapsedMs: this.now() - this.startedAt,
      runElapsedMs: this.runStartedAt === undefined ? undefined : this.now() - this.runStartedAt,
      width: Math.max(1, this.width - 1),
    }), ANSI.yellow, this.options.color);
  }

  private renderTransient(): void {
    if (!this.options.isTTY || this.runStartedAt === undefined) return;
    const line = this.statusLine();
    this.options.write(`\r\x1b[2K${line}`);
    this.transientCells = stringWidth(line);
    this.transientVisible = true;
  }

  private stopTransient(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
    this.clearTransient();
  }

  private clearTransient(): void {
    if (this.transientVisible && this.options.isTTY) {
      const rows = Math.floor(Math.max(0, this.transientCells - 1) / this.width);
      this.options.write(rows ? `\r\x1b[${rows}A\x1b[0J` : "\r\x1b[2K");
    }
    this.transientVisible = false;
  }
}

export function createTerminalRenderer(options: TerminalRendererOptions): TerminalRenderer {
  return new TerminalRenderer(options);
}
