import { spawn, type ChildProcess, type SpawnOptions } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { basename, isAbsolute, join, posix, resolve } from "node:path";
import type { ExecutionBackend, ExecutionRequest, ExecutionResult } from "./execution-backend.js";

/** Host-owned configuration. Neither the model nor a tool call may choose these values. */
export type SshExecutionOptions = {
  host: string;
  user?: string;
  port?: number;
  localWorkspace: string;
  /** The same writable directory as localWorkspace, mounted on the remote host. */
  remoteWorkspace: string;
  /** Injection point for deterministic SSH transport tests; production uses OpenSSH. */
  spawnSsh?: (args: string[], options: SpawnOptions) => ChildProcess;
};

const CONTROL_TIMEOUT = 3_500;
const MAX_REQUEST_TIMEOUT = 3_600_000;
const MAX_REQUEST_OUTPUT = 1_048_576;
const hostPattern = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
const userPattern = /^[A-Za-z_][A-Za-z0-9_.-]*$/;

function quote(value: string): string {
  return `'${value.replaceAll("'", `'"'"'`)}'`;
}

function safePath(path: string): boolean {
  return isAbsolute(path) && !/[\0\r\n]/.test(path) && !path.startsWith("-");
}

function safeRemotePath(path: string): boolean {
  return posix.isAbsolute(path) && posix.normalize(path) === path && !/[\0\r\n]/.test(path);
}

function sshArgs(options: SshExecutionOptions, script: string): string[] {
  return [
    "-F", "none", // Ignore user/system ssh_config (ProxyCommand, forwarding, identity overrides).
    "-o", "BatchMode=yes", "-o", "StrictHostKeyChecking=yes",
    "-o", "PreferredAuthentications=publickey", "-o", "PasswordAuthentication=no",
    "-o", "KbdInteractiveAuthentication=no", "-o", "NumberOfPasswordPrompts=0",
    "-o", "ClearAllForwardings=yes", "-o", "ForwardAgent=no",
    "-o", "ForwardX11=no", "-o", "ControlMaster=no", "-S", "none",
    "-o", "PermitLocalCommand=no", "-o", "ProxyCommand=none", "-o", "ProxyJump=none",
    "-o", "ConnectTimeout=5", "-T",
    ...(options.port === undefined ? [] : ["-p", String(options.port)]),
    ...(options.user === undefined ? [] : ["-l", options.user]),
    options.host,
    `sh -c ${quote(script)}`,
  ];
}

function sshEnvironment(): NodeJS.ProcessEnv {
  // No provider keys, profile variables, SSH_ASKPASS, or workspace-selected environment.
  const names = ["HOME", "PATH", "USER", "LOGNAME", "USERPROFILE", "APPDATA",
    "SSH_AUTH_SOCK", "SYSTEMROOT", "SystemRoot"];
  const environment: NodeJS.ProcessEnv = {};
  for (const name of names) if (process.env[name] !== undefined) environment[name] = process.env[name];
  return environment;
}

function boundedOutput(chunks: Buffer[], limit: number, truncated: boolean): string {
  const text = Buffer.concat(chunks).toString("utf8");
  const marker = `[output truncated at ${limit} bytes]`;
  const bytes = Buffer.from(text);
  if (!truncated && bytes.length <= limit) return text;
  const space = Math.max(0, limit - Buffer.byteLength(marker) - 1);
  return `${bytes.subarray(0, space).toString("utf8")}\n${marker}`.slice(0, limit);
}

