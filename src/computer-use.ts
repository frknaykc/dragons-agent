import type { AgentTool, ToolResult, ToolExecutionOptions } from "./tools.js";

/** Host-provided desktop adapter. Its dispatch MUST verify window identity, snapshot revision,
 * element identity, protection status and background routing atomically with the input event.
 * It MUST honor abort before dispatch; an adapter that focuses the desktop or ignores abort
 * is not suitable for this interface. No native adapter is bundled here.
 */
export type DesktopWindow = {
  id: string;
  applicationId: string;
  title: string;
  width: number;
  height: number;
  protected: boolean;
};
export type DesktopElement = {
  id: string;
  role: string;
  label: string;
  x: number;
  y: number;
  width: number;
  height: number;
  editable: boolean;
  protected: boolean;
};
export type DesktopSnapshot = {
  window: DesktopWindow;
  revision: string;
  elements: readonly DesktopElement[];
  /** Optional bounded image from a trusted adapter. The owned Dragons window is metadata-only. */
  png?: Uint8Array;
};
export type DesktopDriver = {
  /** Host-selected surface for tool discovery; dispatch still validates the live target. */
  readonly surface?: "dragons-kanban";
  listWindows(signal: AbortSignal): Promise<readonly DesktopWindow[]>;
  capture(windowId: string, signal: AbortSignal): Promise<DesktopSnapshot>;
  /** Both dispatch methods must fail closed on stale revision, focus/window mismatch or protected UI. */
  click(request: { windowId: string; revision: string; elementId: string }, signal: AbortSignal): Promise<void>;
  typeText(request: { windowId: string; revision: string; elementId: string; text: string }, signal: AbortSignal): Promise<void>;
};
export type DesktopConsentRequest = Readonly<{
  action: "list" | "capture" | "click" | "type";
  windowId?: string;
  applicationId?: string;
  title?: string;
  elementLabel?: string;
  /** Only the trusted consent surface receives typed content; do not persist it. */
  text?: string;
}>;
export type ComputerUseOptions = {
  /** Host-trusted driver; never resolve executable paths, scripts or app IDs from model input. */
  driver: DesktopDriver;
  /** Explicit host-owned application allowlist. Empty/default is disabled. */
  allowedApplications: readonly string[];
  /** Fresh per-call user decision; only literal true grants this single action. */
  consent: (request: DesktopConsentRequest, signal: AbortSignal) => Promise<boolean>;
  timeoutMilliseconds?: number;
};

const MAX_WINDOWS = 32;
const MAX_ELEMENTS = 128;
const MAX_PNG_BYTES = 24_576;
const MAX_TEXT_BYTES = 256;
const MAX_DIMENSION = 1920;
const MAX_ID = 128;
const MAX_LABEL = 160;
const DEFAULT_TIMEOUT = 10_000;
const protectedSurface = /(?:password|passcode|passkey|credential|secret|token|api[ _-]?key|2fa|otp|one[ _-]?time|verification code|authenticator|credit[ _-]?card|debit[ _-]?card|payment|billing|checkout|bank|wallet|security|permission|privacy|system settings|system preferences|terminal|powershell|command prompt|shell|sudo|keychain|login|sign[ _-]?in)/i;
const forbiddenText = /(?:password|passcode|passkey|secret|token|api[ _-]?key|bearer|authorization|otp|2fa|verification code|card number|cvv|cvc|private key|BEGIN [A-Z ]*PRIVATE KEY|(?:\d[ -]?){12,19}|\b\d{4,8}\b|[A-Za-z0-9+/=_-]{32,})/i;

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
function identifier(value: unknown): value is string {
  return typeof value === "string" && value.length > 0 && value.length <= MAX_ID && /^[\x21-\x7e]+$/.test(value);
}
function label(value: unknown): value is string {
  return typeof value === "string" && value.length <= MAX_LABEL && !/[\x00-\x1f\x7f]/.test(value);
}
function dimension(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0 && value <= MAX_DIMENSION;
}
function validWindow(window: DesktopWindow, allowed: ReadonlySet<string>): boolean {
  return record(window) && identifier(window.id) && identifier(window.applicationId)
    && allowed.has(window.applicationId) && label(window.title) && !protectedSurface.test(window.title)
    && window.protected === false && dimension(window.width) && dimension(window.height);
}
function validElement(element: DesktopElement, window: DesktopWindow): boolean {
  return record(element) && identifier(element.id) && label(element.role) && label(element.label)
    && !protectedSurface.test(`${element.role} ${element.label}`) && element.protected === false
    && typeof element.editable === "boolean" && Number.isSafeInteger(element.x) && Number.isSafeInteger(element.y)
    && dimension(element.width) && dimension(element.height) && element.x >= 0 && element.y >= 0
    && element.x + element.width <= window.width && element.y + element.height <= window.height;
}
function exactInput(value: unknown, keys: readonly string[]): value is Record<string, unknown> {
  return record(value) && Object.keys(value).length === keys.length && keys.every((key) => Object.hasOwn(value, key));
}
function denied(message: string): ToolResult { return { ok: false, output: message }; }

