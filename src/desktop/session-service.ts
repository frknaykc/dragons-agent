import type { DragonsRuntime } from "../runtime.js";
import { isSafeSessionTitle, sessionDisplayTitle } from "../session-title.js";
import { createChatPrefixService, messagePresentation, type ChatPrefixAuthority, type ChatPrefixService } from "./chat-prefix-service.js";
import type { SnapshotPublicationHooks } from "../session-snapshot-owner.js";
import { isSessionId, isSessionOrganization, type DragonsSession, type SessionStore } from "../session-store.js";
import { createDesktopWorkspaceBrowser } from "./workspace-browser.js";
import { RuntimeTextRedactor, redactStoredText } from "../runtime-redaction.js";
import { validateSessionSnapshotHistory } from "../session-snapshot-contracts.js";
import { formatSessionSnapshotContext } from "../session-snapshot-context.js";
import { validateDesktopSnapshotDisplay, DESKTOP_TRANSCRIPT_MAX_RESULT_BYTES, type DesktopSnapshotDisplay } from "../session-snapshot-display-contracts.js";
import { activateProjectSkill, activateSkill, DEFAULT_MAX_PROJECT_SKILL_FILE_BYTES, DEFAULT_MAX_SKILL_BODY_CHARS, deactivateSkill, isSafeSkillId, type SkillScope } from "../skills.js";

function publicText(text: string, limit: number, multiline = false): string {
  const redactor = new RuntimeTextRedactor();
  return (redactor.push(text.slice(0, limit)) + redactor.finish()).replace(multiline ? /[\u0000-\u0008\u000b-\u001f\u007f]/g : /[\p{C}]/gu, " ").slice(0, limit);
}

/** Rebuild only public historical data, never persisted or used as authority. */
function snapshotDisplay(session: DragonsSession, targetId: string): DesktopSnapshotDisplay {
  if (!Object.hasOwn(session, "snapshotHistory")) return validateDesktopSnapshotDisplay({ version: 1, targetId, history: { state: "absent" } }, targetId);
  const original = validateSessionSnapshotHistory(session.snapshotHistory);
  // Complete row first: no sliced credential prefixes or trimming to hide expansion.
  const messages = original.messages.map(row => ({ role: row.role, content: redactStoredText(row.content)
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\uD800-\uDFFF\u202a-\u202e\u2066-\u2069]/gu, " ") }));
  const redacted = validateSessionSnapshotHistory({ ...original, messages });
  const formatted = formatSessionSnapshotContext(redacted, 0);
  return validateDesktopSnapshotDisplay({ version: 1, targetId, history: {
    state: "present", sourceId: original.sourceId, capturedAt: original.capturedAt, sourceUpdatedAt: original.sourceUpdatedAt,
    text: formatted.text, displayAdjusted: messages.some((row, index) => row.content !== original.messages[index]!.content),
    sourceOmissions: { omittedMessages: original.omittedMessages, truncatedMessages: original.truncatedMessages, omittedTextBytes: original.omittedTextBytes },
    formatOmissions: { omittedMessages: formatted.omittedMessages, truncatedMessages: formatted.truncatedMessages, omittedTextChars: formatted.omittedTextChars },
  } }, targetId);
}

