import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { realpath, stat } from "node:fs/promises";
import { isAbsolute } from "node:path";
import type { ExecutionBackend, ExecutionRequest, ExecutionResult } from "./execution-backend.js";

/** Trusted host configuration only. Never derive these paths or limits from model output. */
export type SingularityExecutionOptions = {
  /** Absolute, local Apptainer or Singularity executable; no PATH discovery. */
  executable: string;
  /** Absolute, local, read-only SIF image; no docker://, library://, or pull. */
  image: string;
  /** Canonical directory used by the host to construct the coding tools. */
  workspace: string;
  /** Optional cgroups limits. Unsupported / undelegated cgroups cause execution to fail, not retry without limits. */
  memoryBytes?: number;
  cpus?: number;
  /** Trusted-host test seam; never supply this from a workspace or provider. */
  spawnProcess?: (file: string, args: string[], options: Parameters<typeof spawn>[2]) => ChildProcessWithoutNullStreams;
};

function validPath(path: string): boolean {
  return isAbsolute(path) && !/[\0\r\n]/u.test(path);
}

async function canonicalFile(path: string, label: string): Promise<string> {
  if (!validPath(path)) throw new Error(`${label} must be an absolute local path.`);
  const canonical = await realpath(path);
  if (!(await stat(canonical)).isFile()) throw new Error(`${label} must be a regular file.`);
  return canonical;
}

function validBudget(request: ExecutionRequest): boolean {
  return Number.isSafeInteger(request.timeoutMilliseconds) && request.timeoutMilliseconds > 0
    && request.timeoutMilliseconds <= 600_000
    && Number.isSafeInteger(request.maxOutputBytes) && request.maxOutputBytes > 0
    && request.maxOutputBytes <= 1_048_576;
}

/**
 * Local, opt-in process isolation, not a security boundary against a hostile host,
 * privileged container configuration, malicious image, kernel bugs, or paths/credentials
 * already inside the workspace. Requires an installed Linux Apptainer/Singularity runtime
 * supporting network namespaces, --no-mount and (if requested) delegated cgroups.
 * Unsupported isolation flags fail closed; no networked image pulls or fallback to host shell.
 * Canonical paths are checked again per execution, but hostile concurrent filesystem
 * replacements are outside the normal single-writer workspace assumption.
 */
