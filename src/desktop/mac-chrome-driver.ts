import { spawn } from "node:child_process";
import { redactStoredText } from "../runtime-redaction.js";
import { isChromeOrigin } from "./chrome-read-tools.js";

/** Host-only snapshot. The original URL is an exact navigation guard, not a model/IPC DTO. */
export type MacChromeTab = { windowId: number; tabId: number; title: string; url: string };
export type MacChromeDriver = {
  list(origin: string, signal: AbortSignal): Promise<MacChromeTab[]>;
  select(origin: string, tab: MacChromeTab, signal: AbortSignal): Promise<MacChromeTab>;
};
export type MacChromeErrorCode = "invalid_origin" | "unsupported" | "not_running" | "denied" | "stale" | "aborted" | "timeout" | "unavailable" | "switch_command_failed" | "switch_unverified";
export class MacChromeDriverError extends Error {
  constructor(readonly code: MacChromeErrorCode) {
    super(`Chrome automation: ${code}.`);
    this.name = "MacChromeDriverError";
  }
}

const MAX_RESULTS = 16, MAX_URL = 2048, MAX_TITLE = 160, MAX_OUTPUT = 128 * 1024;
// Reject common credential parameters (including OAuth fragments and signed links),
// even when percent-encoded. Do not normalize the location retained for comparison.
const credential = /(?:^|[?&#;\s])(?:[\w.-]*(?:token|password|secret|credential|signature|api[-_]?key)|auth|authorization|key|code|sig|session(?:id)?|jwt|samlresponse|x-amz-[\w-]+|x-goog-[\w-]+)\s*=/i;
const privateTitle = /(?:\b[a-z][a-z0-9+.-]*:\/\/|\b[^\s@]+@[^\s@]+\.[^\s@]+|[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069])/i;

// Chrome's scripting.sdef codes keep compilation independent of a launchable app.
// Both keys, the exact URL and the one-based slot travel as data, never source.
const guardedSwitch = `on performSwitch(windowKey, tabKey, expectedURL, slot)
  try
  considering case, diacriticals, hyphens, punctuation and white space but ignoring numeric strings
    set «class acTI» of (every «class cwin» whose «class ID  » of it is windowKey and «class mode» of it is "normal" and «class pidx» of it is 1 and «class ID  » of «class CrTb» slot of it is tabKey and «class URL » of «class CrTb» slot of it is expectedURL) to slot
  end considering
  return "sent"
  on error number n
    if n is -1743 then return "denied"
    if n is -600 then return "not_running"
    return "failed"
  end try
end performSwitch`;

// No caller data enters the source or process argv. This script runs in osascript,
// never in a browser page. Resolve a single already-running instance by bundle ID and
// fixed installation path, then target its PID (not a launchable app name).
export const macChromeAutomationSource = String.raw`
ObjC.import('AppKit');
function switchTab(pid, windowKey, tabKey, url, slot) {
  ObjC.import('OSAKit');
  const ae = $.NSAppleEventDescriptor;
  const instance = $.OSALanguageInstance.languageInstanceWithLanguage($.OSALanguage.languageForName('AppleScript'));
  const script = $.OSAScript.alloc.initWithSourceFromURLLanguageInstanceUsingStorageOptions(${JSON.stringify(guardedSwitch)}, $(), instance, 0);
  if (!script.compileAndReturnError(Ref())) throw Error();
  // OSA's default target requires a process serial number, not a PID descriptor.
  const target = ae.descriptorWithProcessIdentifier(pid).coerceToDescriptorType(0x70736e20);
  if (target.isNil()) throw Error();
  instance.defaultTarget = target;
  // A JS array re-bridges descriptor objects as lists. Preserve their native types.
  const args = $.NSMutableArray.alloc.init;
  args.addObject(ae.descriptorWithString(String(windowKey)));
  args.addObject(ae.descriptorWithString(String(tabKey)));
  args.addObject(ae.descriptorWithString(url));
  args.addObject(ae.descriptorWithInt32(slot));
  // Handle target errors in AppleScript. Reading an autoreleased error out-parameter
  // back through a JXA Ref can crash osascript instead of reporting the failed write.
  const reply = script.executeHandlerWithNameArgumentsError('performSwitch', args, Ref());
  if (reply.isNil()) throw Error();
  const status = ObjC.unwrap(reply.stringValue);
  if (status === 'denied' || status === 'not_running') {
    const e = Error(); e.errorNumber = status === 'denied' ? -1743 : -600; throw e;
  }
  if (status !== 'sent') throw Error();
}
function run(requestText) {
  function fail(code) { return JSON.stringify({ error: code }); }
  function count(value, cap) {
    if (!Number.isSafeInteger(value) || value < 0) throw Error();
    return Math.min(value, cap);
  }
  function id(value) {
    // Chrome's dictionary declares IDs as text. Preserve the native key for byId().
    if (typeof value !== 'number' && (typeof value !== 'string' || !/^[1-9][0-9]{0,15}$/.test(value))) throw Error();
    const n = Number(value); if (!Number.isSafeInteger(n) || n < 1) throw Error(); return n;
  }
  let switchFailure;
  try {
    const req = JSON.parse(requestText);
    const matches = $.NSRunningApplication.runningApplicationsWithBundleIdentifier('com.google.Chrome');
    // JXA can bridge an NSUInteger (NSArray.count) as a decimal string.
    const instances = matches.count;
    if (instances === 0 || instances === '0') return fail('not_running');
    if (instances !== 1 && instances !== '1') return fail('unavailable');
    const process = matches.objectAtIndex(0);
    if (ObjC.unwrap(process.bundleURL.path) !== '/Applications/Google Chrome.app') return fail('unavailable');
    const chrome = Application(id(process.processIdentifier));
    if (!chrome.running()) return fail('not_running');
    const windows = chrome.windows;
    function approved(url) {
      if (typeof url !== 'string' || url.length > ${MAX_URL} || !url.startsWith(req.origin + '/') || /[\s\\\u0000-\u001f\u007f]/.test(url)) return false;
      try { return !${credential}.test(decodeURIComponent(url)); } catch (_) { return false; }
    }
    // whose() builds a specifier; do not call it to resolve an array and then issue an
    // unguarded get/set. Chrome evaluates these predicates as part of the Apple Event.
    const exact = { considering: ['case', 'diacriticals', 'white space', 'hyphens', 'punctuation'], ignoring: 'numeric strings' };
    function snapshot(win, windowId, item, tabId, url) {
      const key = item.id();
      if (id(key) !== tabId || item.url() !== url || !approved(url)) return null;
      const titles = win.tabs.whose({ _and: [{ id: key }, { url }] }, exact).title();
      if (!Array.isArray(titles) || titles.length !== 1) return null;
      const title = titles[0];
      if (typeof title !== 'string' || item.url() !== url || id(item.id()) !== tabId || id(win.id()) !== windowId || win.mode() !== 'normal') return null;
      return { windowId, tabId, url, title: title.length <= ${MAX_TITLE} && !${privateTitle}.test(title) ? title : '' };
    }
    if (req.op === 'list') {
      const tabs = []; let scanned = 0;
      const n = count(windows.length, 12);
      for (let i = 0; i < n && scanned < 96 && tabs.length < ${MAX_RESULTS}; i++) {
        const key = windows[i].id(), windowId = id(key), win = windows.byId(key);
        if (win.mode() !== 'normal') continue;
        const limit = count(win.tabs.length, 48);
        for (let j = 0; j < limit && scanned < 96 && tabs.length < ${MAX_RESULTS}; j++, scanned++) {
          const tabKey = win.tabs[j].id(), tabId = id(tabKey), item = win.tabs.byId(tabKey), url = item.url();
          if (!approved(url)) continue; // Never request titles of unrelated tabs.
          const row = snapshot(win, windowId, item, tabId, url);
          if (row) tabs.push(row);
        }
      }
      return JSON.stringify({ tabs });
    }
    if (req.op !== 'select' || !approved(req.url)) return fail('unavailable');
    if (count(windows.length, 1) === 0) return fail('stale');
    const key = windows[0].id();
    if (id(key) !== req.windowId) return fail('stale');
    const win = windows.byId(key); // Never address the write to a moving window index.
    function front() { return id(windows[0].id()) === req.windowId && win.mode() === 'normal'; }
    function expected(item) { return id(item.id()) === req.tabId && item.url() === req.url; }
    if (!front()) return fail('stale');
    const limit = count(win.tabs.length, 48);
    for (let j = 0; j < limit; j++) {
      const tabKey = win.tabs[j].id();
      if (id(tabKey) !== req.tabId) continue;
      if (!front() || !expected(win.tabs[j])) return fail('stale');
      // Do not write by window or tab position alone: either could change after the
      // preflight. If Chrome cannot resolve this guarded setter, there is no fallback.
      switchFailure = 'switch_command_failed';
      switchTab(id(process.processIdentifier), key, tabKey, req.url, j + 1);
      switchFailure = 'switch_unverified';
      if (!front()) return fail(switchFailure);
      const active = win.activeTab();
      if (!expected(active)) return fail(switchFailure);
      const row = snapshot(win, req.windowId, active, req.tabId, req.url);
      if (!row || win.activeTabIndex() !== j + 1 || !expected(win.activeTab()) || !front()) return fail(switchFailure);
      return JSON.stringify({ tabs: [row] });
    }
    return fail('stale');
  } catch (e) {
    const n = e && e.errorNumber;
    if (n === -1743) return fail('denied');
    if (n === -600) return fail('not_running');
    if (switchFailure) return fail(switchFailure);
    if (n === -1728) return fail('stale');
    return fail('unavailable'); // No raw native messages, paths or document data.
  }
}`;

// Only the standalone native app receives Apple Events in a packaged installation.
// The command-line adapter supplies the same fixed routine with stdin in development.
const SCRIPT = macChromeAutomationSource.replace("function run(requestText)", "function dispatch(requestText)") + `
function run() {
  const bytes = $.NSFileHandle.fileHandleWithStandardInput.readDataToEndOfFile;
  return dispatch(ObjC.unwrap($.NSString.alloc.initWithDataEncoding(bytes, $.NSUTF8StringEncoding)));
}`;
type Options = { platform?: NodeJS.Platform; spawn?: typeof spawn; exchange?: (request: string, signal: AbortSignal) => Promise<string> };
function invoke(launch: typeof spawn, request: string, signal: AbortSignal): Promise<string> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) return reject(new MacChromeDriverError("aborted"));
    const child = launch("/usr/bin/osascript", ["-l", "JavaScript", "-e", SCRIPT], {
      cwd: "/", env: { PATH: "/usr/bin:/bin" }, shell: false, stdio: ["pipe", "pipe", "ignore"],
    });
    let done = false, bytes = 0;
    const chunks: Buffer[] = [];
    const abort = () => finish("aborted");
    const timer = setTimeout(() => finish("timeout"), 8000);
    function finish(code?: MacChromeErrorCode) {
      if (done) return;
      done = true; clearTimeout(timer); signal.removeEventListener("abort", abort);
      if (code) {
        child.kill("SIGKILL"); child.stdin.destroy(); child.stdout.destroy();
        reject(new MacChromeDriverError(code));
      } else resolve(Buffer.concat(chunks).toString("utf8"));
    }
    child.on("error", () => finish("unavailable"));
    child.stdin.on("error", () => finish("unavailable"));
    child.stdout.on("error", () => finish("unavailable"));
    child.stdout.on("data", (chunk: Buffer) => {
      if (done) return;
      bytes += chunk.length;
      if (bytes > MAX_OUTPUT) finish("unavailable"); else chunks.push(chunk);
    });
    child.once("close", (status, killed) => finish(status === 0 && !killed ? undefined : "unavailable"));
    signal.addEventListener("abort", abort, { once: true });
    if (signal.aborted) abort(); else child.stdin.end(request);
  });
}

