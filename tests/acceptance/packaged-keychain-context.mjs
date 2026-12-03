// Test-only CDP composition. Preserve OS HOME from process start: Electron/macOS
// may cache the default keychain before an authenticated request is submitted.
// Redirect only Dragons config paths, before any production config lookup runs.
import { join } from 'node:path';

export function packagedKeychainEnvironment({ realHome, appHome, root, path }) {
  return {
    HOME: realHome, USERPROFILE: realHome,
    XDG_CONFIG_HOME: join(appHome, 'config'), APPDATA: join(appHome, 'config'),
    LOCALAPPDATA: join(appHome, 'local'), PATH: path,
    TMPDIR: root, TEMP: root, TMP: root,
  };
}

export async function preparePackagedKeychainContext(socket, { configSource, homeDirectory, pid, timeoutMilliseconds = 5000 }) {
  const lines = configSource.split('\n');
  const matches = lines.flatMap((line, index) => line.includes('const home = options.homeDirectory') ? [index] : []);
  if (matches.length !== 1) throw new Error('Packaged config isolation seam is unavailable.');
  let nextId = 0;
  let breakpoint;
  let initial = false;
  let isolated = false;
  let failed = false;
  let disposed = false;
  const pending = new Map();
  const request = (method, params = {}) => new Promise((resolve, reject) => {
    if (disposed) { reject(new Error('Packaged context is closed.')); return; }
    const id = ++nextId;
    const timer = setTimeout(() => {
      pending.delete(id);
      reject(new Error('Packaged context inspector timed out.'));
    }, timeoutMilliseconds);
    pending.set(id, { resolve, reject, timer });
    try { socket.send(JSON.stringify({ id, method, params })); }
    catch { clearTimeout(timer); pending.delete(id); reject(new Error('Packaged context inspector unavailable.')); }
  });
  const receive = async (event) => {
    let message;
    try { message = JSON.parse(event.data); } catch { failed = true; return; }
    const waiting = pending.get(message.id);
    if (waiting) {
      pending.delete(message.id);
      clearTimeout(waiting.timer);
      if (message.error) waiting.reject(new Error('Packaged context inspector failed.'));
      else waiting.resolve(message.result);
      return;
    }
    if (message.method !== 'Debugger.paused' || disposed || failed) return;
    try {
      const params = message.params;
      const frame = params.callFrames[0];
      if (!initial) {
        const result = await request('Debugger.evaluateOnCallFrame', {
          callFrameId: frame.callFrameId, expression: 'process.pid', returnByValue: true,
        });
        if (result.exceptionDetails || result.result?.value !== pid) throw new Error('Unexpected inspected process.');
        initial = true;
      } else if (params.hitBreakpoints?.includes(breakpoint)) {
        const result = await request('Debugger.evaluateOnCallFrame', {
          callFrameId: frame.callFrameId,
          expression: `options.homeDirectory=${JSON.stringify(homeDirectory)};true`, returnByValue: true,
        });
        if (result.exceptionDetails || result.result?.value !== true) throw new Error('Config isolation failed.');
        isolated = true;
      } else throw new Error('Unexpected packaged pause.');
      await request('Debugger.resume');
    } catch {
      // Fail closed: leave the child paused for caller-owned termination/cleanup.
      // Never return inspector exception text, which may include private data.
      failed = true;
    }
  };
  socket.addEventListener('message', receive);
  const close = () => {
    disposed = true;
    socket.removeEventListener('message', receive);
    for (const waiting of pending.values()) {
      clearTimeout(waiting.timer);
      waiting.reject(new Error('Packaged context is closed.'));
    }
    pending.clear();
  };
  try {
    await request('Debugger.enable');
    breakpoint = (await request('Debugger.setBreakpointByUrl', {
      urlRegex: 'dist/config[.]js$', lineNumber: matches[0],
    })).breakpointId;
    if (typeof breakpoint !== 'string') throw new Error('Config isolation breakpoint unavailable.');
    await request('Runtime.runIfWaitingForDebugger');
  } catch { close(); throw new Error('Packaged context setup failed.'); }
  return {
    assertReady() {
      if (!initial || !isolated || failed || disposed) throw new Error('Packaged config isolation is not ready.');
    },
    close,
  };
}