function runSsh(
  options: SshExecutionOptions,
  script: string,
  limit: number,
  timeout: number,
  signal?: AbortSignal,
  onTimeout?: () => void,
  onInterrupt?: () => Promise<boolean>,
  controlLine?: string,
): Promise<ExecutionResult> {
  if (signal?.aborted) return Promise.resolve({ ok: false, output: "Command cancelled." });
  return new Promise((resolveResult) => {
    let child: ChildProcess;
    try {
      child = (options.spawnSsh ?? ((args, spawnOptions) => spawn("ssh", args, spawnOptions)))(
        sshArgs(options, script), { env: sshEnvironment(), stdio: ["ignore", "pipe", "pipe"], windowsHide: true },
      );
    } catch {
      resolveResult({ ok: false, output: "SSH process could not start." });
      return;
    }
    const chunks: Buffer[] = [];
    let used = 0;
    let truncated = false;
    let firstLine = controlLine !== undefined ? Buffer.alloc(0) : undefined;
    let verified = controlLine === undefined;
    let settled = false;
    let interrupting = false;

    let force: NodeJS.Timeout | undefined;
    const append = (chunk: Buffer): void => {
      const remaining = limit - used;
      if (remaining <= 0) { truncated = true; return; }
      chunks.push(chunk.subarray(0, remaining));
      used += Math.min(remaining, chunk.length);
      if (chunk.length > remaining) truncated = true;
    };
    const stdout = (value: Buffer | string): void => {
      let bytes = Buffer.isBuffer(value) ? value : Buffer.from(value);
      if (firstLine !== undefined) {
        const newline = bytes.indexOf(10);
        if (newline < 0) {
          firstLine = Buffer.concat([firstLine, bytes]);
          if (firstLine.length > 256) { firstLine = undefined; verified = false; }
          return;
        }
        const line = Buffer.concat([firstLine, bytes.subarray(0, newline)]).toString("utf8");
        verified = line === controlLine;
        firstLine = undefined;
        bytes = bytes.subarray(newline + 1);
      }
      if (verified) append(bytes);
    };
    const finish = (result: ExecutionResult): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (force) clearTimeout(force);
      signal?.removeEventListener("abort", abort);
      resolveResult(result);
    };
    const interrupt = (reason: "cancelled" | "timed_out"): void => {
      if (settled || interrupting) return;
      interrupting = true;

      // Kill the remote wrapper via a fresh connection BEFORE severing the original
      // transport. Closing ssh alone does not prove the remote child has stopped.
      void (async () => {
        let stopped = false;
        try { stopped = await onInterrupt?.() ?? false; } catch { /* uncertain remote state */ }
        try { child.kill("SIGTERM"); } catch { /* already closed */ }
        force = setTimeout(() => {
          try { child.kill("SIGKILL"); } catch { /* already closed */ }
          finish({ ok: false, output: "Remote termination could not be confirmed." });
        }, 500);

        const message = stopped
          ? reason === "cancelled" ? "Command cancelled." : `Command timed out after ${timeout}ms.`
          : "Remote termination could not be confirmed.";
        // An acknowledged remote kill is the completion boundary; no need to wait
        // indefinitely for an SSH client that ignores termination.
        if (reason === "timed_out") {
          try { onTimeout?.(); } catch { /* lifecycle observer cannot skip cleanup */ }
        }
        if (stopped) {
          finish({ ok: false, output: message });
        }
      })();
    };
    const abort = (): void => interrupt("cancelled");
    const timer = setTimeout(() => interrupt("timed_out"), timeout);
    signal?.addEventListener("abort", abort, { once: true });
    if (signal?.aborted) abort();
    child.stdout?.on("data", stdout);
    child.stderr?.on("data", (value: Buffer | string) => {
      if (verified) append(Buffer.isBuffer(value) ? value : Buffer.from(value));
    });
    child.once("error", () => {
      if (!interrupting) finish({ ok: false, output: "SSH process failed." });
    });
    child.once("close", (code) => {
      if (interrupting) return;
      if (code === 255 && onInterrupt) {
        interrupting = true;
        void onInterrupt().then((stopped) => finish({ ok: false, output: stopped
          ? "SSH disconnected; remote command stopped."
          : "Remote termination could not be confirmed." }),
        () => finish({ ok: false, output: "Remote termination could not be confirmed." }));
        return;
      }
      if (!verified) { finish({ ok: false, output: "Remote workspace verification failed or SSH disconnected." }); return; }
      const output = boundedOutput(chunks, limit, truncated);
      finish({ ok: code === 0, output: output || `Command exited with code ${code ?? "unknown"}.` });
    });
  });
}

