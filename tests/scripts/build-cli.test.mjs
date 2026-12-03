import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { readFile, stat } from "node:fs/promises";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const exec = promisify(execFile);
const root = new URL("../../", import.meta.url);
const manifest = JSON.parse(await readFile(new URL("package.json", root), "utf8"));
const cli = fileURLToPath(new URL(manifest.bin.dragons, root));

test("clean build preserves executable permissions on the POSIX CLI entrypoint", {
  skip: process.platform === "win32" ? "Windows uses the package-manager command shim" : false,
}, async () => {
  assert.equal((await stat(cli)).mode & 0o111, 0o111);
});

test("built CLI supports version and help without a package-manager launcher", async () => {
  const command = process.platform === "win32" ? process.execPath : cli;
  const prefix = process.platform === "win32" ? [cli] : [];
  const version = await exec(command, [...prefix, "--version"], { timeout: 10000 });
  assert.ok(version.stdout.includes(manifest.version));
  const help = await exec(command, [...prefix, "--help"], { timeout: 10000 });
  assert.match(help.stdout, /Usage: dragons/);
});
