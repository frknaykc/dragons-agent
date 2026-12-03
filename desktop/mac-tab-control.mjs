import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { createMacChromeDriver } from '../dist/desktop/mac-chrome-driver.js';

const root = '/Library/Application Support/Dragons Tab Control';
const gui = `${root}/Dragons Agent.app/Contents`;
const helper = `${root}/Dragons Tab Control.app`;
const unavailable = () => new Error('Native Chrome control unavailable.');

// Each native consent creates a fresh listener. Never send even the origin until
// the actual connected peer has passed the macOS audit-token check. No retry.
export function createTabExchange({ path, verify, launch }) {
  let busy = false;
  return async (text, signal) => {
    if (busy || signal.aborted || Buffer.byteLength(text) > 8192) throw unavailable();
    busy = true;
    const life = AbortSignal.any([signal, AbortSignal.timeout(25_000)]);
    try {
      return await new Promise((resolve, reject) => {
        const server = createServer({ pauseOnConnect: true });
        let socket, finished = false, used = 0, expected = 0;
        const header = Buffer.alloc(4); let body;
        function finish(value) {
          if (finished) return;
          finished = true; life.removeEventListener('abort', fail); socket?.destroy(); server.close();
          if (value === undefined) reject(unavailable()); else resolve(value);
        }
        function fail() { finish(); }
        server.once('error', fail);
        server.on('connection', peer => {
          if (socket || finished || life.aborted) { peer.destroy(); return; }
          socket = peer; peer.on('error', fail); peer.once('close', fail);
          peer.once('end', () => {
            if (!body || used !== expected || life.aborted) return fail();
            try { finish(new TextDecoder('utf-8', { fatal: true }).decode(body)); } catch { fail(); }
          });
          void Promise.resolve().then(() => verify(peer, life)).then(ok => {
            if (!ok || life.aborted || finished || peer.destroyed) return fail();
            peer.on('data', chunk => {
              if (life.aborted) return fail();
              let offset = 0;
              if (!body) {
                const n = Math.min(4 - used, chunk.length);
                chunk.copy(header, used, 0, n); used += n; offset = n;
                if (used !== 4) return;
                expected = header.readUInt32LE();
                if (!expected || expected > 128 * 1024) return fail();
                body = Buffer.alloc(expected); used = 0;
              }
              const n = chunk.length - offset;
              if (n > expected - used) return fail();
              chunk.copy(body, used, offset); used += n;
            });
            const request = Buffer.from(text), len = Buffer.alloc(4); len.writeUInt32LE(request.length);
            peer.write(Buffer.concat([len, request])); peer.resume();
          }).catch(fail);
        });
        life.addEventListener('abort', fail, { once: true });
        server.listen({ path, signal: life }, () => {
          if (finished || life.aborted) return fail();
          Promise.resolve().then(() => launch(life)).catch(fail);
        });
      });
    } finally { busy = false; }
  };
}
function run(file, args, stdio, signal) {
  return new Promise((resolve, reject) => {
    const p = spawn(file, args, { stdio, env: {}, cwd: '/', signal, timeout: 5000, killSignal: 'SIGKILL' });
    p.on('error', reject); p.once('exit', code => code === 0 ? resolve(true) : reject(unavailable()));
  });
}
export function nativeTabHost(window, dialog) {
  if (process.execPath !== `${gui}/MacOS/Dragons Agent` || process.env.DRAGONS_TAB_CONTROL_LAUNCH !== '1') return;
  const exchange = createTabExchange({ path: `/private/tmp/dg-tabs-${process.geteuid()}.sock`,
    verify: (peer, signal) => run(`${gui}/Resources/chrome-pair/verify-peer`, ['--tab-agent'], ['ignore', 'ignore', 'ignore', peer], signal),
    launch: signal => run('/usr/bin/open', ['-gj', '-n', helper], 'ignore', signal),
  });
  return { driver: createMacChromeDriver({ exchange }), async confirm(info, signal) {
    if (signal.aborted || window.isDestroyed() || !window.isFocused()) return false;
    const action = info.action === 'list_titles' ? 'Share matching Chrome tab titles?' : 'Switch Chrome tab and share its active title?';
    const target = info.action === 'select_tab' ? `\nTab: ${info.title || '(untitled)'} · ${info.windowId}/${info.tabId}` : '';
    const decision = await dialog.showMessageBox(window, { type: 'question', message: action, title: 'Chrome tab access',
      detail: `Site: ${info.origin}${target}\nRecipient: ${info.recipient.provider} / ${info.recipient.model}\nTab titles can contain private information. No page content is read.`,
      buttons: ['Deny', 'Allow once'], defaultId: 0, cancelId: 0, noLink: true, signal });
    return !signal.aborted && !window.isDestroyed() && decision.response === 1;
  } };
}