/** Constructed by a trusted host only; does not modify SSH configuration or connect. */
export async function createSshExecutionBackend(options: SshExecutionOptions): Promise<ExecutionBackend> {
  if (!hostPattern.test(options.host) ||
      (options.user !== undefined && !userPattern.test(options.user)) ||
      (options.port !== undefined && (!Number.isInteger(options.port) || options.port < 1 || options.port > 65535)) ||
      !safePath(options.localWorkspace) || !safeRemotePath(options.remoteWorkspace) ||
      resolve(options.localWorkspace) !== options.localWorkspace ||
      posix.normalize(options.remoteWorkspace) !== options.remoteWorkspace) {
    throw new Error("Invalid trusted SSH backend configuration.");
  }
  const localWorkspace = await realpath(options.localWorkspace);
  if (localWorkspace !== options.localWorkspace) throw new Error("Local SSH workspace must be canonical.");

  return {
    async execute(request: ExecutionRequest): Promise<ExecutionResult> {
      if (request.workingDirectory !== localWorkspace) {
        return { ok: false, output: "SSH workspace does not match the trusted local workspace." };
      }
      if (request.signal?.aborted) return { ok: false, output: "Command cancelled." };
      if (!Number.isSafeInteger(request.timeoutMilliseconds) || request.timeoutMilliseconds < 1 ||
          request.timeoutMilliseconds > MAX_REQUEST_TIMEOUT || !Number.isSafeInteger(request.maxOutputBytes) ||
          request.maxOutputBytes < 64 || request.maxOutputBytes > MAX_REQUEST_OUTPUT ||
          typeof request.command !== "string" || !request.command.trim()) {
        return { ok: false, output: "Invalid SSH execution request limits or command." };
      }
      // An exclusive, per-command marker proves that the remote path is the SAME
      // mounted directory, not merely a directory with the same name or contents.
      let markerDirectory: string;
      try { markerDirectory = await mkdtemp(join(localWorkspace, ".dragons-ssh-")); }
      catch { return { ok: false, output: "SSH workspace marker could not be prepared." }; }
      const token = randomBytes(24).toString("hex");
      const remoteMarker = `${options.remoteWorkspace.replace(/\/$/, "")}/${basename(markerDirectory)}`;
      const marker = `${remoteMarker}/token`;
      const pidFile = `${remoteMarker}/pid`;
      try {
        await writeFile(join(markerDirectory, "token"), token, { flag: "wx", mode: 0o600 });
        if (request.signal?.aborted) return { ok: false, output: "Command cancelled." };
        const predicate = `[ -f ${quote(marker)} ] && [ "$(cat ${quote(marker)})" = ${quote(token)} ]`;
        const script = `cd ${quote(options.remoteWorkspace)} || exit 125\n` +
          `${predicate} || exit 125\n` +
          `printf '%s\\n' "$$" > ${quote(pidFile)} || exit 125\n` +
          `${predicate} || exit 125\n` +
          `printf '%s\\n' ${quote(`DRAGONS_SSH_READY_${token}`)}\n` +
          `child=\n` +
          `trap 'if [ -n "$child" ]; then kill -TERM "$child" 2>/dev/null; wait "$child" 2>/dev/null; fi; rm -f ${quote(pidFile)}' EXIT HUP INT TERM\n` +
          `sh -c ${quote(request.command)} </dev/null & child=$!\n` +
          `wait "$child"; status=$?; child=; exit "$status"`;
        const stopScript = `cd ${quote(options.remoteWorkspace)} || exit 125\n` +
          `${predicate} || exit 125\n` +
          `pid=$(cat ${quote(pidFile)}) || exit 125\n` +
          `case "$pid" in ''|*[!0-9]*) exit 125;; esac\n` +
          `kill -TERM "$pid" || exit 125\n` +
          `tries=0; while [ -e ${quote(pidFile)} ] && [ "$tries" -lt 2 ]; do sleep 1; tries=$((tries+1)); done\n` +
          `[ ! -e ${quote(pidFile)} ]`;
        const stop = async (): Promise<boolean> => {
          const result = await runSsh(options, stopScript, 128, CONTROL_TIMEOUT);
          return result.ok;
        };
        return await runSsh(options, script, request.maxOutputBytes, request.timeoutMilliseconds,
          request.signal, request.onTimeout, stop, `DRAGONS_SSH_READY_${token}`);
      } catch {
        return { ok: false, output: "SSH workspace marker could not be prepared." };
      } finally {
        await rm(markerDirectory, { recursive: true, force: true });
      }
    },
  };
}
