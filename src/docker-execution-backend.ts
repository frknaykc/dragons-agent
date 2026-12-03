import { spawn } from "node:child_process";
import { realpath } from "node:fs/promises";
import { isAbsolute, relative, resolve, sep } from "node:path";
import { randomUUID } from "node:crypto";
import type { ExecutionBackend, ExecutionRequest, ExecutionResult } from "./execution-backend.js";

export type DockerExecutionBackendOptions = {
  /** Trusted host-selected, pre-pulled image. Never supplied by a model tool call. */
  image: string;
  /** Canonical local workspace root. Only this tree is mounted into the container. */
  workspaceDirectory: string;
  /** For trusted hosts/tests; defaults to docker on the host PATH. */
  dockerExecutable?: string;
  /** Local Unix Docker daemon socket; remote daemons cannot bind the host workspace. */
  dockerSocket?: string;
  memoryBytes?: number;
  cpus?: number;
  pidsLimit?: number;
};

const containerWorkspace = "/workspace";
const cleanupTimeoutMilliseconds = 5_000;

type RunOutcome = { code: number | null; error?: Error; termination?: "cancelled" | "timed_out"; output: string };

function boundedPositive(value: number, name: string): number {
  if (!Number.isSafeInteger(value) || value <= 0) throw new Error(`Invalid Docker ${name}.`);
  return value;
}

function inside(root: string, path: string): boolean {
  const rel = relative(root, path);
  return rel === "" || (rel !== ".." && !rel.startsWith(`..${sep}`) && !isAbsolute(rel));
}

function dockerEnvironment(): NodeJS.ProcessEnv {
  // Docker CLI gets only enough environment to locate the daemon and executable.
  // No host credentials, agent tokens or NODE_TEST_CONTEXT cross this boundary.
  return { PATH: process.env.PATH ?? "/usr/local/bin:/usr/bin:/bin", HOME: "/" };
}

