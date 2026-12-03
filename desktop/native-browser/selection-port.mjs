import { originOf } from "../personal-browser/extension-core.mjs";

// macOS arm64 native messaging uses a 4-byte little-endian length followed by UTF-8 JSON.
// The caller owns authentication of the extension/host channel. A selection is transient
// UI metadata, never a capability. There is deliberately no dispatch/execute entry point.
export async function receiveTabSelection(input, { browser, allowedOrigins, signal }, onSelection) {
  if (!["chrome", "firefox"].includes(browser) || !Array.isArray(allowedOrigins) || allowedOrigins.length > 16 ||
      allowedOrigins.some((origin) => typeof origin !== "string" || originOf(origin) !== origin) ||
      !(signal instanceof AbortSignal) || typeof onSelection !== "function") throw new Error("Invalid native browser policy.");
  const allowed = new Set(allowedOrigins);
  const invalid = () => new Error("Invalid native browser port.");
  const header = Buffer.alloc(4);
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let target = header;
  let received = 0;
  let selected = false;
  const abort = () => input.destroy();
  const deadline = AbortSignal.any([signal, AbortSignal.timeout(120_000)]);
  deadline.addEventListener("abort", abort, { once: true });
  try {
    if (deadline.aborted) return;
    for await (const bytes of input) {
      if (!Buffer.isBuffer(bytes)) throw invalid();
      for (let offset = 0; offset < bytes.length;) {
        if (deadline.aborted) return;
        const count = Math.min(bytes.length - offset, target.length - received);
        bytes.copy(target, received, offset, offset + count);
        received += count;
        offset += count;
        if (received !== target.length) continue;
        received = 0;
        if (target === header) {
          const size = header.readUInt32LE();
          if (!size || size > 4096) throw invalid();
          target = Buffer.alloc(size);
          continue;
        }
        const value = JSON.parse(decoder.decode(target));
        target = header;
        if (!value || typeof value !== "object" || Array.isArray(value)) throw invalid();
        const keys = Object.keys(value);
        if (value.type === "revoked" && keys.length === 1) return;
        if (selected || value.type !== "selection" || keys.length !== 4 || value.browser !== browser ||
            !Number.isSafeInteger(value.tabId) || value.tabId < 0 || !allowed.has(value.origin)) throw invalid();
        selected = true;
        onSelection(Object.freeze({ browser, tabId: value.tabId, origin: value.origin }));
      }
    }
    if (received || target !== header) throw invalid();
  } catch {
    // Never expose decoder errors (which can contain input) or the peer's transport error.
    if (!deadline.aborted) throw invalid();
  } finally {
    deadline.removeEventListener("abort", abort);
    input.destroy();
    if (selected) onSelection(null);
  }
}
