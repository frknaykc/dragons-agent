import { randomUUID } from "node:crypto";
import type { DesktopConsentRequest, DesktopDriver, DesktopSnapshot, DesktopWindow } from "../computer-use.js";

/** This adapter never addresses the OS desktop. Its only target is the isolated Dragons view. */
export const OWNED_APPLICATION = "dragons-agent";
const TARGET = "kanban-refresh";


type Reply = { id: string; revision?: string; element?: {
  id: string; role: string; label: string; x: number; y: number; width: number; height: number;
  editable: boolean; protected: boolean;
}; ok?: boolean };
type Frame = { url: string };
type Contents = {
  isDestroyed(): boolean;
  mainFrame: Frame;
  send(channel: string, message: unknown): void;

};
type Window = {
  isDestroyed(): boolean;
  webContents: Contents;
  getContentBounds(): { width: number; height: number };
  getTitle(): string;
};
type Sender = { sender: Contents; senderFrame: Frame };

/** The main process supplies only the one BrowserWindow it created; no renderer-selected IDs or selectors. */
export function createOwnedComputerDriver(page: string, transport: {
  window(): Window | undefined;
  onReply(handler: (sender: Sender, reply: unknown) => void): () => void;
}): { windowId: string; driver: DesktopDriver; consent(request: DesktopConsentRequest, signal: AbortSignal): Promise<boolean>; close(): void;
  authorize(sender: Sender, request: unknown): boolean;
  setConsent(decide: (request: DesktopConsentRequest, signal: AbortSignal) => Promise<boolean>): void } {
  const id = `dragons-${randomUUID()}`;
  const sameDocument = (url: string): boolean => url.split("#", 1)[0] === page;
  let closed = false;
  let decide: ((request: DesktopConsentRequest, signal: AbortSignal) => Promise<boolean>) | undefined;
  const pending = new Map<string, { resolve(reply: Reply): void; reject(error: Error): void; signal: AbortSignal;
    action: string; revision?: string; authorized: boolean }>();
  const current = (): Window | undefined => {
    const window = transport.window();
    return !closed && window && !window.isDestroyed() && !window.webContents.isDestroyed()
      && window.getTitle() === "Dragons Agent" && sameDocument(window.webContents.mainFrame?.url ?? "") ? window : undefined;
  };
  const trusted = (sender: Sender): boolean => {
    const window = current();
    return !!window && sender.sender === window.webContents && sender.senderFrame === window.webContents.mainFrame
      && sameDocument(sender.senderFrame.url);
  };
  const off = transport.onReply((sender, message) => {
    if (!trusted(sender) || !message || typeof message !== "object") return;
    const reply = message as Reply;
    if (typeof reply.id !== "string") return;
    const entry = pending.get(reply.id);
    if (entry && !entry.signal.aborted && (entry.action === "capture" || entry.authorized || reply.ok === false)) entry.resolve(reply);
  });
  function alive(signal: AbortSignal): Window {
    const window = current();
    if (signal.aborted || !window) throw new Error("Owned window unavailable or action cancelled.");
    return window;
  }
  function metadata(signal: AbortSignal): DesktopWindow {
    const window = alive(signal);
    const bounds = window.getContentBounds();
    if (!Number.isSafeInteger(bounds.width) || !Number.isSafeInteger(bounds.height)
      || bounds.width < 200 || bounds.height < 50 || bounds.width > 1920 || bounds.height > 1920)
      throw new Error("Owned window outside supported dimensions.");
    return { id, applicationId: OWNED_APPLICATION, title: "Dragons Agent", width: bounds.width, height: bounds.height, protected: false };
  }
  async function exchange(action: "capture" | "click", revision: string | undefined, signal: AbortSignal): Promise<Reply> {
    const window = alive(signal);
    const key = randomUUID();
    return new Promise<Reply>((resolve, reject) => {
      const timer = setTimeout(() => finish(new Error("Owned window did not respond.")), 3000);
      const abort = () => finish(new Error("Owned action cancelled."));
      function finish(error?: Error, reply?: Reply) {
        clearTimeout(timer); signal.removeEventListener("abort", abort); pending.delete(key);
        if (error) reject(error); else resolve(reply!);
      }
      pending.set(key, { signal, action, revision, authorized: false, resolve: (reply) => finish(undefined, reply), reject: (error) => finish(error) });
      signal.addEventListener("abort", abort, { once: true });
      if (signal.aborted || !current()) { finish(new Error("Owned action cancelled.")); return; }
      try {
        window.webContents.send("dragons:computer:action", { id: key, action, revision, windowId: id, elementId: TARGET });
      } catch {
        finish(new Error("Owned window delivery failed."));
      }
    });
  }
  const driver: DesktopDriver = {
    surface: "dragons-kanban",
    async listWindows(signal) { return [metadata(signal)]; },
    async capture(windowId, signal): Promise<DesktopSnapshot> {
      if (windowId !== id) throw new Error("Unknown window.");
      const window = alive(signal);
      const before = metadata(signal);
      const reply = await exchange("capture", undefined, signal);
      if (!reply.ok || typeof reply.revision !== "string" || !/^[\x21-\x7e]{1,128}$/.test(reply.revision)
        || !reply.element || reply.element.id !== TARGET || reply.element.role !== "AXButton"
        || reply.element.label !== "Refresh board" || reply.element.editable !== false || reply.element.protected !== false)
        throw new Error("Owned control unavailable.");
      const element = reply.element;
      if (![element.x, element.y, element.width, element.height].every(Number.isSafeInteger)
        || element.x < 0 || element.y < 0 || element.width < 1 || element.height < 1
        || element.x + element.width > before.width || element.y + element.height > before.height)
        throw new Error("Invalid owned control bounds.");
      // Inspect the authorized control only. Even a small window crop can include an overlay.
      const after = await exchange("capture", undefined, signal);
      if (!after.ok || after.revision !== reply.revision || signal.aborted || current() !== window
        || window.getContentBounds().width !== before.width
        || window.getContentBounds().height !== before.height) throw new Error("Unsafe or stale capture.");
      const { x, y, width, height } = element;
      return { window: before, revision: reply.revision, elements: [{ id: TARGET, role: "AXButton", label: "Refresh board", x, y, width, height, editable: false, protected: false }] };
    },
    async click(request, signal) {
      if (request.windowId !== id || request.elementId !== TARGET || !request.revision) throw new Error("Invalid target.");
      alive(signal);
      const reply = await exchange("click", request.revision, signal);
      if (!reply.ok || signal.aborted || !current()) throw new Error("Owned action refused or cancelled.");
    },
    async typeText() { throw new Error("No safe editable owned controls are exposed."); },
  };
  return {
    windowId: id,
    driver,
    setConsent(callback) { decide = callback; },
    async consent(request, signal) { return !closed && !signal.aborted && !!decide && await decide(request, signal) === true && !signal.aborted && !!current(); },
    authorize(sender, input) {
      if (!trusted(sender) || !input || typeof input !== "object") return false;
      const { id: key, revision, windowId, elementId } = input as Record<string, unknown>;
      if (typeof key !== "string" || typeof revision !== "string") return false;
      const entry = pending.get(key);
      if (!entry || entry.authorized || entry.action !== "click" || entry.signal.aborted || entry.revision !== revision
        || windowId !== id || elementId !== TARGET) return false;
      entry.authorized = true;
      return true;
    },
    close() { if (closed) return; closed = true; off(); for (const entry of pending.values()) entry.reject(new Error("Owned window closed.")); pending.clear(); },
  };
}
