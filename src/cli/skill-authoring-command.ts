import { createHash } from "node:crypto";
import { constants } from "node:fs";
import { lstat, open, opendir, realpath } from "node:fs/promises";
import { isAbsolute, join, sep, win32 } from "node:path";
import { redactStoredText } from "../runtime-redaction.js";
import { SkillManager } from "../skill-management.js";
import { DEFAULT_MAX_PROJECT_SKILLS, DEFAULT_MAX_PROJECT_SKILL_ENTRIES, DEFAULT_MAX_SKILL_FILE_BYTES, decodeSkillDocument, getProjectSkillsDirectory, isSafeSkillId } from "../skills.js";
import { StoreMutationBusyError } from "../store-mutation-lock.js";

const actions = ["validate", "create", "edit", "archive", "delete"] as const;
type Action = typeof actions[number];
export function isSkillAuthoringAction(value: string | undefined): value is Action {
  return actions.some(action => action === value);
}
export const AUTHORING_USAGE = [
  "dragons skills validate <user|project> <id> [--file <draft>]",
  "dragons skills create <user|project> <id> --file <draft> [--save <draft-sha256>]",
  "dragons skills edit <user|project> <id> --file <draft> [--expected-digest <installed-sha256> --save <draft-sha256>]",
  "dragons skills archive|delete <user|project> <id> [--expected-digest <installed-sha256> --confirm]",
].join("\n");
export type SkillAuthoringCommand = { kind: "skill-authoring"; action: Action; scope: "user" | "project"; id: string;
  file?: string; save?: string; expected?: string; confirm?: true };

/** Only the exact documented suffix commits. No prompting, inline documents, or implicit scope. */
export function parseSkillAuthoringCommand(argv: string[]): SkillAuthoringCommand {
  const [action, scope, id, ...rest] = argv;
  const invalid = (): never => { throw new Error(AUTHORING_USAGE); };
  if (!isSkillAuthoringAction(action) || (scope !== "user" && scope !== "project") || !id || !isSafeSkillId(id) || redactStoredText(id) !== id) return invalid();
  const command: SkillAuthoringCommand = { kind: "skill-authoring", action, scope, id };
  if (action === "create" || action === "edit" || (action === "validate" && rest.length)) {
    const file = rest[1];
    if (rest[0] !== "--file" || !file || file.length > 1024 || file.startsWith("-") || isAbsolute(file) || win32.isAbsolute(file)
      || /[:\\\p{C}]/u.test(file) || file.split("/").includes("..")) return invalid();
    command.file = file; rest.splice(0, 2);
  }
  if (!rest.length) return command;
  const pin = (s?: string): s is string => Boolean(s && /^[a-f0-9]{64}$/.test(s));
  if (action === "edit" || action === "archive" || action === "delete") {
    if (rest[0] !== "--expected-digest" || !pin(rest[1])) return invalid();
    command.expected = rest[1]; rest.splice(0, 2);
  }
  if ((action === "create" || action === "edit") && rest.length === 2 && rest[0] === "--save" && pin(rest[1])) return { ...command, save: rest[1] };
  if ((action === "archive" || action === "delete") && rest.length === 1 && rest[0] === "--confirm") return { ...command, confirm: true };
  return invalid();
}

