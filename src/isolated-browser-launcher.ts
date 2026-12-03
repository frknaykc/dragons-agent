import { spawn, execFile, type ChildProcessWithoutNullStreams } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { createBrowserEgressProxy } from "./browser-egress-proxy.js";
import { createBrowserStdioBridge, type BrowserStdioBridge } from "./browser-stdio-bridge.js";
import { parseBrowserConfig, type BrowserConfig } from "./config.js";

const run = promisify(execFile);
const SECCOMP_SHA256 = "cc3e61cabda6bbc1e53e54d27ba4d55a9d3be829b6dd1a596f4a7b31b1cc7849";
const STARTUP_TIMEOUT = 15_000;

export type IsolatedBrowserContainer = {
  bridge: BrowserStdioBridge;
  close(): Promise<void>;
};

function seccompPath(): string {
  const host = process as NodeJS.Process & { resourcesPath?: string; defaultApp?: boolean };
  if (process.versions.electron && !host.defaultApp && host.resourcesPath) {
    return join(host.resourcesPath, "browser", "seccomp_profile.json");
  }
  return fileURLToPath(new URL("../desktop/browser-image/seccomp_profile.json", import.meta.url));
}

/** Host-only launch: image digest and origins come solely from validated trusted config.
 * The child receives no workspace mounts, secrets, host ports or network namespace.
 * The Docker daemon is trusted; a hostile daemon or locally replaced image is out of scope. */
export async function launchIsolatedBrowserContainer(config: BrowserConfig, signal?: AbortSignal): Promise<IsolatedBrowserContainer> {
  const { image, allowedOrigins } = parseBrowserConfig(config);
  if (process.platform !== "darwin" || process.arch !== "arm64" || signal?.aborted) {
    throw new Error("Isolated browser requires active macOS arm64 and an uncancelled run.");
  }
  const policy = seccompPath();
  if (createHash("sha256").update(await readFile(policy)).digest("hex") !== SECCOMP_SHA256) {
    throw new Error("Isolated browser seccomp policy is unavailable or changed.");
  }
  const expected = image.slice(image.lastIndexOf("@") + 1).toLowerCase();
  const { stdout } = await run("docker", ["image", "inspect", "--format", "{{.Id}} {{.Architecture}}", image], { timeout: 5_000, maxBuffer: 2048 });
  if (stdout.trim() !== `${expected} arm64` || signal?.aborted) throw new Error("Configured arm64 browser image is not available at its pinned digest.");
  const proxy = await createBrowserEgressProxy({ allowedOrigins });
  const name = `dragons-browser-${randomBytes(12).toString("hex")}`;
  let child: ChildProcessWithoutNullStreams | undefined;
  let bridge: BrowserStdioBridge | undefined;
  let closing: Promise<void> | undefined;
  let exited = false;
  const close = (): Promise<void> => closing ??= (async () => {
    signal?.removeEventListener("abort", onAbort);
    bridge?.close();
    child?.stdin.destroy();
    child?.kill("SIGTERM");
    try {
      await run("docker", ["rm", "-f", name], { timeout: 10_000, maxBuffer: 2048 });
    } catch (error) {
      // --rm removes containers on normal exit; absence is an expected race.
      const text = error instanceof Error ? error.message : "";
      if (!text.includes("No such container")) throw new Error("Isolated browser container cleanup failed.");
    } finally {
      await proxy.close();
    }
  })();
  const onAbort = (): void => { void close().catch(() => {}); };
  try {
    if (signal?.aborted) throw new Error("Isolated browser launch cancelled.");
    const args = ["run", "--rm", "--pull=never", "-i", "--init", "--name", name,
      "--platform", "linux/arm64", "--network", "none", "--read-only",
      "--user", "65534:65534", "--cap-drop", "ALL", "--cap-add", "SYS_CHROOT",
      "--security-opt", "no-new-privileges", "--security-opt", `seccomp=${policy}`,
      "--pids-limit", "256", "--memory", "1g", "--cpus", "2", "--log-driver", "none",
      "--tmpfs", "/tmp:rw,noexec,nosuid,nodev,size=160m",
      "--tmpfs", "/dev/shm:rw,nosuid,nodev,size=128m", image];
    child = spawn("docker", args, { stdio: ["pipe", "pipe", "pipe"], env: { ...process.env, DOCKER_DEFAULT_PLATFORM: "linux/arm64" } });
    child.stderr.resume();
    child.on("error", () => { void close().catch(() => {}); });
    child.on("exit", () => { exited = true; void close().catch(() => {}); });
    bridge = createBrowserStdioBridge({ input: child.stdout, output: child.stdin, egressSocketPath: proxy.socketPath, signal });
    const deadline = Date.now() + STARTUP_TIMEOUT;
    let ready = false;
    while (!signal?.aborted && !exited && Date.now() < deadline) {
      try {
        const socket = await bridge.connectCdpWebSocket();
        socket.destroy();
        ready = true;
        break;
      } catch {
        if (signal?.aborted || exited) break;
        await new Promise((resolve) => setTimeout(resolve, 200));
      }
    }
    if (!ready || signal?.aborted || exited) throw new Error("Isolated browser did not start with its sandbox.");
    signal?.addEventListener("abort", onAbort, { once: true });
    if (signal?.aborted) throw new Error("Isolated browser launch cancelled.");
    return { bridge, close };
  } catch (error) {
    await close();
    throw error;
  }
}
