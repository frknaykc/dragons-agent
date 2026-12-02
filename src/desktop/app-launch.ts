import { execFile } from "node:child_process";
import { realpath, stat } from "node:fs/promises";
import { promisify } from "node:util";
import type { AgentTool } from "../tools.js";

// Each approval names a single operation. Model input cannot select a bundle,
// document, URL, working directory or arguments to pass to the application.
const actions = {
  open_calculator: { app: "/System/Applications/Calculator.app", description: "Open Calculator on this Mac without passing any documents." },
  open_textedit: { app: "/System/Applications/TextEdit.app", description: "Open TextEdit on this Mac without passing any documents." },
  open_workspace_in_vscode: { app: "/Applications/Visual Studio Code.app", description: "Open this Desktop workspace folder in the installed Microsoft Visual Studio Code editor." },
  open_app_from_picker: { app: "", description: "Ask the user to choose another installed Mac application to open. No workspace, URL or document is passed." },
} as const;
type Action = keyof typeof actions;
export type AppLauncher = (action: Action, signal: AbortSignal) => Promise<void>;
export const appLaunchChat = Symbol("local foreground macOS applications");

const executeFile = promisify(execFile);
type Run = (file: string, args: string[], signal: AbortSignal) => Promise<void>;
const runSystem: Run = async (file, args, signal) => {
  await executeFile(file, args, { signal, timeout: 8000, maxBuffer: 8192, cwd: "/", env: { PATH: "/usr/bin:/bin" } });
};

export function isInstalledAppPath(value: string): boolean {
  return value.length <= 512 && !/[\p{C}]/u.test(value) && /^\/(?:System\/)?Applications\/(?:Utilities\/)?[^./][^/]*\.app$/u.test(value);
}

export function createMacAppLauncher(canonicalWorkspace: string, run: Run = runSystem, pick?: (signal: AbortSignal) => Promise<string | undefined>): AppLauncher {
  return async (action, signal) => {
    signal.throwIfAborted();
    let app: string = actions[action].app;
    if (action === "open_app_from_picker") {
      const selected = await pick?.(signal);
      signal.throwIfAborted();
      if (!selected || !isInstalledAppPath(selected) || await realpath(selected) !== selected || !(await stat(selected)).isDirectory()) throw new Error("No installed application selected.");
      app = selected;
    }
    const args = ["-a", app];
    if (action === "open_workspace_in_vscode") {
      // Do not send the workspace to a name-based LaunchServices lookup.
      await run("/usr/bin/codesign", ["--verify", "--strict", "-R=anchor apple generic and identifier \"com.microsoft.VSCode\" and certificate leaf[subject.OU] = \"UBF8T346G9\"", app], signal);
      args.push(canonicalWorkspace);
    }
    signal.throwIfAborted();
    await run("/usr/bin/open", args, signal);
  };
}

export function createAppLaunchTools(launch: AppLauncher): AgentTool[] {
  return (Object.keys(actions) as Action[]).map(name => ({
    name, description: actions[name].description, operation: "EXECUTE", approvalMode: "per_call",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    async execute(input, options) {
      if (input === null || typeof input !== "object" || Array.isArray(input) || Object.keys(input).length !== 0) {
        return { ok: false, output: "This application action takes no arguments." };
      }
      try {
        await launch(name, options?.signal ?? new AbortController().signal);
        return { ok: true, output: "macOS accepted the open request." };
      } catch {
        return { ok: false, output: "Application request unavailable or cancelled." };
      }
    },
  }));
}
