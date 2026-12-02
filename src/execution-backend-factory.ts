import { access, realpath, stat } from "node:fs/promises";
import { spawn } from "node:child_process";
import { delimiter, isAbsolute, join, relative, sep } from "node:path";
import { constants } from "node:fs";
import type { ExecutionConfig } from "./config.js";
import type { ExecutionBackend } from "./execution-backend.js";
import { createDockerExecutionBackend } from "./docker-execution-backend.js";
import { createSshExecutionBackend } from "./ssh-execution-backend.js";
import { createSingularityExecutionBackend } from "./singularity-execution-backend.js";

function inside(root: string, candidate: string): boolean {
  const path = relative(root, candidate);
  return path === "" || (path !== ".." && !path.startsWith(`..${sep}`) && !isAbsolute(path));
}

async function installedExecutable(name: string, workspace: string): Promise<string> {
  for (const directory of (process.env.PATH ?? "").split(delimiter)) {
    if (!isAbsolute(directory)) continue;
    try {
      const candidate = await realpath(join(directory, name));
      if (inside(workspace, candidate) || !(await stat(candidate)).isFile()) continue;
      await access(candidate, constants.X_OK);
      return candidate;
    } catch { /* Try the next installed runtime, never a workspace executable. */ }
  }
  throw new Error(`Configured execution runtime ${name} is not installed outside the workspace.`);
}

/** Called only by a trusted host. Model tool input cannot change the selected backend. */
export async function createConfiguredExecutionBackend(
  config: ExecutionConfig | undefined, workingDirectory: string,
): Promise<ExecutionBackend | undefined> {
  if (!config || config.type === "local") return undefined;
  const workspace = await realpath(workingDirectory);
  if (config.type === "docker") {
    if (process.platform === "win32") throw new Error("Docker Unix-socket backend is unavailable on Windows.");
    const dockerExecutable = await installedExecutable("docker", workspace);
    return createDockerExecutionBackend({ image: config.image, workspaceDirectory: workspace, dockerExecutable });
  }
  if (config.type === "ssh") {
    const sshExecutable = await installedExecutable(process.platform === "win32" ? "ssh.exe" : "ssh", workspace);
    return createSshExecutionBackend({ host: config.host, localWorkspace: workspace, remoteWorkspace: config.remoteWorkspace,
      spawnSsh: (args, options) => spawn(sshExecutable, args, options) });
  }
  if (process.platform !== "linux") throw new Error("Singularity/Apptainer execution requires Linux.");
  const executable = await installedExecutable(config.engine, workspace);
  return createSingularityExecutionBackend({ image: config.image, executable, workspace });
}
