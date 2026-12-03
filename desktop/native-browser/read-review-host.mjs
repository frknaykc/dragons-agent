import { redactStoredText } from "../../dist/runtime-redaction.js";
import { originOf } from "../personal-browser/extension-core.mjs";

const failed = () => ({ ok: false, output: "Selected browser read unavailable." });
const exact = (value, keys) => value && typeof value === "object" && !Array.isArray(value) &&
  Object.keys(value).length === keys.length && keys.every((key) => Object.hasOwn(value, key));
const selectionId = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

/** One pre-authenticated, run-owned port; never discovers or accepts a peer. Not used by the selection-only packages. */
export function openReadReviewHost({ port, browser, allowedOrigins, signal }) {
  if (!["chrome", "firefox"].includes(browser) || !Array.isArray(allowedOrigins) || !allowedOrigins.length ||
      allowedOrigins.length > 16 || allowedOrigins.some((o) => typeof o !== "string" || originOf(o) !== o) ||
      !(signal instanceof AbortSignal) || typeof port?.postMessage !== "function" || typeof port.disconnect !== "function") {
    throw new Error("Invalid browser review policy.");
  }
  const origins = new Set(allowedOrigins);
  const deadline = Date.now() + 60_000;
  const lifetime = AbortSignal.any([signal, AbortSignal.timeout(60_000)]);
  let selected, finish, runningSignal, closed = false;
  let publish;
  const tool = new Promise((resolve) => { publish = resolve; });
  const live = () => !closed && !lifetime.aborted && Date.now() < deadline;
  function end(result) {
    if (closed) return;
    closed = true;
    lifetime.removeEventListener("abort", close);
    runningSignal?.removeEventListener("abort", close);
    port.onDisconnect.removeListener(close);
    port.onMessage.removeListener(message);
    try { port.disconnect(); } catch { /* peer already closed */ }
    publish(null); finish?.(result); finish = selected = runningSignal = undefined;
  }
  function close() { end(failed()); }
  function message(m) {
    if (!live()) return close();
    if (!selected && exact(m, ["type", "selectionId", "origin", "tabId"]) && m.type === "selection" &&
        typeof m.selectionId === "string" && selectionId.test(m.selectionId) && origins.has(m.origin) && Number.isSafeInteger(m.tabId) && m.tabId >= 0) {
      const { origin, tabId, selectionId: id } = m;
      selected = id;
      // Runtime approval shows the exact target arguments; the model cannot change them or replace the selection.
      publish(Object.freeze({ name: "personal_browser_read", operation: "EXECUTE", approvalMode: "per_call",
        description: "Request one read of the selected browser tab. The user must return to the same document and press Apply; page text may be private.",
        inputSchema: { type: "object", additionalProperties: false, required: ["browser", "origin", "tabId"], properties: {
          browser: { type: "string", enum: [browser] }, origin: { type: "string", enum: [origin] }, tabId: { type: "integer", enum: [tabId] },
        } },
        async execute(input, context) {
          if (!live() || finish || context?.signal?.aborted || !exact(input, ["browser", "origin", "tabId"]) ||
              input.browser !== browser || input.origin !== origin || input.tabId !== tabId) return failed();
          return new Promise((resolve) => {
            finish = resolve; runningSignal = context?.signal;
            runningSignal?.addEventListener("abort", close, { once: true });
            try { port.postMessage({ type: "approved-read", selectionId: id }); } catch { close(); }
          });
        },
      }));
    } else if (finish && exact(m, ["type", "selectionId", "text"]) && m.type === "read-result" && m.selectionId === selected &&
        typeof m.text === "string" && m.text.length <= 16_384 && !runningSignal?.aborted) {
      end({ ok: true, output: JSON.stringify({ text: redactStoredText(m.text).slice(0, 16_384) }) });
    } else close(); // revoked, replay, premature result or protocol mismatch
  }
  port.onMessage.addListener(message); port.onDisconnect.addListener(close);
  lifetime.addEventListener("abort", close, { once: true });
  if (!live()) close();
  return { tool, close };
}
