import { createHash } from "node:crypto";
import { constants } from "node:fs";
import { open } from "node:fs/promises";
import { join } from "node:path";
import { memoryRevision, type DragonsMemory, type MemoryScope, type MemoryStore } from "../memory.js";
import { SkillManager } from "../skill-management.js";
import { decodeSkillDocument, getProjectSkillsDirectory, isSafeSkillId, listProjectSkills, listSkills, readProjectSkill, readSkill, type Skill } from "../skills.js";
import { redactStoredText } from "../runtime-redaction.js";

export type KnowledgeKind = "memory" | "skill";
export type KnowledgeScope = "USER" | "PROJECT";
export type DesktopKnowledgeCommand =
  | { type: "knowledge_list"; kind: KnowledgeKind }
  | { type: "knowledge_read"; kind: KnowledgeKind; scope: KnowledgeScope; id: string }
  | { type: "knowledge_create"; kind: KnowledgeKind; scope: KnowledgeScope; id: string; content: string }
  | { type: "knowledge_edit"; kind: KnowledgeKind; scope: KnowledgeScope; id: string; content: string; revision: string }
  | { type: "knowledge_remove"; kind: KnowledgeKind; scope: KnowledgeScope; id: string; revision: string };
export type KnowledgeCard = {
  id: string; kind: KnowledgeKind; scope: KnowledgeScope; title: string; preview: string;
  source?: string; createdAt?: string; expiresAt?: string;
  /** Redacted full memory body for bounded local search; never raw storage metadata. */
  searchText?: string;
};
export type KnowledgeDocument = KnowledgeCard & {
  content: string; revision: string; redacted: boolean; modifiedAt?: string;
};
export type KnowledgeListing = { items: KnowledgeCard[]; truncated: boolean };
export type KnowledgeResult = KnowledgeListing | KnowledgeDocument | { removed: true };


function redact(value: string): string {
  return redactStoredText(value).slice(0, 32_768);
}
function safeContent(value: string, maximum: number): void {
  if (!value.trim() || value.length > maximum || Buffer.byteLength(value, "utf8") > 16_384
    || redact(value) !== value) {
    throw new Error("Invalid knowledge content.");
  }
}

function memoryDocument(memory: DragonsMemory): KnowledgeDocument {
  const content = redact(memory.body);
  return { id: memory.id, kind: "memory", scope: memory.scope.kind, title: content.slice(0, 80), preview: content.slice(0, 240),
    content, searchText: content.slice(0, 4000), revision: memoryRevision(memory), redacted: content !== memory.body,
    createdAt: memory.createdAt, ...(memory.expiresAt ? { expiresAt: memory.expiresAt } : {}),
    ...(memory.provenance ? { source: memory.provenance } : {}) };
}
function skillCard(skill: Skill): KnowledgeCard {
  return { id: skill.id, kind: "skill", scope: skill.scope, title: redact(skill.name), preview: redact(skill.description).slice(0, 300),
    source: skill.scope === "PROJECT" ? `.dragons/skills/${skill.id}/SKILL.md` : `skills/${skill.id}/SKILL.md` };
}
function card(document: KnowledgeDocument): KnowledgeCard {
  const { content: _content, revision: _revision, redacted: _redacted, modifiedAt: _modified, ...summary } = document;
  return summary;
}

/** Profile/workspace roots are fixed by the trusted host; renderer paths never enter this service.
 * A request owns the service until settled. Closing stops new admissions and drains admitted work.
 * Reads never create directories, update records, expire memories or activate skills.
 */
