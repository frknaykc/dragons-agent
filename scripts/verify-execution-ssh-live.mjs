// macOS arm64 acceptance. Run as an ordinary user with TMPDIR set to private scratch.
// No Remote Login, system keys, agent, user ssh_config, network downloads or sudo.
import { spawn, execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, readdir, realpath, rm, stat, writeFile } from 'node:fs/promises';
import { writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { userInfo } from 'node:os';
import { isAbsolute, join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { createSshExecutionBackend } from '../dist/ssh-execution-backend.js';

const host = '127.0.0.1';
const options = (...values) => values.flatMap((v) => ['-o', v]);
const check = (v) => { if (!v) throw new Error('acceptance check failed'); };
const line = (text) => console.log(text);
let stage = 'önkoşullar';

async function main() {
  const { username, shell, uid } = userInfo();
  check(process.platform === 'darwin' && process.arch === 'arm64' && uid > 0);
  // zsh reads ZDOTDIR; do not start an arbitrary account shell or personal startup files.
  check(shell === '/bin/zsh' && /^[a-zA-Z_][a-zA-Z0-9_.-]*$/.test(username));
  check(isAbsolute(process.env.TMPDIR ?? ''));
  const scratch = await realpath(process.env.TMPDIR);
  const info = await stat(scratch);
  check(info.isDirectory() && info.uid === uid && (info.mode & 0o077) === 0);
  // sshd_config and the fixed shell gate interpolate only simple path characters.
  check(/^\/[A-Za-z0-9_./-]+$/.test(scratch));
  const root = await mkdtemp(join(scratch, 'dragons-ssh-live-'));
  const env = { HOME: root, TMPDIR: root, PATH: '/usr/bin:/bin', LANG: 'C', ZDOTDIR: root };
  const work = join(root, 'workspace'), other = join(root, 'other');
  const children = new Map();
  let server, stopped = false, sessions = 0;
  function track(child) {
    const closed = new Promise((resolve) => {
      child.once('error', () => {}); // close follows spawn failure
      child.once('close', (code) => { children.delete(child); resolve(code); });
    });
    children.set(child, closed);
    return closed;
  }
  function stop() {
    stopped = true;
    if (server?.listening) server.close();
    for (const child of children.keys()) child.kill('SIGKILL');
  }
  process.once('SIGTERM', stop);
  process.once('SIGINT', stop);
  try {
    stage = 'geçici anahtarlar ve komut kısıtı';
    await mkdir(work, { mode: 0o700 });
    await mkdir(other, { mode: 0o700 });
    for (const key of ['host', 'client']) {
      execFileSync('/usr/bin/ssh-keygen', ['-q', '-t', 'ed25519', '-N', '', '-C', 'fixture', '-f', join(root, key)],
        { env, stdio: 'ignore', timeout: 5000 });
    }
    const pub = async (key) => (await readFile(join(root, `${key}.pub`), 'utf8')).trim();
    const force = `/bin/sh ${root}/gate`;
    await writeFile(join(root, 'authorized'), `restrict,command="${force}" ${await pub('client')}\n`, { mode: 0o600 });
    // Only this harness can issue tickets, for its fixed requests to the trusted backend.
    // Never eval SSH_ORIGINAL_COMMAND. Consume the exact, pre-authorized local file once.
    await writeFile(join(root, 'gate'), `umask 077\ncd '${root}' || exit 126
for ticket in permit-*; do
  [ -f "$ticket" ] || continue
  printf '%s' "\${SSH_ORIGINAL_COMMAND-}" | /usr/bin/cmp -s - "$ticket" || continue
  /bin/mv "$ticket" "used-$ticket" || exit 126
  exec /usr/bin/env -i HOME='${root}' PATH=/usr/bin:/bin LANG=C TMPDIR='${root}' /bin/sh "used-$ticket"
done
exit 126\n`, { mode: 0o600 });
    const serverArgs = ['-i', '-e', '-f', '/dev/null', '-h', join(root, 'host'), ...options(
      `AuthorizedKeysFile=${root}/authorized`, `ForceCommand=${force}`, `AllowUsers=${username}`,
      'StrictModes=yes', 'AuthenticationMethods=publickey', 'PubkeyAuthentication=yes', 'PasswordAuthentication=no',
      'KbdInteractiveAuthentication=no', 'UsePAM=no', 'PermitRootLogin=no', 'DisableForwarding=yes', 'PermitTunnel=no',
      'PermitUserEnvironment=no', 'PermitUserRC=no', 'PermitTTY=no', 'MaxSessions=1', 'LoginGraceTime=5',
      `SetEnv=ZDOTDIR=${root}`, 'LogLevel=ERROR')];
    stage = 'yalnız loopback sshd inetd';
    // A real accepted TCP socket (not a pipe) supplies peer metadata for macOS OpenSSH auditing.
    server = createServer({ pauseOnConnect: true }, (socket) => {
      try {
        if (stopped || socket.remoteAddress !== host || ++sessions > 12) return;
        track(spawn('/usr/sbin/sshd', serverArgs, { cwd: root, env, stdio: [socket, socket, 'ignore'] }));
      } finally { socket.destroy(); }
    });
    await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, host, resolve); });
    const { address, port } = server.address();
    check(address === host);
    for (const [file, key] of [['known', 'host'], ['wrong', 'client']]) {
      await writeFile(join(root, file), `[${host}]:${port} ${await pub(key)}\n`, { mode: 0o600 });
    }
    const dial = (args, known, stdio) => {
      check(!stopped && args.at(-2) === host);
      return spawn('/usr/bin/ssh', ['-i', join(root, 'client'), ...options('IdentitiesOnly=yes', 'IdentityAgent=none',
        'UseKeychain=no', `UserKnownHostsFile=${root}/${known}`, 'GlobalKnownHostsFile=/dev/null', 'UpdateHostKeys=no'),
      ...args], { cwd: root, env, stdio, timeout: 15000, killSignal: 'SIGKILL' });
    };
    const probe = ['-F', 'none', '-T', ...options('BatchMode=yes', 'StrictHostKeyChecking=yes',
      'ClearAllForwardings=yes', 'PreferredAuthentications=publickey', 'ConnectTimeout=5'),
    '-p', String(port), '-l', username, host, 'printf not-permitted'];
    stage = 'yanlış host anahtarı ve izinsiz komut reddi';
    // Identical args/key except for the host pin; 126 is the authenticated gate refusal.
    const wrongPin = dial(probe, 'wrong', ['ignore', 'ignore', 'pipe']);
    let diagnostic = '';
    wrongPin.stderr.on('data', (chunk) => { diagnostic = (diagnostic + chunk).slice(-4096); });
    check(await track(wrongPin) === 255 && diagnostic.includes('Host key verification failed'));
    check(await track(dial(probe, 'known', 'ignore')) === 126);
    line('PASS: yanlış host anahtarı reddedildi; doğru anahtarla liste dışı komut reddedildi.');

    let ticket = 0;
    async function fixture(remoteWorkspace, command, extra = {}) {
      const calls = [];
      const backend = await createSshExecutionBackend({ host, port, user: username, localWorkspace: work, remoteWorkspace,
        spawnSsh(args, opts) {
          check(!stopped && args.at(-2) === host && args.includes('StrictHostKeyChecking=yes') && calls.length < 2);
          // The only issuers are the four hard-coded backend.execute requests below (no CLI inputs).
          const path = join(root, `permit-${++ticket}`);
          writeFileSync(path, args.at(-1), { flag: 'wx', mode: 0o600 });
          const child = dial(args, 'known', opts.stdio);
          calls.push(track(child));
          return child;
        } });
      const result = await backend.execute({ workingDirectory: work, command, timeoutMilliseconds: 8000,
        maxOutputBytes: 512, ...extra });
      const codes = await Promise.all(calls);
      check(!(await readdir(work)).some((name) => name.startsWith('.dragons-ssh-')));
      return { result, codes };
    }
    stage = 'paylaşılan workspace';
    const success = await fixture(work, 'printf ssh-ok');
    check(success.result.ok && success.result.output === 'ssh-ok' && String(success.codes) === '0');
    line('PASS: gerçek OpenSSH üzerinden ortak dizin belirteci ve komut çıktısı doğrulandı.');
    stage = 'farklı workspace';
    const denied = await fixture(other, 'printf ran > unexpected');
    check(!denied.result.ok && denied.result.output.includes('workspace verification failed') && String(denied.codes) === '125');
    check(!(await readdir(other)).length && !(await readdir(work)).length);
    line('PASS: farklı dizin (çıkış 125); komut çalışmadı, belirteç kalmadı.');

    for (const mode of ['abort', 'deadline']) {
      stage = `${mode} sonlandırma`;
      const ac = new AbortController();
      let timeouts = 0;
      // exec keeps the witnessed PID for the real sleep child. Bounded even if cleanup fails.
      const start = performance.now();
      const running = fixture(work, `printf '%s\\n' "$$" > tmp-pid && mv tmp-pid ${mode}-pid && exec /bin/sleep 12`,
        { signal: ac.signal, timeoutMilliseconds: mode === 'abort' ? 8000 : 3500, onTimeout: () => { timeouts++; } });
      let pid;
      try {
        const end = Date.now() + 3000;
        while (!pid && !stopped && Date.now() < end) {
          try {
            const text = await readFile(join(work, `${mode}-pid`), 'utf8');
            check(/^[1-9]\d{0,8}\n$/.test(text));
            pid = Number(text.trim());
            check(pid > 1);
            process.kill(pid, 0);
          } catch (e) { if (e.code !== 'ENOENT') throw e; await delay(25); }
        }
        check(pid && !stopped);
      } finally { if (mode === 'abort' || !pid) ac.abort(); await running; }
      const { result, codes } = await running;
      check(!result.ok && result.output === (mode === 'abort' ? 'Command cancelled.' : 'Command timed out after 3500ms.'));
      check(codes.length === 2 && codes[1] === 0 && timeouts === Number(mode === 'deadline'));
      let dead = false;
      try { process.kill(pid, 0); } catch (e) { if (e.code === 'ESRCH') dead = true; }
      check(dead && performance.now() - start < 11000); // cannot pass through natural sleep expiry
      line(`PASS: ${mode}; ikinci SSH oturumu durdurmayı onayladı, gözlenen çocuk PID artık yok.`);
    }
    check(!stopped && sessions === 8 && ticket === 6);
  } finally {
    stop();
    await Promise.all(children.values());
    await rm(root, { recursive: true, force: true });
    process.removeListener('SIGTERM', stop);
    process.removeListener('SIGINT', stop);
  }
  line('PASS: geçici anahtarlar/workspace silindi; yalnız macOS arm64, aynı makine ve tek doğrudan çocuk.');
}

main().catch(() => { console.error(`FAIL: ${stage}; SSH çıktısı ve anahtarlar gösterilmedi.`); process.exitCode = 1; });
