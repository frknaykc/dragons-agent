import { spawn, type ChildProcess } from "node:child_process";
import { access } from "node:fs/promises";
import { constants } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";
import type { Readable } from "node:stream";

/** Executable routing only: programmatic main(), CLI arguments and pipes remain terminal-native. */
export function selectLaunchMode(args: readonly string[], options: {
  platform: string; inputIsTTY: boolean; outputIsTTY: boolean;
}): { mode: "desktop" | "terminal"; args: string[] } {
  if (args[0] === "--terminal") return { mode: "terminal", args: args.slice(1) };
  if (args[0] === "--desktop") {
    if (args.length !== 1) throw new Error("--desktop does not accept CLI arguments. Use --terminal for CLI options.");
    return { mode: "desktop", args: [] };
  }
  const desktop = args.length === 0 && options.platform === "darwin" && options.inputIsTTY && options.outputIsTTY;
  return { mode: desktop ? "desktop" : "terminal", args: [...args] };
}

/** FD 3 is a private parent/main status channel, never renderer-controlled stdout.
 * Ready means the native window loaded its local document and was shown, not provider readiness. */
export function launchDesktopProcess(executable: string, args: string[], options: {
  spawn?: typeof spawn; signals?: Pick<NodeJS.Process, "on" | "off">;
  write?: (message: string) => void; environment?: NodeJS.ProcessEnv;
  timeoutMs?: number; killGraceMs?: number;
} = {}): Promise<number> {
  const write = options.write ?? ((message: string) => process.stderr.write(message));
  const signals = options.signals ?? process;
  const env = { ...(options.environment ?? process.env), DRAGONS_DESKTOP_LAUNCH_STATUS: "1" };
  delete (env as NodeJS.ProcessEnv).ELECTRON_RUN_AS_NODE;
  return new Promise((resolve) => {
    let child: ChildProcess;
    try { child = (options.spawn ?? spawn)(executable, args, { stdio: ["inherit", "inherit", "inherit", "pipe"], env }); }
    catch { write("Desktop could not start. Check the installation; use dragons --terminal for the CLI.\n"); resolve(1); return; }
    let ready = false;
    let settled = false;
    let stopping: number | undefined;
    let buffer = "";
    let timer: ReturnType<typeof setTimeout>;
    let killTimer: ReturnType<typeof setTimeout> | undefined;
    const status = child.stdio[3] as Readable | null;
    const listeners = new Map<NodeJS.Signals, () => void>();
    const finish = (code: number) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer); clearTimeout(killTimer);
      for (const [signal, listener] of listeners) signals.off(signal, listener);
      status?.removeListener("data", onData);
      status?.removeListener("end", onEnd);
      status?.removeListener("error", onStatusError);
      status?.destroy();
      resolve(code);
    };
    const stop = (code: number, signal: NodeJS.Signals = "SIGTERM") => {
      if (settled || stopping !== undefined) return;
      stopping = code;
      clearTimeout(timer);
      // A stuck runtime must not leave the launching terminal waiting indefinitely.
      killTimer = setTimeout(() => { child.kill("SIGKILL"); finish(code); }, options.killGraceMs ?? 5_000);
      child.kill(signal);
    };
    const fail = (message: string) => {
      if (settled || stopping !== undefined) return;
      write(`${message} Use dragons --terminal for the CLI.\n`);
      stop(1);
    };
    const onData = (chunk: Buffer | string) => {
      if (settled || stopping !== undefined || ready) return;
      if (Buffer.byteLength(buffer) + Buffer.byteLength(chunk) > 1024) { fail("Desktop returned an invalid launch status."); return; }
      buffer += chunk.toString();
      const newline = buffer.indexOf("\n");
      if (newline === -1) return;
      const message = buffer.slice(0, newline);
      if (message === "DRAGONS_DESKTOP_READY") {
        ready = true; buffer = ""; clearTimeout(timer);
        write("Dragons Desktop window ready.\n");
      } else { fail("Desktop could not load its window. Check local configuration and workspace."); }
    };
    const onEnd = () => { if (!ready) fail("Desktop closed its launch status channel before its window was ready."); };
    const onStatusError = () => fail("Desktop launch status could not be read.");
    timer = setTimeout(() => fail("Desktop window readiness timed out. Check the workspace picker and local configuration."), options.timeoutMs ?? 45_000);
    status?.on("data", onData);
    status?.once("end", onEnd);
    status?.once("error", onStatusError);
    child.once("error", () => {
      if (!settled && stopping === undefined) write("Desktop could not start. Check the installation; use dragons --terminal for the CLI.\n");
      finish(stopping ?? 1);
    });
    child.once("exit", (code, signal) => {
      if (!ready && stopping === undefined) write("Desktop exited before its window was ready. Use dragons --terminal for the CLI.\n");
      finish(stopping ?? (ready ? code ?? (signal ? 1 : 0) : 1));
    });
    for (const [signal, code] of [["SIGINT", 130], ["SIGTERM", 143], ["SIGHUP", 129]] as const) {
      const listener = () => stop(code, signal);
      listeners.set(signal, listener); signals.on(signal, listener);
    }
    if (!status) fail("Desktop launch status channel is unavailable.");
  });
}

export async function launchDefaultDesktop(): Promise<number> {
  const launcher = fileURLToPath(new URL("../../scripts/launch-desktop.mjs", import.meta.url));
  try {
    await access(launcher);
  } catch {
    // Published CLI packages do not bundle Electron. Use the installed macOS app,
    // never download a binary or silently fall back to an interactive terminal.
    if (process.platform === "darwin") {
      const installed = "/Applications/Dragons Agent.app/Contents/MacOS/Dragons Agent";
      try { await access(installed, constants.X_OK); }
      catch { throw new Error("Dragons Desktop is not installed in /Applications. Install it, or use dragons --terminal."); }
      return launchDesktopProcess(installed, [`--workspace=${process.cwd()}`]);
    }
    throw new Error("Desktop launcher is unavailable in this CLI package. Use the installed Desktop app or dragons --terminal.");
  }
  const { launchDesktop } = await import(pathToFileURL(launcher).href) as { launchDesktop: (args: string[]) => Promise<number> };
  return launchDesktop([]);
}