export function createDesktopKnowledgeService(options: {
  memories: MemoryStore; projectScope: Extract<MemoryScope, { kind: "PROJECT" }>;
  skillsDirectory: string; workingDirectory: string;
}) {
  let closed = false;
  let active: Promise<KnowledgeResult> | undefined;
  const guard = (): void => { if (closed) throw new Error("Knowledge service is closed."); };
  const scopeFor = (scope: KnowledgeScope): MemoryScope => scope === "USER" ? { kind: "USER" } : options.projectScope;
  async function skillRoot(scope: KnowledgeScope): Promise<string> {
    return scope === "USER" ? options.skillsDirectory : getProjectSkillsDirectory(options.workingDirectory);
  }
  async function read(kind: KnowledgeKind, scope: KnowledgeScope, id: string): Promise<KnowledgeDocument> {
    if (kind === "memory") {
      const memory = await options.memories.get(id, scopeFor(scope));
      if (!memory) throw new Error("Memory not found.");
      return memoryDocument(memory);
    }
    const root = await skillRoot(scope);
    const skill = scope === "PROJECT" ? await readProjectSkill(options.workingDirectory, id)
      : await readSkill(root, id, { maximumFileBytes: 16_384, maximumBodyCharacters: 12_000 });
    const handle = await open(join(root, id, "SKILL.md"), constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
    try {
      const before = await handle.stat();
      if (!before.isFile() || before.nlink !== 1 || before.size > 16_384) throw new Error("Invalid skill file.");
      // A bounded read, including a sentinel byte, also rejects files growing during inspection.
      const bytes = Buffer.alloc(16_385);
      const { bytesRead } = await handle.read(bytes, 0, bytes.length, 0);
      const after = await handle.stat();
      const document = bytes.subarray(0, bytesRead);
      if (bytesRead !== before.size || after.size !== before.size || after.mtimeMs !== before.mtimeMs || createHash("sha256").update(document).digest("hex") !== skill.digest) throw new Error("Skill changed during inspection.");
      const raw = decodeSkillDocument(document);
      const content = redact(raw);
      return { ...skillCard(skill), content, revision: skill.digest, redacted: content !== raw, modifiedAt: before.mtime.toISOString() };
    } finally { await handle.close(); }
  }
  async function run(command: DesktopKnowledgeCommand): Promise<KnowledgeResult> {
    guard();
    if (!["knowledge_list", "knowledge_read", "knowledge_create", "knowledge_edit", "knowledge_remove"].includes(command.type)) throw new Error("Invalid knowledge command.");
    if (command.kind !== "memory" && command.kind !== "skill") throw new Error("Invalid kind.");
    if (command.type === "knowledge_list") {
      let items: KnowledgeCard[];
      if (command.kind === "memory") {
        const [user, project] = await Promise.all([options.memories.list({ kind: "USER" }), options.memories.list(options.projectScope)]);
        items = [...user, ...project].map((memory) => card(memoryDocument(memory)));
      } else {
        const [user, project] = await Promise.all([
          listSkills(options.skillsDirectory, { scope: "USER", maximumSkills: 100, maximumEntries: 256, maximumFileBytes: 16_384, maximumBodyCharacters: 12_000 }),
          listProjectSkills(options.workingDirectory),
        ]);
        items = [...user, ...project].map(skillCard);
      }
      guard();
      return { items: items.slice(0, 100), truncated: items.length > 100 };
    }
    if (command.scope !== "USER" && command.scope !== "PROJECT") throw new Error("Invalid scope.");
    if (command.kind === "skill" ? !isSafeSkillId(command.id)
      : command.type === "knowledge_create" ? command.id !== "" : !/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,127}$/.test(command.id)) throw new Error("Invalid ID.");
    if (command.type === "knowledge_read") { const result = await read(command.kind, command.scope, command.id); guard(); return result; }
    if (command.type === "knowledge_create" || command.type === "knowledge_edit") safeContent(command.content, command.kind === "memory" ? 4000 : 16_384);
    if (command.type !== "knowledge_create") {
      const current = await read(command.kind, command.scope, command.id);
      if (!/^[a-f0-9]{64}$/.test(command.revision) || current.revision !== command.revision) throw new Error("Knowledge changed since inspection.");
      if (command.type === "knowledge_edit" && current.redacted) throw new Error("Redacted content cannot be edited.");
    }
    guard();
    let id = command.id;
    if (command.kind === "memory") {
      const scope = scopeFor(command.scope);
      if (command.type === "knowledge_create") id = (await options.memories.add({ body: command.content, scope })).id;
      else if (command.type === "knowledge_edit") {
        if (!await options.memories.update(id, { body: command.content }, scope, command.revision)) throw new Error("Memory no longer exists.");
      } else if (!await options.memories.delete(id, scope, command.revision)) throw new Error("Memory no longer exists.");
    } else {
      // SkillManager accepts a host-owned root; project roots additionally pass workspace containment checks.
      const root = await skillRoot(command.scope);
      if (command.type === "knowledge_create") {
        const maximum = command.scope === "USER" ? 100 : 32;
        const existing = await listSkills(root, { maximumSkills: maximum, maximumEntries: 256,
          maximumFileBytes: 16_384, maximumBodyCharacters: 12_000 });
        if (existing.length >= maximum) throw new Error("Skill limit reached.");
      }
      const manager = new SkillManager(root);
      guard();
      if (command.type === "knowledge_create") await manager.create(id, command.content);
      else if (command.type === "knowledge_edit") await manager.edit(id, command.content, command.revision);
      else await manager.delete(id, command.revision);
    }
    guard();
    if (command.type === "knowledge_remove") return { removed: true };
    const result = await read(command.kind, command.scope, id);
    guard();
    return result;
  }
  return {
    request(command: DesktopKnowledgeCommand): Promise<KnowledgeResult> {
      if (closed || active) return Promise.reject(new Error(closed ? "Knowledge service is closed." : "Knowledge service is busy."));
      const pending = run(command);
      active = pending;
      void pending.then(() => { if (active === pending) active = undefined; }, () => { if (active === pending) active = undefined; });
      return pending;
    },
    async close(): Promise<void> { closed = true; await active?.then(() => {}, () => {}); },
  };
}
