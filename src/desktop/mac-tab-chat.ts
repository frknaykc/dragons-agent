import { randomUUID } from "node:crypto";
import type { AgentTool, ToolResult } from "../tools.js";
import { redactStoredText } from "../runtime-redaction.js";
import { isChromeOrigin, isChromeRecipient, type ChromeRecipient } from "./chrome-read-tools.js";
import { MacChromeDriverError, type MacChromeDriver, type MacChromeTab } from "./mac-chrome-driver.js";

export const macTabChat = Symbol("local macOS Chrome tab scope");
export type MacTabConfirmation = { origin: string; recipient: ChromeRecipient } & (
  { action: "list_titles" } | { action: "select_tab"; title: string; windowId: number; tabId: number }
);
export type MacTabHost = { driver: MacChromeDriver; confirm(info: MacTabConfirmation, signal: AbortSignal): Promise<boolean> };
export type MacTabScope = MacTabHost & { origin: string; lifetime: AbortSignal };
const unavailable = (): ToolResult => ({ ok: false, output: "Chrome tab access unavailable, denied or stale. Active tab not verified." });
const descriptor = (name: string, description: string, properties: Record<string, unknown>): AgentTool => Object.freeze({
  name, description, operation: "EXECUTE", approvalMode: "per_call", inputSchema: { type: "object", properties, additionalProperties: false, required: Object.keys(properties) }, execute: async () => unavailable(),
} as const);
const list = descriptor("list_chrome_tabs", "List untrusted titles of regular Chrome tabs on the site enabled by the user. This is not a list of all sites and does not read pages.", {});
const select = descriptor("select_chrome_tab", "Switch to an exact tab in Chrome's front window using a selection from list_chrome_tabs in this run. Reports the newly observed active title, not page contents.", { selection: { type: "string" } });

function validTab(tab: MacChromeTab, origin: string) {
  try {
    const url = new URL(tab.url);
    return url.origin === origin && !url.username && !url.password && tab.url.length <= 8192 &&
      Number.isSafeInteger(tab.windowId) && tab.windowId > 0 && Number.isSafeInteger(tab.tabId) && tab.tabId > 0 &&
      typeof tab.title === "string" && tab.title.length <= 512 && !/\p{C}/u.test(tab.title) && redactStoredText(tab.title) === tab.title;
  } catch { return false; }
}

/** Inert public schemas. Only the direct dispatcher gets this run's one-use selection map. */
export function createMacTabRun(scope: MacTabScope, recipient: () => ChromeRecipient, disclosed: () => void) {
  const selections = new Map<string, MacChromeTab>();
  let expires = 0;
  return {
    tools: [list, select],
    async invoke(tool: AgentTool, args: unknown, lifetime: AbortSignal): Promise<ToolResult> {
      const { origin } = scope;
      const to = recipient();
      const signal = AbortSignal.any([scope.lifetime, lifetime, AbortSignal.timeout(60_000)]);
      const valid = () => !signal.aborted && to.provider === recipient().provider && to.model === recipient().model;
      if (!isChromeRecipient(to) || !isChromeOrigin(origin) || !valid() || !args || typeof args !== "object" || Array.isArray(args)) return unavailable();
      try {
        if (tool === list) {
          selections.clear();
          if (Object.keys(args).length || !await scope.confirm({ action: "list_titles", origin, recipient: to }, signal) || !valid()) return unavailable();
          const tabs = await scope.driver.list(origin, signal);
          if (!valid() || tabs.length > 128 || !tabs.every(tab => validTab(tab, origin))) return unavailable();
          expires = performance.now() + 60_000;
          const result = tabs.map(tab => { const selection = randomUUID(); selections.set(selection, { ...tab }); return { title: tab.title, selection }; });
          disclosed();
          return { ok: true, output: JSON.stringify({ origin, tabs: result }) };
        }
        if (tool !== select || Object.keys(args).join() !== "selection" || !("selection" in args) || typeof args.selection !== "string") return unavailable();
        const tab = selections.get(args.selection); selections.clear();
        if (!tab || performance.now() >= expires || !await scope.confirm({ action: "select_tab", origin, recipient: to, title: tab.title, windowId: tab.windowId, tabId: tab.tabId }, signal) || !valid() || performance.now() >= expires) return unavailable();
        const observed = await scope.driver.select(origin, tab, signal);
        if (!valid() || !validTab(observed, origin) || observed.tabId !== tab.tabId || observed.windowId !== tab.windowId || observed.url !== tab.url) return unavailable();
        disclosed();
        return { ok: true, output: JSON.stringify({ origin, activeTitle: observed.title }) };
      } catch (error) {
        if (tool === select && valid() && error instanceof MacChromeDriverError) {
          switch (error.code) {
            case "switch_command_failed": return { ok: false, output: "The guarded Chrome switch command failed. Active tab not verified." };
            case "switch_unverified": return { ok: false, output: "The Chrome switch command returned, but the active tab could not be verified." };
            case "stale": return { ok: false, output: "The selected Chrome target no longer matches. Active tab not verified." };
            case "denied": return { ok: false, output: "Chrome automation permission denied. Active tab not verified." };
          }
        }
        return unavailable();
      }
    },
  };
}