function runContainer(executable: string, arguments_: string[], request: ExecutionRequest): Promise<RunOutcome> {
  return new Promise((done) => {
    const child = spawn(executable, arguments_, { env: dockerEnvironment(), stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
    const chunks: Buffer[] = [];
    let used = 0;
    let truncated = false;
    let termination: RunOutcome["termination"];
    let error: Error | undefined;
    let forceKill: NodeJS.Timeout | undefined;
    const append = (data: Buffer | string): void => {
      const bytes = Buffer.isBuffer(data) ? data : Buffer.from(data);
      const remaining = request.maxOutputBytes - used;
      if (bytes.length > remaining) truncated = true;
      if (remaining > 0) {
        chunks.push(bytes.subarray(0, remaining));
        used += Math.min(bytes.length, remaining);
      }
    };
    child.stdout?.on("data", append);
    child.stderr?.on("data", append);
    const stop = (reason: NonNullable<RunOutcome["termination"]>): void => {
      if (termination) return;
      termination = reason;
      child.kill("SIGTERM");
      forceKill = setTimeout(() => child.kill("SIGKILL"), 250);
      forceKill.unref();
    };
    const abort = (): void => stop("cancelled");
    const timeout = setTimeout(() => stop("timed_out"), request.timeoutMilliseconds);
    request.signal?.addEventListener("abort", abort, { once: true });
    if (request.signal?.aborted) abort();
    child.once("error", (cause: Error) => { error = cause; });
    child.once("close", (code) => {
      clearTimeout(timeout);
      if (forceKill) clearTimeout(forceKill);
      request.signal?.removeEventListener("abort", abort);
      const captured = Buffer.concat(chunks).toString("utf8");
      done({ code, error, termination, output: truncated
        ? `${captured}${captured.endsWith("\n") || !captured ? "" : "\n"}[output truncated at ${request.maxOutputBytes} bytes]`
        : captured });
    });
  });
}

function removeContainer(executable: string, host: string, name: string): Promise<boolean> {
  return new Promise((done) => {
    const child = spawn(executable, ["--host", host, "rm", "--force", "--volumes", name], {
      env: dockerEnvironment(), stdio: ["ignore", "ignore", "pipe"], windowsHide: true,
    });
    let failed = false;
    let stderr = "";
    child.stderr?.on("data", (chunk: Buffer | string) => { stderr += String(chunk).slice(0, Math.max(0, 512 - stderr.length)); });
    const timeout = setTimeout(() => { failed = true; child.kill("SIGKILL"); }, cleanupTimeoutMilliseconds);
    child.once("error", () => { failed = true; });
    child.once("close", (code) => {
      clearTimeout(timeout);
      // `docker run --rm` may have already removed a completed container.
      done(!failed && (code === 0 || (code === 1 && stderr.includes(`No such container: ${name}`))));
    });
  });
}

/** Explicit trusted-host adapter. A model cannot choose an image or a mount. */
export function createDockerExecutionBackend(options: DockerExecutionBackendOptions): ExecutionBackend {
  if (!/^[a-zA-Z0-9][a-zA-Z0-9._:/@-]*$/.test(options.image)) throw new Error("Invalid Docker image.");
  if (!isAbsolute(options.workspaceDirectory) || /[,\r\n\0]/.test(options.workspaceDirectory)) {
    throw new Error("Docker workspace must be an absolute, mount-safe path.");
  }
  const root = resolve(options.workspaceDirectory);
  if (root !== options.workspaceDirectory) throw new Error("Docker workspace must be canonical.");
  const executable = options.dockerExecutable ?? "docker";
  if (executable !== "docker" && !isAbsolute(executable)) throw new Error("Docker executable must be absolute.");
  const socket = options.dockerSocket ?? "/var/run/docker.sock";
  if (!isAbsolute(socket) || /[\r\n\0]/.test(socket)) throw new Error("Docker socket must be a local absolute path.");
  const host = `unix://${socket}`;
  const memory = boundedPositive(options.memoryBytes ?? 536_870_912, "memory limit");
  const cpus = options.cpus ?? 1;
  if (!Number.isFinite(cpus) || cpus <= 0 || cpus > 64) throw new Error("Invalid Docker CPU limit.");
  const pids = boundedPositive(options.pidsLimit ?? 64, "PID limit");

  return {
    async execute(request): Promise<ExecutionResult> {
      if (request.signal?.aborted) return { ok: false, output: "Command cancelled." };
      if (!Number.isSafeInteger(request.timeoutMilliseconds) || request.timeoutMilliseconds <= 0 ||
          !Number.isSafeInteger(request.maxOutputBytes) || request.maxOutputBytes <= 0) {
        return { ok: false, output: "Invalid execution limits." };
      }
      let workdir: string;
      try {
        if (!isAbsolute(request.workingDirectory) || !inside(root, request.workingDirectory) ||
            await realpath(root) !== root) {
          return { ok: false, output: "Docker workspace is not canonical or working directory escapes it." };
        }
        const actual = await realpath(request.workingDirectory);
        if (!inside(root, actual)) return { ok: false, output: "Working directory escapes Docker workspace." };
        workdir = resolve(containerWorkspace, relative(root, actual));
      } catch {
        return { ok: false, output: "Docker workspace or working directory is unavailable." };
      }
      if (request.signal?.aborted) return { ok: false, output: "Command cancelled." };
      const name = `dragons-exec-${randomUUID()}`;
      const arguments_ = [
        "--host", host, "run", "--rm", "--name", name, "--pull", "never", "--network", "none", "--read-only",
        "--cap-drop", "ALL", "--security-opt", "no-new-privileges=true",
        "--pids-limit", String(pids), "--memory", String(memory), "--cpus", String(cpus),
        "--user", `${process.getuid?.() ?? 65534}:${process.getgid?.() ?? 65534}`,
        "--tmpfs", "/tmp:rw,noexec,nosuid,size=67108864", "--env", "HOME=/tmp",
        "--mount", `type=bind,source=${root},target=${containerWorkspace}`,
        "--workdir", workdir, "--entrypoint", "/bin/sh", options.image, "-c", request.command,
      ];
      let outcome: RunOutcome;
      try { outcome = await runContainer(executable, arguments_, request); }
      catch { return { ok: false, output: "Docker command could not be started." }; }
      // Remove even on normal exit (and on CLI errors); never leave a named
      // container behind after timeout/cancellation when cleanup is possible.
      const removed = await removeContainer(executable, host, name);
      if (outcome.termination === "cancelled") {
        return { ok: false, output: removed ? "Command cancelled." : "Command cancelled; Docker container cleanup could not be confirmed." };
      }
      if (outcome.termination === "timed_out") {
        request.onTimeout?.();
        return { ok: false, output: `Command timed out after ${request.timeoutMilliseconds}ms.${outcome.output ? `\n${outcome.output}` : ""}${removed ? "" : "\nDocker container cleanup could not be confirmed."}` };
      }
      if (request.signal?.aborted) return { ok: false, output: removed ? "Command cancelled." : "Command cancelled; Docker container cleanup could not be confirmed." };
      if (outcome.error) return { ok: false, output: "Docker command could not be started." };
      return { ok: outcome.code === 0, output: outcome.output || `Command exited with code ${outcome.code ?? "unknown"}.` };
    },
  };
}
