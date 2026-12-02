import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { createServer } from 'node:net';
import { spawn } from 'node:child_process';
import { lstat, mkdir, open, realpath } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';

// No listener until a local user chooses Pair Chrome. This channel accepts no page or tool messages.
export async function startChromePairing({ root = '/private/tmp', signal, verify }) {
  if (signal.aborted) throw new Error('Pairing cancelled.');
  const key = randomBytes(16), ticket = key.toString('hex');
  const path = join(root, 'dg-' + createHash('sha256').update(key).digest('hex').slice(0, 16));
  if (Buffer.byteLength(path) > 103) throw new Error('Pairing path too long.');
  let socket, settle, finished = false;
  const done = new Promise(resolve => { settle = resolve; });
  const lifetime = AbortSignal.any([signal, AbortSignal.timeout(60000)]);
  const abort = () => finish(false);
  function finish(ok) {
    if (finished) return;
    finished = true; key.fill(0); lifetime.removeEventListener('abort', abort);
    if (ok) socket.end(Buffer.from([1]), () => socket.destroy()); else socket?.destroy();
    server.close(() => settle(ok));
  }
  const server = createServer({ pauseOnConnect: true }, async peer => {
    if (socket || finished) { peer.destroy(); return; }
    socket = peer;
    peer.setTimeout(5000, abort); peer.once('error', abort); peer.once('close', abort); peer.once('end', abort);
    try {
      if (!await verify(peer, lifetime) || finished || lifetime.aborted) return abort();
      let part = Buffer.alloc(0), expected;
      peer.on('data', chunk => {
        if (finished) return;
        if (chunk.length + part.length > 32) return abort();
        part = Buffer.concat([part, chunk]);
        if (part.length !== 32) return;
        if (expected) return finish(timingSafeEqual(part, expected));
        expected = createHmac('sha256', key).update('C').update(part).digest();
        peer.write(createHmac('sha256', key).update('D').update(part).digest()); part = Buffer.alloc(0);
      });
      peer.resume();
    } catch { abort(); }
  });
  server.maxConnections = 1;
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(path, resolve); });
  server.on('error', abort); lifetime.addEventListener('abort', abort, { once: true });
  if (lifetime.aborted) abort();
  return { ticket, done };
}

// Pass the connected socket itself, not a renderer-supplied PID or path. The verifier checks the kernel audit token.
export function verifyChromePeer(directory, socket, signal) {
  return new Promise(resolve => {
    const child = spawn(join(directory, 'verify-peer'), [], { stdio: ['ignore', 'ignore', 'ignore', socket], env: {}, timeout: 3500, killSignal: 'SIGKILL', signal });
    child.on('error', () => resolve(false)); child.once('exit', code => resolve(code === 0));
  });
}

export async function registerChromePairing(directory) {
  const extension = await realpath(join(directory, 'extension'));
  const id = [...createHash('sha256').update(extension).digest('hex').slice(0, 32)].map(c => 'abcdefghijklmnop'[parseInt(c, 16)]).join('');
  const base = join(homedir(), 'Library/Application Support/Google/Chrome');
  if (await realpath(base) !== base) throw new Error('Invalid Chrome location.');
  const dir = join(base, 'NativeMessagingHosts');
  try { await mkdir(dir, { mode: 0o700 }); } catch (e) { if (e.code !== 'EEXIST') throw e; }
  const st = await lstat(dir);
  if (!st.isDirectory() || st.uid !== process.getuid() || st.mode & 0o022 || await realpath(dir) !== dir) throw new Error('Invalid host directory.');
  const name = 'org.dragonsagent.desktop_pair', file = await open(join(dir, name + '.json'), 'wx', 0o600);
  try { await file.writeFile(JSON.stringify({ name, description: 'Dragons Desktop pairing', type: 'stdio', path: join(directory, 'read-review-helper'), allowed_origins: [`chrome-extension://${id}/`] })); }
  finally { await file.close(); }
  return extension;
}

export function attachChromePairing({ window, Menu, dialog, shell, directory, sessionItems }) {
  let pending, closed = false;
  const eligible = () => !closed && !window.isDestroyed() && window.isFocused();
  async function pair() {
    if (pending || !eligible()) return;
    const ctl = new AbortController(); pending = ctl;
    try {
      const session = await startChromePairing({ signal: ctl.signal, verify: (peer, signal) => verifyChromePeer(directory, peer, signal) });
      if (ctl.signal.aborted) return;
      // Never put the ticket in a renderer, logs, clipboard, argv or application state.
      const prompt = dialog.showMessageBox(window, { message: 'Pair Chrome with Dragons Desktop', detail: `Type this one-time code into the Dragons Desktop Pair extension within 60 seconds:\n\n${session.ticket}`, signal: ctl.signal, buttons: ['Cancel'], cancelId: 0 });
      void prompt.then(() => ctl.abort(), () => ctl.abort());
      const ok = await session.done; ctl.abort();
      await prompt.catch(() => {});
      if (!closed && ok) await dialog.showMessageBox(window, { message: 'Chrome helper paired with this Desktop.', detail: 'Connection verified. No tab or page access was granted.' });
    } finally { ctl.abort(); pending = undefined; }
  }
  async function register() {
    if (pending || !eligible()) return;
    const answer = await dialog.showMessageBox(window, { message: 'Register the helper for this copy of Dragons?', detail: 'Adds one Chrome Native Messaging manifest. Existing registrations are never replaced. Then load the extension folder in chrome://extensions.', buttons: ['Cancel', 'Register'], defaultId: 0, cancelId: 0 });
    if (closed || answer.response !== 1) return;
    const extension = await registerChromePairing(directory); if (!closed) shell.showItemInFolder(extension);
  }
  const action = fn => () => { void fn().catch(() => { if (!closed) void dialog.showMessageBox(window, { message: 'Chrome pairing unavailable.', detail: 'Check that this app is in its final location and the helper registration does not already exist.' }).catch(() => {}); }); };
  const menu = () => { if (eligible()) Menu.buildFromTemplate([...(sessionItems?.() ?? []), { label: 'Register Chrome pairing helper…', click: action(register) }, { label: 'Pair Chrome…', click: action(pair) }]).popup({ window }); };
  window.webContents.on('context-menu', menu);
  return () => {
    closed = true; pending?.abort();
    if (!window.isDestroyed() && !window.webContents.isDestroyed()) window.webContents.off('context-menu', menu);
  };
}
