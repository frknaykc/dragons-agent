import { execFileSync, spawnSync } from "node:child_process";
import { constants } from "node:fs";
import { access, open, realpath, writeFile } from "node:fs/promises";
import { release } from "node:os";
import { isAbsolute, join } from "node:path";

// SHA-256 of the expected parent requirement blob (CodeDirectory special slot -9).
// Vectors derived independently using derq: DER({ccat:0,comp:1,reqs:policy,vers:1})
// prefixed with big-endian CSMAGIC_EMBEDDED_LAUNCH_CONSTRAINT and the total length.
const policies = new Map([
  ["chrome", ["com.google.Chrome", "EQHXZ8M8AV", "227f6a4f8c3726fdd0c60501c20917d6c5dec8622f01c08cf319c4c94bcbe7ff"]],
  ["firefox", ["org.mozilla.firefox", "43AQ936H96", "4410281d8385a70bfb42ad4a2c3f72a648bfa9231ddbc29d990fae7634da7e2f"]],
]);

export function verifyReviewHelper(dir, browser) {
  const expected = policies.get(browser)?.[2];
  if (!expected) throw new Error("Unsupported review browser.");
  const opts = { cwd: dir, timeout: 10_000, maxBuffer: 64 * 1024, encoding: "utf8", env: { LC_ALL: "C" } };
  execFileSync("/usr/bin/codesign", ["--verify", "--strict", "./read-review-helper"], opts);
  // Ask the system verifier for its signed slot hash, not the adjacent source plist.
  const display = spawnSync("/usr/bin/codesign", ["--display", "--verbose=5", "./read-review-helper"], opts);
  const slots = display.stderr?.match(/^\s*-9=[^\r\n]+$/gm) ?? [];
  if (display.error || display.status !== 0 || slots.length !== 1 || slots[0].trim() !== `-9=${expected}`) {
    throw new Error("Missing or incorrect signed browser parent constraint.");
  }
}

// Only used by the explicit offline development builder. Never sign the input in place.
export async function readReviewExecutable(path) {
  const [major, minor] = release().split(".").map(Number);
  if (process.platform !== "darwin" || process.arch !== "arm64" || major < 22 || (major === 22 && minor < 4) ||
      !path || !isAbsolute(path) || await realpath(path) !== path) throw new Error("Expected a canonical macOS arm64 helper on macOS 13.3 or newer.");
  const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const info = await file.stat();
    if (!info.isFile() || info.size < 32 || info.size > 16 * 1024 * 1024) throw new Error("Invalid helper size or type.");
    await access(path, constants.X_OK);
    const data = Buffer.alloc(info.size);
    if ((await file.read(data, 0, data.length, 0)).bytesRead !== data.length || data.readUInt32LE(0) !== 0xfeedfacf ||
        data.readUInt32LE(4) !== 0x0100000c || data.readUInt32LE(12) !== 2) throw new Error("Expected a thin arm64 Mach-O executable.");
    return data;
  } finally { await file.close(); }
}

export async function stageReviewHelper(dir, browser, bytes) {
  const identity = policies.get(browser);
  if (!identity) throw new Error("Unsupported review browser.");
  const [identifier, team] = identity;
  const policy = join(dir, "parent.plist"), helper = join(dir, "read-review-helper");
  await writeFile(policy, `<?xml version="1.0" encoding="UTF-8"?>\n<plist version="1.0"><dict>
  <key>signing-identifier</key><string>${identifier}</string>
  <key>team-identifier</key><string>${team}</string>
  <key>validation-category</key><integer>6</integer>
</dict></plist>\n`, { flag: "wx", mode: 0o600 });
  await writeFile(helper, bytes, { flag: "wx", mode: 0o700 });
  const codesign = (args) => execFileSync("/usr/bin/codesign", args, { timeout: 10_000, stdio: ["ignore", "ignore", "pipe"] });
  codesign(["--force", "--sign", "-", "--timestamp=none", "--options", "runtime", "--identifier", `org.dragonsagent.read-review-dev.${browser}`,
    // Darwin 27.0.0 rejects even valid rules with this optional signing-time check.
    ...(release() === "27.0.0" ? [] : ["--enforce-constraint-validity"]), "--launch-constraint-parent", policy, helper]);
  verifyReviewHelper(dir, browser);
  return helper;
}