/** Explicit opt-in tools. All are EXECUTE so runAgent must authorize each tool call; the
 * additional host consent is deliberately independent of runtime session approvals. */
export function createComputerUseTools(options: ComputerUseOptions): AgentTool[] {
  if (!options || !record(options.driver) || typeof options.driver.listWindows !== "function"
    || typeof options.driver.capture !== "function" || typeof options.driver.click !== "function"
    || typeof options.driver.typeText !== "function" || typeof options.consent !== "function"
    || !Array.isArray(options.allowedApplications) || !options.allowedApplications.length
    || options.allowedApplications.length > 16 || !options.allowedApplications.every(identifier)) {
    throw new Error("Computer use requires a trusted driver, fresh consent and explicit application allowlist.");
  }
  const allowed = new Set(options.allowedApplications);
  if (allowed.size !== options.allowedApplications.length) throw new Error("Duplicate allowed application.");
  const timeout = options.timeoutMilliseconds ?? DEFAULT_TIMEOUT;
  if (!Number.isSafeInteger(timeout) || timeout < 100 || timeout > 15_000) throw new Error("Invalid computer use timeout.");
  let busy = false;
  const perform = async (signal: AbortSignal | undefined, run: (signal: AbortSignal) => Promise<ToolResult>): Promise<ToolResult> => {
    if (busy) return denied("Desktop action already in progress.");
    if (signal?.aborted) return denied("Desktop action cancelled.");
    busy = true;
    const controller = new AbortController();
    const abort = (): void => controller.abort();
    signal?.addEventListener("abort", abort, { once: true });
    const timer = setTimeout(abort, timeout);
    // A non-cooperative adapter is a host integration defect: keep the tool locked
    // until its operation settles even if the caller has already timed out.
    const operation = Promise.resolve().then(() => run(controller.signal)).catch(() =>
      denied("Desktop adapter or consent failed; action outcome may be uncertain."));
    void operation.then(() => { busy = false; });
    try {
      const result = await Promise.race([
        operation,
        new Promise<ToolResult>((resolve) => {
          const cancelled = (): void => resolve(denied("Desktop action cancelled or timed out."));
          controller.signal.addEventListener("abort", cancelled, { once: true });
          if (controller.signal.aborted) cancelled();
        }),
      ]);
      return controller.signal.aborted ? denied("Desktop action cancelled or timed out.") : result;
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener("abort", abort);
    }
  };
  const consent = async (request: DesktopConsentRequest, signal: AbortSignal): Promise<boolean> => {
    if (signal.aborted) return false;
    const approved = await options.consent(Object.freeze(request), signal);
    return approved === true && !signal.aborted;
  };
  const windows = async (signal: AbortSignal): Promise<readonly DesktopWindow[] | null> => {
    const found = await options.driver.listWindows(signal);
    if (!Array.isArray(found) || found.length > MAX_WINDOWS) return null;
    const ids = new Set<string>();
    for (const window of found) {
      if (!record(window) || !identifier(window.id) || ids.has(window.id)) return null;
      ids.add(window.id);
    }
    return found;
  };
  const selected = async (windowId: string, signal: AbortSignal): Promise<DesktopWindow | null> => {
    const list = await windows(signal);
    const window = list?.find((item) => item.id === windowId);
    return window && validWindow(window, allowed) ? window : null;
  };
  const snapshot = async (window: DesktopWindow, signal: AbortSignal): Promise<DesktopSnapshot | null> => {
    const state = await options.driver.capture(window.id, signal);
    if (!record(state) || !record(state.window) || !validWindow(state.window as DesktopWindow, allowed)
      || state.window.id !== window.id || state.window.applicationId !== window.applicationId
      || state.window.title !== window.title || state.window.width !== window.width || state.window.height !== window.height
      || !identifier(state.revision) || !Array.isArray(state.elements) || state.elements.length > MAX_ELEMENTS
      || (state.png !== undefined && (!(state.png instanceof Uint8Array) || state.png.byteLength > MAX_PNG_BYTES
      || state.png.byteLength < 8 || !Buffer.from(state.png.subarray(0, 8)).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))))) return null;
    const ids = new Set<string>();
    for (const element of state.elements) {
      if (!validElement(element, window) || ids.has(element.id)) return null;
      ids.add(element.id);
    }
    return state as DesktopSnapshot;
  };
  const getTarget = async (input: unknown, signal: AbortSignal): Promise<{ window: DesktopWindow; state: DesktopSnapshot; element: DesktopElement } | null> => {
    if (!record(input) || !identifier(input.windowId) || !identifier(input.revision) || !identifier(input.elementId)) return null;
    const window = await selected(input.windowId, signal);
    if (!window || signal.aborted) return null;
    const state = await snapshot(window, signal);
    if (!state || state.revision !== input.revision || signal.aborted) return null;
    const element = state.elements.find((item) => item.id === input.elementId);
    return element ? { window, state, element } : null;
  };
  const board = options.driver.surface === "dragons-kanban";
  const actions: readonly ("click" | "type")[] = board ? ["click"] : ["click", "type"];
  const tools: AgentTool[] = [
    {
      name: "computer_list_windows", operation: "EXECUTE",
      description: board ? "First list the Dragons desktop window for the Kanban Refresh board button; use its windowId with computer_capture_window. Fresh consent required."
        : "List explicitly allowed desktop windows after fresh user consent; no system-wide control.",
      inputSchema: { type: "object", properties: {}, additionalProperties: false },
      execute(input: unknown, execution?: ToolExecutionOptions) {
        if (!exactInput(input, [])) return Promise.resolve(denied("Invalid desktop request."));
        return perform(execution?.signal, async (signal) => {
          if (!await consent({ action: "list" }, signal)) return denied("Desktop consent denied or cancelled.");
          const list = await windows(signal);
          if (!list) return denied("Invalid desktop window list.");
          return { ok: true, output: JSON.stringify(list.filter((item) => validWindow(item, allowed)).map((item) =>
            ({ id: item.id, applicationId: item.applicationId, title: item.title, width: item.width, height: item.height }))) };
        });
      },
    },
    {
      name: "computer_capture_window", operation: "EXECUTE",
      description: board ? "Inspect the Dragons Kanban Refresh board button after computer_list_windows. Returns its elementId and revision for computer_click_element, not pixels. Fresh consent required."
        : "Inspect accessibility elements in one allowed window with fresh consent. The Dragons window returns metadata only; other trusted adapters may include a bounded PNG.",
      inputSchema: { type: "object", properties: { windowId: { type: "string" } }, required: ["windowId"], additionalProperties: false },
      execute(input: unknown, execution?: ToolExecutionOptions) {
        if (!exactInput(input, ["windowId"]) || !identifier(input.windowId)) return Promise.resolve(denied("Invalid desktop request."));
        return perform(execution?.signal, async (signal) => {
          const window = await selected(input.windowId as string, signal);
          if (!window) return denied("Window unavailable or protected.");
          if (!await consent({ action: "capture", windowId: window.id, applicationId: window.applicationId, title: window.title }, signal))
            return denied("Desktop consent denied or cancelled.");
          const state = await snapshot(window, signal);
          if (!state) return denied("Window changed, protected or capture exceeded limits.");
          return { ok: true, output: JSON.stringify({ windowId: window.id, revision: state.revision,
            elements: state.elements.map(({ id, role, label, x, y, width, height, editable }) =>
              ({ id, role, label, x, y, width, height, editable })), ...(state.png ? { pngBase64: Buffer.from(state.png).toString("base64") } : {}) }) };
        });
      },
    },
    ...actions.map((action): AgentTool => ({
      name: action === "click" ? "computer_click_element" : "computer_type_element", operation: "EXECUTE",
      description: board ? 'Click the Dragons desktop UI Kanban “Refresh board” button (Refresh board düğmesine bir kez tıkla). Use computer_list_windows then computer_capture_window for fresh target IDs. Separate consent required.'
        : `Background ${action} on a fresh, pinned accessibility element in an allowed window; requires separate user consent each time.`,
      inputSchema: { type: "object", properties: {
        windowId: { type: "string" }, revision: { type: "string" }, elementId: { type: "string" },
        ...(action === "type" ? { text: { type: "string", maxLength: MAX_TEXT_BYTES } } : {}),
      }, required: action === "type" ? ["windowId", "revision", "elementId", "text"] : ["windowId", "revision", "elementId"], additionalProperties: false },
      execute(input: unknown, execution?: ToolExecutionOptions) {
        if (!exactInput(input, action === "type" ? ["windowId", "revision", "elementId", "text"] : ["windowId", "revision", "elementId"]))
          return Promise.resolve(denied("Invalid desktop request."));
        if (action === "type" && (typeof input.text !== "string" || !input.text.length
          || Buffer.byteLength(input.text) > MAX_TEXT_BYTES || /[\x00-\x1f\x7f]/.test(input.text)
          || forbiddenText.test(input.text))) return Promise.resolve(denied("Sensitive or invalid text cannot be typed."));
        return perform(execution?.signal, async (signal) => {
          const target = await getTarget(input, signal);
          if (!target) return denied("Window or element unavailable, changed or protected.");
          if (action === "type" && (!target.element.editable || !/^(?:AXTextField|AXTextArea|TextField|TextArea|textbox)$/i.test(target.element.role)))
            return denied("Target is not a safe editable text field.");
          const { window, state, element } = target;
          if (!await consent({ action, windowId: window.id, applicationId: window.applicationId,
            title: window.title, elementLabel: element.label, ...(action === "type" ? { text: input.text as string } : {}) }, signal))
            return denied("Desktop consent denied or cancelled.");
          if (signal.aborted) return denied("Desktop action cancelled.");
          if (action === "click") await options.driver.click({ windowId: window.id, revision: state.revision, elementId: element.id }, signal);
          else await options.driver.typeText({ windowId: window.id, revision: state.revision, elementId: element.id, text: input.text as string }, signal);
          return { ok: true, output: "Desktop input dispatched to the pinned window; capture again to verify the effect." };
        });
      },
    })),
  ];
  for (const tool of tools) tool.approvalMode = "per_call";
  return tools;
}
