import { createHash } from "node:crypto";
import { dirname } from "node:path";
import { readProjectSkill, readSkillDocument } from "../skills.js";
import { redactStoredText } from "../runtime-redaction.js";
import { listSkillLearningInventory } from "../skill-learning-inventory.js";
import { SkillManager } from "../skill-management.js";
import { createSkillLearningService } from "../skill-learning.js";
import { SkillLearningContractError, type SkillLearningPin, type SkillLearningStatus, type SkillLearningSuggestion, type SkillLearningTarget } from "../skill-learning-contracts.js";
import { terminalText } from "../tui/screen.js";

export const LEARNING_HELP = "skills learning status|usage|suggestions|enable|disable|reset; review|dismiss|archive <suggestion-key>. Mutations preview and require exact yes. In a non-TTY chat, metadata mutations require --yes --expected <generation>:<snapshot> from the same host/session. Archive requires a TTY. Plain one-shot prompts have no saved skill context and produce no observation.";
export function createTerminalLearning(configPath: string, directory: string, workspace: string) {
  const manager = new SkillManager(directory);
  return createSkillLearningService({ profileDirectory: dirname(configPath), workspaceDirectory: workspace,
    inventory: () => listSkillLearningInventory(directory, workspace),
    archiveUserSkill: manager.archive.bind(manager),
  });
}
export type TerminalLearning = ReturnType<typeof createTerminalLearning>;
type Action = "status" | "usage" | "suggestions" | "enable" | "disable" | "reset" | "dismiss" | "review" | "archive";
export type LearningCommand = { kind: "skills-learning"; action: Action; key?: string; expected?: SkillLearningPin };
export function parseLearningCommand(args: readonly string[]): LearningCommand {
  const [action, ...rest] = args;
  if (action === "status" || action === "usage" || action === "suggestions") {
    if (!rest.length) return { kind: "skills-learning", action };
  } else if (action === "enable" || action === "disable" || action === "reset" || action === "dismiss" || action === "review" || action === "archive") {
    const keyed = action === "dismiss" || action === "review" || action === "archive";
    const key = keyed ? rest.shift() : undefined;
    if (keyed && (!key || !/^[a-f0-9]{64}$/.test(key))) throw new SkillLearningContractError();
    if (!rest.length) return { kind: "skills-learning", action, key };
    if (action !== "review" && action !== "archive" && rest.length === 3 && rest[0] === "--yes" && rest[1] === "--expected") {
      const match = /^([a-f0-9-]{36}):([a-f0-9-]{36})$/.exec(rest[2]!);
      if (match) return { kind: "skills-learning", action, key, expected: { generation: match[1]!, snapshot: match[2]! } };
    }
  }
  throw new SkillLearningContractError();
}
const describe = (t: SkillLearningTarget) => `${t.scope} ${t.id} workspace=${t.workspace ?? "profile"} sha256=${t.digest}`;
function statusText(s: SkillLearningStatus): string {
  return `Learning ${s.enabled ? "enabled" : "disabled"}; state=${s.state}; known dropped (this host)=${s.dropped}; last error=${s.lastError ?? "none"}.\nEvidence: included in committed run context, not successful use. Coverage is bounded (${s.retentionDays} days).\nSnapshot: ${s.pin.generation}:${s.pin.snapshot}\n`;
}
export async function runLearningCommand(input: {
  service: TerminalLearning; command: LearningCommand; directory: string; workspace: string; sessionId?: string;
  write(text: string): void; interactive?: boolean; confirm?: () => Promise<boolean>; signal?: AbortSignal; guard?: () => Promise<void>;
}): Promise<void> {
  const { service, command, signal, write } = input;
  const guard = async () => { if (signal?.aborted) throw new SkillLearningContractError("CANCELLED"); await input.guard?.(); if (signal?.aborted) throw new SkillLearningContractError("CANCELLED"); };
  await guard();
  const { action } = command;
  const preview = await service.request({ action: action === "usage" ? "usage" : ["suggestions", "review", "dismiss", "archive"].includes(action) ? "suggestions" : "status" }, signal);
  if (!preview.ok) throw new SkillLearningContractError(preview.code);
  await guard();
  write(statusText(preview.status));
  if (action === "status") return;
  if (preview.action === "usage") {
    if (!preview.entries.length) write("No observations in the retained window.\n");
    for (const row of preview.entries) write(`${describe(row.target)} ${row.revisionState}: ${row.count} included in committed run context; first=${row.firstIncludedAt} last=${row.lastIncludedAt}\n`);
    return;
  }
  const keyOf = (s: SkillLearningSuggestion) => createHash("sha256").update(JSON.stringify([input.sessionId ?? null, s])).digest("hex");
  const entry = (s: SkillLearningSuggestion) => `${s.kind} (${s.reason}): ${describe(s.target)}${s.other ? ` + ${describe(s.other)}` : ""}; key=${keyOf(s)}\n`;
  let suggestion: SkillLearningSuggestion | undefined;
  if (preview.action === "suggestions") {
    write("No observation is not proof a skill is unused. Suggestions do not edit or activate skills.\n");
    if (action === "suggestions") {
      if (!preview.entries.length) write("No current suggestions.\n");
      for (const s of preview.entries) write(entry(s));
      return;
    }
    suggestion = preview.entries.find(s => keyOf(s) === command.key);
    if (!suggestion) throw new SkillLearningContractError("CONFLICT");
    write(entry(suggestion));
    if (action === "archive" && (suggestion.kind !== "archive" || suggestion.target.scope !== "USER")) throw new SkillLearningContractError("UNAVAILABLE");
    if (action === "review" || action === "archive") {
      for (const t of [suggestion.target, ...(suggestion.other ? [suggestion.other] : [])]) {
        if (t.scope === "USER") {
          const { skill, document } = await readSkillDocument(input.directory, t.id);
          if (skill.digest !== t.digest) throw new SkillLearningContractError("CONFLICT");
          if (redactStoredText(document) !== document) throw new SkillLearningContractError("UNAVAILABLE");
          // Printable ASCII JSON preserves every UTF-16 code unit without executing terminal controls.
          const quoted = JSON.stringify(document).replace(/[^\x20-\x7e]/g, c => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`);
          await guard();
          write(`Advisory document: ${describe(t)}\nSKILL.md (JSON string):\n${quoted}\nEnd of document.\n`);
        } else {
          const skill = await readProjectSkill(input.workspace, t.id);
          if (skill.digest !== t.digest) throw new SkillLearningContractError("CONFLICT");
          await guard();
          // Preserve line boundaries for redaction before terminal control cleanup.
          const display = terminalText(`${skill.name}\n${skill.description}\n\n${skill.body}`.replace(/\r\n?|[\v\f]/g, "\n"));
          write(`Advisory document: ${describe(t)}\n${redactStoredText(display)}\nEnd of document.\n`);
        }
      }
      if (action === "review") {
        write("Read-only review; no edit, merge or archive performed.\nTo preview a manual revision: dragons skills edit <user|project> <id> --file <workspace-relative-draft>\nTo save as a new skill instead: dragons skills create <user|project> <new-id> --file <workspace-relative-draft>\n");
        return;
      }
    }
  }
  if (action !== "enable" && action !== "disable" && action !== "reset" && action !== "dismiss" && action !== "archive") throw new SkillLearningContractError();
  write(`Preview: ${action === "reset" ? "reset retained evidence and turn learning off" : action === "dismiss" ? "dismiss this exact suggestion (metadata only)" : action === "archive" ? "archive this exact USER revision" : `${action} profile learning`}.\n`);
  if (input.interactive) {
    write("Type exact yes to confirm.\n");
    if (!await input.confirm?.()) throw new SkillLearningContractError("CANCELLED");
  } else if (!command.expected || action === "archive") throw new SkillLearningContractError("CONFIRMATION_REQUIRED");
  await guard();
  const result = await service.request({ action, expected: command.expected ?? preview.status.pin, confirmed: true,
    ...(action === "archive" || action === "dismiss" ? { suggestion } : {}) }, signal, guard);
  if (!result.ok) throw new SkillLearningContractError(result.code);
  write(`Learning ${action} committed.\n`);
}