class AuthoringError extends Error {}
const rejected = () => new AuthoringError("Skill authoring refused. Check the document, skill directory, and file ownership; no paths or file contents are included in this error.");
async function checkedRoot(path: string): Promise<void> {
  if (!(await lstat(path)).isDirectory()) throw rejected(); // lstat does not follow a symlink
}
async function boundedDocument(directory: string, relative: string, canonicalRoot: boolean): Promise<string> {
  await checkedRoot(directory);
  const root = await realpath(directory), path = join(root, relative);
  // Reject links along the path, including links that resolve inside the workspace.
  if ((canonicalRoot && root !== directory) || !path.startsWith(root.endsWith(sep) ? root : root + sep) || await realpath(path) !== path) throw rejected();
  const named = await lstat(path), max = DEFAULT_MAX_SKILL_FILE_BYTES;
  if (!named.isFile() || named.nlink !== 1 || named.size > max) throw rejected();
  const handle = await open(path, constants.O_RDONLY | (constants.O_NONBLOCK ?? 0) | (constants.O_NOFOLLOW ?? 0));
  try {
    const before = await handle.stat();
    if (!before.isFile() || before.nlink !== 1 || before.dev !== named.dev || before.ino !== named.ino || before.size > max) throw rejected();
    const bytes = Buffer.alloc(max + 1); let size = 0;
    while (size < bytes.length) {
      const read = await handle.read(bytes, size, bytes.length - size, size);
      if (!read.bytesRead) break;
      size += read.bytesRead;
    }
    const after = await handle.stat(), final = await lstat(path);
    if (size > max || size !== before.size || after.size !== size || after.ctimeMs !== before.ctimeMs || after.nlink !== 1
      || final.dev !== before.dev || final.ino !== before.ino || await realpath(path) !== path) throw rejected();
    return decodeSkillDocument(bytes.subarray(0, size));
  } finally { await handle.close(); }
}
function sha256(text: string): string { return createHash("sha256").update(text).digest("hex"); }
async function checkCreateTarget(root: string, id: string, project: boolean): Promise<void> {
  // Match inventory admission without parsing unrelated skills. Malformed candidate
  // directories also consume discovery capacity. Never adopt an existing entry.
  try { await checkedRoot(root); }
  catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") return; throw error; }
  let entries = 0, candidates = 0;
  for await (const entry of await opendir(root)) {
    if (entry.name === id) throw new AuthoringError("Skill directory already exists; create never replaces it.");
    if (entry.isDirectory() && isSafeSkillId(entry.name)) candidates++;
    if (++entries >= (project ? DEFAULT_MAX_PROJECT_SKILL_ENTRIES : 256) || candidates >= (project ? DEFAULT_MAX_PROJECT_SKILLS : 100)) {
      throw new AuthoringError("Skill limit reached.");
    }
  }
}
function quote(text: string): string {
  // Render the complete reviewed document, including trailing bytes, without terminal control sequences.
  return JSON.stringify(text).replace(/[^\x20-\x7e]/g, c => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`);
}

export async function runSkillAuthoringCommand(input: { command: SkillAuthoringCommand; directory: string; workspace: string;
  write: (s: string) => void; signal?: AbortSignal }): Promise<void> {
  const { command: c, write } = input;
  try {
    input.signal?.throwIfAborted();
    const workspace = await realpath(input.workspace);
    const rootForScope = () => c.scope === "user" ? input.directory : getProjectSkillsDirectory(workspace);
    const root = await rootForScope(), manager = new SkillManager(root);
    const inspect = async (document: string) => {
      if (redactStoredText(document) !== document) throw new AuthoringError("Credential-like skill content refused; nothing was displayed or saved.");
      try { await manager.validate(c.id, document); }
      catch { throw new AuthoringError("Invalid SKILL.md. Use name and description front matter followed by a nonempty, bounded Markdown body."); }
      return { document, digest: sha256(document) };
    };
    const draft = c.file ? await inspect(await boundedDocument(workspace, c.file, true)) : undefined;
    const current = c.action === "create" || (c.action === "validate" && draft) ? undefined
      : await inspect(await boundedDocument(root, join(c.id, "SKILL.md"), c.scope === "project"));
    if (c.action === "create") await checkCreateTarget(root, c.id, c.scope === "project");
    if ((c.expected && c.expected !== current?.digest) || (c.save && c.save !== draft?.digest)) throw new AuthoringError("Digest mismatch; preview the current revisions again.");
    write(`Preview: ${c.action} ${c.scope.toUpperCase()} ${c.id}\n`);
    if (current) write(`Installed SHA-256: ${current.digest}\nInstalled SKILL.md (JSON string): ${quote(current.document)}\n`);
    if (draft) write(`Draft SHA-256: ${draft.digest}\nManual draft SKILL.md (JSON string): ${quote(draft.document)}\n`);
    if (!c.save && !c.confirm) {
      if (c.action === "validate") write("Valid. No changes.\n");
      else write(`No changes. To ${c.action}, repeat with ${current ? `--expected-digest ${current.digest} ` : ""}${draft ? `--save ${draft.digest}` : "--confirm"}.\n`);
      return;
    }
    if (await rootForScope() !== root) throw rejected();
    input.signal?.throwIfAborted();
    switch (c.action) {
      case "create": await manager.create(c.id, draft!.document); break;
      case "edit": await manager.edit(c.id, draft!.document, c.expected!); break;
      case "archive": await manager.archive(c.id, c.expected!); break;
      case "delete": await manager.delete(c.id, c.expected!); break;
      default: throw rejected();
    }
    write(`Skill ${c.action} committed. Session selection was not changed.\n`);
    if (draft) write(`Select separately: dragons skills activate ${c.id}${c.scope === "project" ? " project" : ""} --session <id>\n`);
  } catch (error) {
    if (error instanceof AuthoringError || error instanceof StoreMutationBusyError) throw error;
    throw rejected(); // Node filesystem errors contain untrusted names and host paths.
  }
}
