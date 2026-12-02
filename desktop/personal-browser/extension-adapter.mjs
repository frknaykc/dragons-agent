import { createTabController } from "./extension-core.mjs";
import { performPageOperation } from "./page-operations.mjs";
import { watchTabScope } from "./tab-events.mjs";

// This transport-neutral adapter is NOT registered as a product tool. The host-side native
// messaging bridge must authenticate/authorize each request before calling dispatch().
export function createExtensionAdapter({ browser, allowedOrigins, onSelection }) {
  if (!browser?.action?.onClicked?.addListener || !browser?.scripting?.executeScript ||
      !browser?.tabs?.get || !browser?.tabs?.query || !browser?.windows?.get || typeof onSelection !== "function" ||
      !browser.tabs.onActivated?.addListener || !browser.tabs.onUpdated?.addListener ||
      !browser.tabs.onRemoved?.addListener || !browser.windows.onFocusChanged?.addListener) {
    throw new Error("Required WebExtension APIs unavailable.");
  }
  let selected = null;
  const controller = createTabController({
    tabs: browser.tabs, windows: browser.windows, allowedOrigins,
    onSelection(value) { selected = value; onSelection(value); },
  });
  let disposed = false;
  let pending;
  const unwatch = watchTabScope(browser, () => pending ?? selected, controller.revoke);
  const listener = async (tab) => {
    if (disposed) return;
    const scope = pending = { tabId: tab?.id, windowId: tab?.windowId };
    try {
      await controller.attachFromUserGesture(tab);
      if (disposed) controller.revoke();
    } catch { /* The controller already cleared selection before checking the gesture. */ }
    finally { if (pending === scope) pending = undefined; }
  };
  browser.action.onClicked.addListener(listener);

  async function dispatch(command, signal) {
    if (disposed || signal?.aborted) throw new Error("Personal browser request cancelled.");
    if (command?.operation !== "read" || Object.keys(command).some((key) => key !== "operation")) {
      // Click and fill events can also navigate via page JavaScript or form submission.
      throw new Error("Personal browser operation unavailable.");
    }
    const abort = () => controller.revoke();
    signal?.addEventListener("abort", abort, { once: true });
    try {
      return await controller.run({ operation: "read" }, async (selection) => {
        if (signal?.aborted) throw new Error("Personal browser request cancelled.");
        const frames = await browser.scripting.executeScript({
          target: { tabId: selection.tabId, frameIds: [0] },
          func: performPageOperation,
          args: [{ operation: "read" }, selection.origin],
        });
        if (signal?.aborted || disposed) throw new Error("Personal browser request cancelled.");
        if (!Array.isArray(frames) || frames.length !== 1 || frames[0]?.frameId !== 0 ||
            frames[0].result?.ok !== true || frames[0].result?.url !== selection.origin ||
            typeof frames[0].result.text !== "string" || frames[0].result.text.length > 16384) {
          throw new Error("Browser page operation denied.");
        }
        // Never forward unrecognized fields from the browser result to the host/model.
        return { ok: true, url: selection.origin, text: frames[0].result.text };
      });
    } finally { signal?.removeEventListener("abort", abort); }
  }

  function dispose() {
    disposed = true;
    controller.revoke();
    browser.action.onClicked.removeListener?.(listener);
    unwatch();
  }
  return { dispatch, dispose };
}