/** Workspace-bound transcript and metadata views; provider continuation never crosses IPC. */
export function createDesktopSessionService(options: { sessions: SessionStore; runtime: DragonsRuntime; workingDirectory: string; skillsDirectory?: string;
  profileDirectory?: string; prefixPublication?: SnapshotPublicationHooks }) {
  let closed = false;
  const readEpoch = {};
  const assertOpen = () => { if (closed) throw new Error("Session service closed."); };
  async function owned(id: string): Promise<DragonsSession> {
    assertOpen();
    const session = await options.sessions.load(id);
    assertOpen();
    if (!isSessionId(id) || !session || session.id !== id || session.workingDirectory !== options.workingDirectory) throw new Error("Session unavailable.");
    return session;
  }
  return {
    /** Trusted host-only read lifetime, never a renderer authority token. */
    readIdentity(): object | undefined { return closed ? undefined : readEpoch; },
    async list() {
      assertOpen();
      const snapshot = options.sessions.searchSnapshot ? await options.sessions.searchSnapshot(options.workingDirectory) : { sessions: await options.sessions.list() };
      assertOpen();
      return snapshot.sessions.filter((session) => session.workingDirectory === options.workingDirectory)
        .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).slice(0, 100)
        .map((session) => ({ id: session.id, provider: session.provider, model: publicText(session.model, 256), updatedAt: session.updatedAt,
          title: sessionDisplayTitle(session),
          tags: session.desktop?.tags ?? [],
          ...(session.desktop?.organization ? { organization: structuredClone(session.desktop.organization) } : {}),
        }));
    },
    prefix(authority: ChatPrefixAuthority) {
      return createChatPrefixService({ store: options.sessions, workspace: options.workingDirectory, profileDirectory: options.profileDirectory,
        authority, publication: options.prefixPublication, open: () => !closed });
    },
    async transcript(id: string, prefix?: ChatPrefixService) {
      try {
        let projection: Awaited<ReturnType<ChatPrefixService["inspect"]>> | undefined;
        try { projection = await prefix?.inspect(id); } catch { /* Browsing remains available without prefix authority. */ }
        const session = projection?.session ?? await owned(id);
        let remaining = 96_000;
        const retained = session.messages.slice(-80);
        const messages = retained.reverse().map((message, index) => {
          const content = publicText(message.content, Math.min(16_000, remaining), true);
          remaining -= content.length;
          return { ...(message.id ? { id: message.id } : {}), role: message.role, content, createdAt: message.createdAt,
            ...(projection?.metadata[retained.length - 1 - index] ?? { presentation: messagePresentation(message) }) };
        }).filter((message) => message.content).reverse();
        const result = { messages, truncated: messages.length !== session.messages.length || session.messages.some((message) => message.content.length > 16_000),
          skills: (session.skills ?? []).slice(0, 32).map(({ id: skillId, scope }) => ({ id: skillId, scope: scope ?? "USER" })),
          plan: { version: 1, tasks: (session.plan?.tasks ?? []).slice(0, 100).map(({ id: taskId, title, status }) => ({ id: taskId, title: publicText(title, 200), status })) },
          snapshotDisplay: snapshotDisplay(session, id),
        };
        if (Buffer.byteLength(JSON.stringify(result), "utf8") > DESKTOP_TRANSCRIPT_MAX_RESULT_BYTES) throw new Error("Transcript too large.");
        assertOpen();
        return result;
      } catch { throw new Error("Session transcript unavailable."); }
    },
    async skill(id: string, skillId: string, scope: SkillScope, action: "activate" | "deactivate") {
      assertOpen();
      if (!isSafeSkillId(skillId) || (scope !== "USER" && scope !== "PROJECT") || (action !== "activate" && action !== "deactivate")) throw new Error("Invalid skill selection.");
      if (!options.sessions.acquireExecution || !options.sessions.mutate) throw new Error("Atomic session store required.");
      const release = await options.sessions.acquireExecution(id);
      try {
        await owned(id);
        await options.sessions.mutate(id, async (session) => {
          assertOpen();
          if (session.workingDirectory !== options.workingDirectory) throw new Error("Session unavailable.");
          if (scope === "USER" && !options.skillsDirectory) throw new Error("User skills unavailable.");
          const skills = action === "deactivate" ? deactivateSkill(session.skills ?? [], skillId, scope)
            : scope === "PROJECT" ? await activateProjectSkill(options.workingDirectory, session.skills ?? [], skillId)
              : await activateSkill(options.skillsDirectory!, session.skills ?? [], skillId, {
                maximumFileBytes: DEFAULT_MAX_PROJECT_SKILL_FILE_BYTES, maximumBodyCharacters: DEFAULT_MAX_SKILL_BODY_CHARS,
              });
          assertOpen();
          if (skills.length > 32) throw new Error("At most 32 session skills are supported.");
          return { ...session, skills, updatedAt: new Date().toISOString() };
        });
        assertOpen();
        return true;
      } finally { await release(); }
    },
    async metadata(id: string, title: string, tags: string[]) {
      await owned(id);
      // This existing rename command is manual-only. Blank input is not a reset.
      if (!options.sessions.mutate || !isSafeSessionTitle(title) || tags.length > 8
        || tags.some((tag) => !/^[\p{L}\p{N}_-]{1,24}$/u.test(tag))) throw new Error("Invalid session metadata.");
      const savedTags = [...new Set(tags)];
      return options.sessions.mutate(id, (session) => {
        assertOpen();
        if (session.workingDirectory !== options.workingDirectory) throw new Error("Session unavailable.");
        return { ...session, desktop: { ...session.desktop, title, titleProvenance: { kind: "manual" }, tags: savedTags } };
      }).then((saved) => { if (!saved) throw new Error("Session unavailable."); return true; });
    },
    async organize(id: string, input: unknown) {
      assertOpen();
      if (!isSessionOrganization(input) || !options.sessions.mutate || !options.sessions.acquireExecution) throw new Error("Invalid session organization.");
      const change = structuredClone(input);
      const release = await options.sessions.acquireExecution(id);
      try {
        await owned(id);
        // Use the existing Files boundary: lexical checks alone cannot contain symlinks.
        if (change.project) await createDesktopWorkspaceBrowser(options.workingDirectory).list(change.project.folder);
        const saved = await options.sessions.mutate(id, (session) => {
          assertOpen();
          if (session.workingDirectory !== options.workingDirectory) throw new Error("Session unavailable.");
          return { ...session, desktop: { title: "", tags: [], ...session.desktop,
            organization: { ...session.desktop?.organization, ...change } } };
        }, Object.hasOwn(change,"project"));
        if (!saved) throw new Error("Session unavailable.");
        return true;
      } finally { await release(); }
    },
    async remove(id: string) {
      await owned(id);
      if (!options.sessions.removeOwned) throw new Error("Atomic session store required.");
      assertOpen();
      return options.sessions.removeOwned(id, options.workingDirectory);
    },
    async branch(id: string) {
      assertOpen();
      if (!options.sessions.acquireExecution || !options.sessions.mutate) throw new Error("Atomic session store required.");
      const release = await options.sessions.acquireExecution(id);
      try {
        const source = await owned(id);
        // Source projection checks complete text before this presentation-only cap.
        const clippedTitle = `Branch · ${sessionDisplayTitle(source)}`.slice(0, 100)
          .replace(/[\uD800-\uDBFF]$/u, "").trimEnd();
        const title = isSafeSessionTitle(clippedTitle) ? clippedTitle : `Branch · Session ${source.id.slice(0, 8)}`;
        const fresh = await options.runtime.createSession({ provider: source.provider, model: source.model });
        try {
          assertOpen();
          await options.sessions.mutate(fresh.id, (target) => {
            assertOpen();
            if (target.messages.length || target.continuation || target.workingDirectory !== options.workingDirectory) throw new Error("Branch target changed.");
            // Full-history branch only: copying an arbitrary earlier message would mismatch continuation state.
            return { ...structuredClone(source), id: target.id, createdAt: target.createdAt, updatedAt: target.updatedAt,
              ...(source.plan ? { plan: { version: 1 as const, tasks: source.plan.tasks.map(({ claimToken: _claim, ...task }) => ({ ...structuredClone(task), status: task.status === "IN_PROGRESS" ? "TODO" as const : task.status })) } } : {}),
              desktop: { title, titleProvenance: { kind: "manual" }, tags: [...(source.desktop?.tags ?? [])] } };
          });
          assertOpen();
          return await options.runtime.resumeSession(fresh.id);
        } catch (error) { await options.sessions.delete(fresh.id); throw error; }
      } finally { await release(); }
    },
    close() { closed = true; },
  };
}
