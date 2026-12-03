import { test, expect } from "@playwright/test";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdtemp, mkdir, realpath, rm, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { getDragonsConfigPath, saveDragonsConfig } from "../../../dist/config.js";
import { createDragonsProfileStore } from "../../../dist/profiles.js";

test("macOS bare dragons in a real PTY reports a visible native window and exits on interrupt", async () => {
  test.skip(process.platform !== "darwin", "macOS-first native launch acceptance");
  test.setTimeout(75_000);
  const root = await realpath(await mkdtemp(join(tmpdir(), "dragons-launch-e2e-")));
  const home = join(root, "home");
  const workspace = join(root, "workspace");
  const executable = join(root, "bin", "dragons");
  await Promise.all([home, workspace, join(root, "bin")].map((directory) => mkdir(directory)));
  const profiles = createDragonsProfileStore({ configPath: getDragonsConfigPath({ homeDirectory: home, platform: "darwin" }) });
  const profile = await profiles.select(`e2e-${randomUUID()}`);
  await saveDragonsConfig({ provider: "local", model: "fixture-launch", localEndpoint: "http://127.0.0.1:1/v1" }, profile.configPath);
  await symlink(resolve("dist/cli.js"), executable);
  const env: Record<string, string> = { HOME: home, USERPROFILE: home, TERM: "xterm-256color" };
  for (const key of ["PATH", "TMPDIR", "TMP", "TEMP"]) if (process.env[key]) env[key] = process.env[key]!;
  // script allocates a genuine TTY without loading a user's interactive shell or dotfiles.
  const child = spawn("/usr/bin/script", ["-q", "/dev/null", executable], { cwd: workspace, env, detached: true, stdio: ["ignore", "pipe", "pipe"] });
  let output = "";
  let closed = false;
  let error: Error | undefined;
  const capture = (chunk: Buffer) => { output = (output + chunk.toString()).slice(-32_768); };
  child.stdout.on("data", capture); child.stderr.on("data", capture);
  child.once("error", (value) => { error = value; });
  const finished = new Promise<void>((done) => child.once("close", () => { closed = true; done(); }));
  try {
    await expect.poll(() => output.includes("Dragons Desktop window ready.") || closed || !!error, { timeout: 60_000 }).toBe(true);
    expect({ ready: output.includes("Dragons Desktop window ready."), closed, error: error?.message }, output).toEqual({ ready: true, closed: false, error: undefined });
    // READY originates in the real native main only after loadURL/show/isVisible,
    // through a private FD rather than a renderer-controlled console message.
    expect(output).not.toContain("Session:");
    process.kill(-child.pid!, "SIGINT");
    await expect.poll(() => closed, { timeout: 10_000 }).toBe(true);
    expect(output).not.toMatch(/Desktop could not|Desktop exited before|readiness timed out/);
  } finally {
    if (child.pid && !closed) {
      try { process.kill(-child.pid, "SIGKILL"); } catch { /* Test-owned group already exited. */ }
      await finished;
    }
    await rm(root, { recursive: true, force: true });
  }
});