export async function createSingularityExecutionBackend(options: SingularityExecutionOptions): Promise<ExecutionBackend> {
  if (!validPath(options.workspace) || await realpath(options.workspace) !== options.workspace
      || !(await stat(options.workspace)).isDirectory() || /[:,]/u.test(options.workspace)) {
    throw new Error("Workspace must be a canonical absolute directory.");
  }
  const workspace = options.workspace;
  if (!validPath(options.image) || !options.image.endsWith(".sif")) {
    throw new Error("Image must be an absolute local .sif file.");
  }
  const image = await canonicalFile(options.image, "Image");
  const executable = await canonicalFile(options.executable, "Executable");
  if (image === workspace || image.startsWith(`${workspace}/`)
      || executable === workspace || executable.startsWith(`${workspace}/`)) {
    throw new Error("Runtime and image must be outside the writable workspace.");
  }
  const imageIdentity = await stat(image);
  const executableIdentity = await stat(executable);
  if (options.memoryBytes !== undefined && (!Number.isSafeInteger(options.memoryBytes) || options.memoryBytes <= 0)) {
    throw new Error("memoryBytes must be a positive safe integer.");
  }
  if (options.cpus !== undefined && (!Number.isFinite(options.cpus) || options.cpus < 0.01 || options.cpus > 1024)) {
    throw new Error("cpus must be a finite number between 0.01 and 1024.");
  }
  const spawnProcess = options.spawnProcess ?? ((file: string, args: string[], settings: Parameters<typeof spawn>[2]) =>
    spawn(file, args, settings) as ChildProcessWithoutNullStreams);
  const memoryBytes = options.memoryBytes;
  const cpus = options.cpus;
  const runtimeEnv: NodeJS.ProcessEnv = { PATH: "/usr/bin:/bin", HOME: "/", LANG: "C", LC_ALL: "C" };
  // Rootless cgroup v2 uses the user's systemd manager. Address only the standard
  // OS-owned session location, never an inherited D-Bus address or workspace socket.
  if (process.platform === "linux" && (memoryBytes !== undefined || cpus !== undefined)) {
    const uid = process.getuid!();
    if (uid !== 0) {
      const runtimeDirectory = `/run/user/${uid}`;
      if (runtimeDirectory === workspace || runtimeDirectory.startsWith(`${workspace}/`)) {
        throw new Error("Workspace must not expose the host session directory.");
      }
      runtimeEnv.XDG_RUNTIME_DIR = runtimeDirectory;
      runtimeEnv.DBUS_SESSION_BUS_ADDRESS = `unix:path=${runtimeDirectory}/bus`;
    }
  }

  return {
    async execute(request: ExecutionRequest): Promise<ExecutionResult> {
      if (request.signal?.aborted) return { ok: false, output: "Command cancelled." };
      if (!validBudget(request) || typeof request.command !== "string" || !request.command.trim()) {
        return { ok: false, output: "Invalid execution request." };
      }
      // A backend is bound to exactly one host workspace, not any path the request names.
      let unchanged = false;
      try {
        const [workspacePath, imagePath, executablePath, currentImage, currentExecutable] = await Promise.all([
          realpath(workspace), realpath(image), realpath(executable), stat(image), stat(executable),
        ]);
        unchanged = workspacePath === workspace && imagePath === image && executablePath === executable
          && currentImage.isFile() && currentExecutable.isFile()
          && currentImage.dev === imageIdentity.dev && currentImage.ino === imageIdentity.ino
          && currentImage.size === imageIdentity.size && currentImage.mtimeMs === imageIdentity.mtimeMs
          && currentExecutable.dev === executableIdentity.dev && currentExecutable.ino === executableIdentity.ino
          && currentExecutable.size === executableIdentity.size && currentExecutable.mtimeMs === executableIdentity.mtimeMs;
      } catch { /* missing or inaccessible local path: fail closed */ }
      if (request.workingDirectory !== workspace || !unchanged) {
        return { ok: false, output: "Execution workspace or runtime changed." };
      }
      const args = [
        "exec", "--containall", "--cleanenv", "--no-home",
        "--no-mount", "home,cwd,tmp,hostfs,bind-paths",
        "--net", "--network", "none",
        "--bind", `${workspace}:/workspace:rw`, "--pwd", "/workspace",
      ];
      if (memoryBytes !== undefined) args.push("--memory", String(memoryBytes));
      if (cpus !== undefined) args.push("--cpus", String(cpus));
      args.push(image, "/bin/sh", "-c", request.command);
      return new Promise<ExecutionResult>((resolveResult) => {
        let child: ChildProcessWithoutNullStreams;
        try {
          // Deliberately do not inherit APPTAINER_*, SINGULARITY_*, HOME, cloud keys,
          // SSH_AUTH_SOCK, NODE_OPTIONS or test harness variables. No shell at host level.
          child = spawnProcess(executable, args, {
            cwd: workspace,
            env: { ...runtimeEnv },
            shell: false,
            detached: process.platform !== "win32",
            stdio: ["ignore", "pipe", "pipe"],
            windowsHide: true,
          });
        } catch {
          resolveResult({ ok: false, output: "Container runtime could not start." });
          return;
        }
        let bytes = 0;
        const chunks: Buffer[] = [];
        let truncated = false;
        let ended = false;
        let termination: "cancelled" | "timed_out" | undefined;
        let forceKill: NodeJS.Timeout | undefined;
        const append = (chunk: Buffer | string): void => {
          const value = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
          const available = request.maxOutputBytes - bytes;
          if (value.length > available) truncated = true;
          if (available > 0) {
            chunks.push(value.subarray(0, available));
            bytes += Math.min(value.length, available);
          }
        };
        const captured = (): string => {
          const value = Buffer.concat(chunks).toString("utf8");
          return truncated ? `${value}\n[output truncated at ${request.maxOutputBytes} bytes]` : value;
        };
        const killTree = (signal: NodeJS.Signals): void => {
          if (child.pid && process.platform !== "win32") {
            try { process.kill(-child.pid, signal); return; } catch { /* child may have exited */ }
          }
          try { child.kill(signal); } catch { /* already exited */ }
        };
        const terminate = (reason: "cancelled" | "timed_out"): void => {
          if (ended || termination) return;
          termination = reason;
          killTree("SIGTERM");
          forceKill = setTimeout(() => killTree("SIGKILL"), 250);
          forceKill.unref();
        };
        const cancel = (): void => terminate("cancelled");
        const timeout = setTimeout(() => terminate("timed_out"), request.timeoutMilliseconds);
        const finish = (result: ExecutionResult): void => {
          if (ended) return;
          ended = true;
          clearTimeout(timeout);
          if (forceKill) clearTimeout(forceKill);
          request.signal?.removeEventListener("abort", cancel);
          resolveResult(result);
        };
        request.signal?.addEventListener("abort", cancel, { once: true });
        if (request.signal?.aborted) cancel();
        child.stdout.on("data", append);
        child.stderr.on("data", append);
        child.once("error", () => finish({ ok: false, output: "Container runtime could not start." }));
        child.once("close", (code) => {
          if (termination === "cancelled") return finish({ ok: false, output: "Command cancelled." });
          if (termination === "timed_out") {
            try { request.onTimeout?.(); } catch { /* observer must not strand execution */ }
            return finish({ ok: false, output: `Command timed out after ${request.timeoutMilliseconds}ms.${bytes ? `\n${captured()}` : ""}` });
          }
          finish({ ok: code === 0, output: captured() || `Command exited with code ${code ?? "unknown"}.` });
        });
      });
    },
  };
}