function validUrl(origin: string, url: unknown): url is string {
  if (typeof url !== "string" || url.length > MAX_URL || !url.startsWith(origin + "/") || /[\s\\\p{C}]/u.test(url)) return false;
  try {
    const parsed = new URL(url), decoded = decodeURIComponent(url);
    return parsed.origin === origin && !parsed.username && !parsed.password && !credential.test(decoded) && redactStoredText(decoded) === decoded;
  } catch { return false; }
}
function parseTab(origin: string, item: unknown): MacChromeTab | undefined {
  if (!item || typeof item !== "object" || Object.keys(item).sort().join() !== "tabId,title,url,windowId") return;
  const { windowId, tabId, title, url } = item as MacChromeTab;
  if (![windowId, tabId].every(n => Number.isSafeInteger(n) && n > 0) || typeof title !== "string" || !validUrl(origin, url)) return;
  return { windowId, tabId, title: title.length <= MAX_TITLE && !privateTitle.test(title) && redactStoredText(title) === title ? title : "", url };
}
export function createMacChromeDriver(options: Options = {}): MacChromeDriver {
  async function perform(origin: string, signal: AbortSignal, op: "list" | "select", tab?: MacChromeTab): Promise<MacChromeTab[]> {
    if (!isChromeOrigin(origin)) throw new MacChromeDriverError("invalid_origin");
    if ((options.platform ?? process.platform) !== "darwin") throw new MacChromeDriverError("unsupported");
    if (signal.aborted) throw new MacChromeDriverError("aborted");
    try {
      const target = op === "select" ? parseTab(origin, tab) : undefined;
      if (op === "select" && !target) throw new MacChromeDriverError("stale");
      const request = { op, origin, ...(target && { windowId: target.windowId, tabId: target.tabId, url: target.url }) };
      const raw = options.exchange ? await options.exchange(JSON.stringify(request), signal) : await invoke(options.spawn ?? spawn, JSON.stringify(request), signal);
      if (signal.aborted) throw new MacChromeDriverError("aborted");
      const reply = JSON.parse(raw);
      if (reply && Object.keys(reply).join() === "error" && (["denied", "not_running", "stale", "unavailable"].includes(reply.error) ||
          (op === "select" && ["switch_command_failed", "switch_unverified"].includes(reply.error)))) throw new MacChromeDriverError(reply.error);
      if (!reply || Object.keys(reply).join() !== "tabs" || !Array.isArray(reply.tabs) || reply.tabs.length > MAX_RESULTS) throw new MacChromeDriverError("unavailable");
      const tabs: MacChromeTab[] = [];
      for (const item of reply.tabs) {
        const observed = parseTab(origin, item);
        if (!observed || tabs.some(t => t.windowId === observed.windowId && t.tabId === observed.tabId)) throw new MacChromeDriverError("unavailable");
        tabs.push(observed);
      }
      if (target && (tabs.length !== 1 || tabs[0].windowId !== target.windowId || tabs[0].tabId !== target.tabId || tabs[0].url !== target.url)) throw new MacChromeDriverError("stale");
      return tabs;
    } catch (e) {
      if (e instanceof MacChromeDriverError) throw e;
      throw new MacChromeDriverError("unavailable");
    }
  }
  return {
    list: (origin, signal) => perform(origin, signal, "list"),
    select: async (origin, tab, signal) => (await perform(origin, signal, "select", tab))[0],
  };
}
