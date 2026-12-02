import { atom } from "nanostores";
import { CHAT_OPERATION_MAX_RETAINED, CHAT_OPERATION_MAX_RETAINED_BYTES, validateChatOperationProjection, validateChatMessagePresentation,
  validateChatPrefixBranchResult, validateChatPrefixPreview, type ChatPrefixPreview, type ChatMessagePresentation, type ChatOperationProjection } from "../../src/chat-presentation-contracts.js";

export type ChatMessage = Readonly<{ id: string; role: "user" | "assistant"; text: string; presentation?: ChatMessagePresentation; prefixPreview?: ChatPrefixPreview }>;
export type Activity = Readonly<{ busy: boolean; stopped: boolean }>;
export type ToolActivity = Readonly<{
  id: string; runId: string; operationId?: string; toolName: string; operation?: "READ" | "WRITE" | "EXECUTE";
  phase: "authorization_requested" | "authorization_completed" | "started" | "completed";
  allowed?: boolean; ok?: boolean; output: string; mutationWarning?: string;
  patch?: ChatOperationProjection; patchEvicted?: true;
  truncated: boolean; interrupted: boolean;
}>;
export type ReportedUsage = Readonly<{ inputTokens?: number; outputTokens?: number; totalTokens?: number }>;
export type RunActivity = Readonly<{ id: string; state: "running" | "completed" | "failed" | "cancelled"; truncated: boolean }>;
const record = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value);
const identifier = (value: unknown): value is string => typeof value === "string" && value.length > 0 && value.length <= 128 && !/[\p{C}]/u.test(value);
const operationPhases = ["authorization_requested", "authorization_completed", "started", "completed"] as const;
const operationUuid = (value: unknown): value is string => typeof value === "string" && value.length === 36 && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(value);
// Control bytes are never interpreted as terminal escape sequences, links or markup.
const outputText = (value: string) => value.replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, "").replace(/[\x00-\x08\x0b-\x1f\x7f\u202a-\u202e\u2066-\u2069]/g, "");
export type SessionOrganization = {
  pinned?: boolean;
  color?: "default" | "red" | "orange" | "green" | "blue" | "violet";
  icon?: "chat" | "code" | "book" | "star" | "folder";
  project?: { name: string; folder: string } | null;
};
function organizationView(value: unknown): SessionOrganization | undefined {
  if (!record(value)) return undefined;
  const result: SessionOrganization = {};
  if (typeof value.pinned === "boolean") result.pinned = value.pinned;
  if (["default", "red", "orange", "green", "blue", "violet"].includes(value.color as string)) result.color = value.color as SessionOrganization["color"];
  if (["chat", "code", "book", "star", "folder"].includes(value.icon as string)) result.icon = value.icon as SessionOrganization["icon"];
  const project = value.project;
  if (record(project) && typeof project.name === "string" && project.name.length > 0 && project.name.length <= 64 && !/[\p{C}]/u.test(project.name)
    && typeof project.folder === "string" && project.folder.length <= 512 && !/[\p{C}\\:]/u.test(project.folder)
    && (!project.folder || project.folder.split("/").every((part) => part.length > 0 && !part.startsWith(".")))) {
    result.project = { name: project.name, folder: project.folder };
  }
  return result;
}
export type SavedSession = Readonly<{ id: string; provider: string; updatedAt: string; title?: string; model?: string; tags?: readonly string[]; organization?: SessionOrganization }>;
export type ProfileList = Readonly<{ current: string; names: readonly string[] }>;
export type LibraryAttachment = Readonly<{ id: string; path: string; bytes: number; mime: string }>;
export type LibraryPreview = Readonly<{
  id: string; status: "loading" | "ready" | "unavailable";
  text?: string; image?: string; canContext?: boolean; contextAdded?: boolean;
}>;
const paneNames = ["board", "tools", "files", "git", "branch", "sessions", "profiles", "tasks", "mcp", "providers", "skills", "plugins", "automation", "memory", "extensions", "library", "layout", "new-profile", "bots", "context", "terminal", "statistics"];
/** Existing knowledge editor owns its draft; Tools navigation cannot discard it. */
export const toolsKnowledgeDraft = atom(false);

/** Bounded, ephemeral view data only. Runtime/session/approval ownership stays in the controller/host. */
export function createPresentation() {
  const messages = atom<readonly ChatMessage[]>([]);
  const activity = atom<Activity>({ busy: false, stopped: false });
  const sessions = atom<readonly SavedSession[]>([]);
  const sessionsState = atom<"loading" | "ready" | "unavailable">("loading");
  const pinned = atom<readonly string[]>([]);
  const currentSession = atom<string | null>(null);
  // Presentation correlation only, never host authority. IDs can repeat across attachments.
  const sessionLifecycle = atom(0);
  const sessionModel = atom<string | null>(null);
  const pane = atom<string | null>(null);
  const profiles = atom<ProfileList | null>(null);
  const attachments = atom<readonly LibraryAttachment[]>([]);
  const libraryPreview = atom<LibraryPreview | null>(null);
  let sequence = 0;
  let generation = 0;
  const tools = atom<readonly ToolActivity[]>([]);
  const usage = atom<ReportedUsage | null>(null);
  const run = atom<RunActivity | null>(null);
  const retiredRuns = new Set<string>();
  let operationLifecycle: string | undefined;
  const patchBytes = new WeakMap<ChatOperationProjection, number>();
  const encoder = new TextEncoder();
  function retireRun() {
    const id = run.get()?.id;
    if (id) retiredRuns.add(id);
    if (retiredRuns.size > 80) retiredRuns.delete(retiredRuns.values().next().value!);
  }
  function clearConversation() {
    operationLifecycle = undefined;
    sessionLifecycle.set(sessionLifecycle.get() + 1);
    generation++; retireRun(); messages.set([]); tools.set([]); usage.set(null); run.set(null);
    attachments.set([]); libraryPreview.set(null);
  }
  return {
    messages, tools, usage, run, attachments, libraryPreview,
    // Called only after the controller accepts a current-session attach_file event.
    // Metadata grants no read authority: actions still go through its mounted card.
    attachment(value: unknown) {
      if (activity.get().stopped || !currentSession.get() || !record(value)
        || !identifier(value.id) || !/^attachment-[0-9]+$/.test(value.id)
        || typeof value.path !== "string" || !value.path || value.path.length > 512
        || /[\p{C}\\:]/u.test(value.path) || value.path.includes("[REDACTED]")
        || value.path.split("/").some((part) => !part || part === "." || part === "..")
        || typeof value.bytes !== "number" || !Number.isSafeInteger(value.bytes) || value.bytes < 0 || value.bytes > 16 * 1024 * 1024
        || typeof value.mime !== "string" || value.mime.length > 128 || !/^[a-z]+\/[a-z0-9.+-]+$/.test(value.mime)) return;
      const next = [...attachments.get().filter((item) => item.id !== value.id).slice(-19),
        { id: value.id, path: value.path, bytes: value.bytes, mime: value.mime }];
      attachments.set(next);
      if (!next.some((item) => item.id === libraryPreview.get()?.id)) libraryPreview.set(null);
    },
    attachmentPreview(id: string, value: unknown) {
      if (activity.get().stopped || !attachments.get().some((item) => item.id === id) || !record(value)) return;
      if (value.status === "loading" || value.status === "unavailable") {
        libraryPreview.set({ id, status: value.status }); return;
      }
      if (value.status !== "ready" || (value.text !== undefined && (typeof value.text !== "string" || value.text.length > 2048))
        || (value.image !== undefined && (typeof value.image !== "string" || value.image.length > 349550
          || !/^data:image\/(png|jpeg);base64,[A-Za-z0-9+/]+={0,2}$/.test(value.image)))
        || (value.image !== undefined && value.text !== undefined)) { libraryPreview.set({ id, status: "unavailable" }); return; }
      libraryPreview.set({ id, status: "ready", ...(typeof value.text === "string" ? { text: value.text } : {}),
        ...(typeof value.image === "string" ? { image: value.image } : {}), canContext: value.canContext === true, contextAdded: value.contextAdded === true });
    },
    /** Call once, only after the controller's session/run ownership checks. No host authority. */
    event(value: unknown) {
      if (activity.get().stopped || !record(value) || !identifier(value.runId)
        || !identifier(value.sessionId) || value.sessionId !== currentSession.get()) return;
      const active = run.get();
      if (value.type === "run_started") {
        if (retiredRuns.has(value.runId) || active?.id === value.runId || active?.state === "running") return;
        retireRun();
        operationLifecycle = operationUuid(value.operationLifecycle) ? value.operationLifecycle : undefined;
        run.set({ id: value.runId, state: "running", truncated: false }); usage.set(null);
        return;
      }
      if (!active || active.id !== value.runId || active.state !== "running") return;
      if (value.type === "event_stream_truncated") { run.set({ ...active, truncated: true }); return; }
      if (value.type === "operation_patch") {
        if (!operationLifecycle) return;
        let patch: ChatOperationProjection;
        try { patch = validateChatOperationProjection(value.projection, { sessionId: value.sessionId, lifecycle: operationLifecycle }); }
        catch { return; }
        if (patch.runId !== active.id) return;
        const entries = tools.get();
        const row = entries.find(item => item.runId === active.id && item.operationId === patch.operationId);
        if (!row || row.patch || row.patchEvicted) return;
        patchBytes.set(patch, encoder.encode(JSON.stringify(patch)).length);
        const next = entries.map(item => item === row ? { ...item, patch } : item);
        // Array brackets and separating commas count against the UTF-8 wire budget.
        const retained = next.filter(item => item.patch);
        let bytes = 2 + retained.length - 1 + retained.reduce((sum, item) => sum + patchBytes.get(item.patch!)!, 0);
        for (let i = 0; i < next.length && bytes > CHAT_OPERATION_MAX_RETAINED_BYTES; i++) {
          const item = next[i]!;
          if (!item.patch) continue;
          const { patch: evicted, ...rest } = item;
          bytes -= patchBytes.get(evicted)! + 1;
          next[i] = { ...rest, patchEvicted: true };
        }
        tools.set(next);
        return;
      }
      if (value.type === "tool_activity") {
        const { toolName, operation, operationId, phase, allowed, ok, output, mutationWarning } = value;
        if (!identifier(toolName) || !operationPhases.some(item => item === phase)
          || (operationId !== undefined && !operationUuid(operationId))
          || (operation !== undefined && operation !== "READ" && operation !== "WRITE" && operation !== "EXECUTE")
          || (allowed !== undefined && typeof allowed !== "boolean") || (ok !== undefined && typeof ok !== "boolean")
          || (output !== undefined && typeof output !== "string") || (mutationWarning !== undefined && typeof mutationWarning !== "string")) return;
        const entries = tools.get();
        const last = entries.at(-1);
        // A host-issued ID identifies an operation, not a provider call or its position.
        // Legacy events have no such evidence: only advance an adjacent, still-open row.
        const canAdvance = (entry: ToolActivity) => entry.toolName === toolName && !entry.interrupted
          && (operation === undefined || entry.operation === undefined || entry.operation === operation)
          && operationPhases.indexOf(entry.phase) < operationPhases.indexOf(phase as ToolActivity["phase"]);
        const previous = operationId !== undefined
          ? entries.find(entry => entry.runId === active.id && entry.operationId === operationId)
          : last?.id === `tool-${sequence}` && last.runId === active.id && !last.operationId && canAdvance(last) ? last : undefined;
        if (previous && !canAdvance(previous)) return;
        const text = typeof output === "string" ? outputText(output.slice(-16000)) : previous?.output ?? "";
        const entry: ToolActivity = {
          id: previous?.id ?? `tool-${++sequence}`, runId: active.id, toolName,
          ...(operationId !== undefined ? { operationId } : {}),
          ...(previous?.patch ? { patch: previous.patch } : {}), ...(previous?.patchEvicted ? { patchEvicted: true } : {}),
          ...(operation === undefined ? previous?.operation ? { operation: previous.operation } : {} : { operation }),
          phase: phase as ToolActivity["phase"], output: text,
          ...(allowed === undefined ? previous?.allowed === undefined ? {} : { allowed: previous.allowed } : { allowed }),
          ...(ok === undefined ? {} : { ok }),
          ...(typeof mutationWarning === "string" ? { mutationWarning: outputText(mutationWarning.slice(0, 2000)) } : {}),
          truncated: typeof output === "string" ? output.length > 16000 : previous?.truncated ?? false,
          interrupted: false,
        };
        tools.set(previous ? entries.map(item => item === previous ? entry : item) : [...entries.slice(1 - CHAT_OPERATION_MAX_RETAINED), entry]);
        return;
      }
      if (value.type === "run_completed" || value.type === "run_failed" || value.type === "run_cancelled") {
        const state = value.type === "run_completed" ? "completed" : value.type === "run_failed" ? "failed" : "cancelled";
        run.set({ ...active, state }); retireRun();
        tools.set(tools.get().map((entry) => entry.runId === active.id && entry.phase !== "completed" ? { ...entry, interrupted: true } : entry));
        const reported = value.type === "run_completed" && record(value.result) && record(value.result.usage) ? value.result.usage : null;
        const projected: { inputTokens?: number; outputTokens?: number; totalTokens?: number } = {};
        for (const key of ["inputTokens", "outputTokens", "totalTokens"] as const) {
          const count = reported?.[key];
          if (typeof count === "number" && Number.isSafeInteger(count) && count >= 0) projected[key] = count;
        }
        usage.set(Object.keys(projected).length ? projected : null);
      }
    },
    activity,
    sessions, sessionsState, pinned, currentSession, sessionLifecycle, sessionModel, pane, profiles,
    model(value: unknown) {
      sessionModel.set(!activity.get().stopped && typeof value === "string" && value.length > 0 && value.length <= 256 && !/[\p{C}]/u.test(value) ? value : null);
    },
    profileList(value: unknown) {
      if (activity.get().stopped) return;
      const data = value as Partial<ProfileList> | null;
      const valid = (name: unknown): name is string => typeof name === "string" && /^[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?$/.test(name);
      if (!data || !valid(data.current) || !Array.isArray(data.names) || data.names.length > 100
        || data.names.some((name) => !valid(name)) || !data.names.includes(data.current)
        || new Set(data.names).size !== data.names.length) { profiles.set(null); return; }
      profiles.set({ current: data.current, names: [...data.names] });
    },
    // Copies only validated metadata. No transcript, path, credentials or persistent storage.
    sessionList(value: unknown) {
      if (activity.get().stopped) return;
      if (!Array.isArray(value) || value.length > 100 || value.some((entry) => !entry
        || typeof entry.id !== "string" || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(entry.id)
        || typeof entry.provider !== "string" || !/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,62}$/.test(entry.provider)
        || typeof entry.updatedAt !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(entry.updatedAt))
        || new Set(value.map((entry) => entry.id)).size !== value.length) {
        sessions.set([]); sessionsState.set("unavailable"); return;
      }
      sessions.set(value.map(({ id, provider, updatedAt, title, model, tags, organization }) => ({ id, provider, updatedAt,
        ...(typeof title === "string" && title.length <= 100 && !/[\p{C}]/u.test(title) ? { title } : {}),
        ...(typeof model === "string" && model.length <= 256 && !/[\p{C}]/u.test(model) ? { model } : {}),
        ...(Array.isArray(tags) && tags.length <= 8 && tags.every((tag) => typeof tag === "string" && /^[\p{L}\p{N}_-]{1,24}$/u.test(tag)) ? { tags: [...tags] } : {}),
        ...(organizationView(organization) ? { organization: organizationView(organization) } : {}),
      })));
      pinned.set(pinned.get().filter((id) => value.some((entry) => entry.id === id)));
      sessionsState.set("ready");
    },
    attachSession(id: string) {
      if (activity.get().stopped || !identifier(id)) return;
      clearConversation();
      sessionModel.set(null); currentSession.set(id);
    },
    togglePin(id: string) {
      if (activity.get().stopped || !sessions.get().some((entry) => entry.id === id)) return;
      const ids = pinned.get();
      if (ids.includes(id)) pinned.set(ids.filter((entry) => entry !== id));
      else if (ids.length < 20) pinned.set([...ids, id]);
    },
    showPane(name: string | null) {
      if (name === null || paneNames.includes(name)) pane.set(name);
    },
    reset() { clearConversation(); },
    status(value: Activity) {
      const previous = activity.get();
      if (previous.busy !== value.busy || previous.stopped !== value.stopped) activity.set(value);
      if (value.stopped && !previous.stopped) {
        operationLifecycle = undefined;
        sessionLifecycle.set(sessionLifecycle.get() + 1);
        generation++; retireRun(); tools.set([]); usage.set(null); run.set(null);
        profiles.set(null); attachments.set([]); libraryPreview.set(null);
        sessionModel.set(null);
        sessions.set([]); pinned.set([]); currentSession.set(null); sessionsState.set("unavailable");
      }
    },
    prefixResult: validateChatPrefixBranchResult,
    messageBinding(id: string, lifecycle: number) {
      if (activity.get().stopped || lifecycle !== sessionLifecycle.get()) return;
      const branch = messages.get().find(row => row.id === id)?.presentation?.branch;
      if (branch?.state === "available" && branch.binding.sessionId === currentSession.get()) return branch.binding;
    },
    message(role: ChatMessage["role"], text: string, metadata?: unknown, preview?: unknown) {
      const id = `message-${++sequence}`;
      const current = generation;
      let content = text.slice(-32000);
      function row(value?: unknown, previewValue?: unknown): ChatMessage {
        if (value !== undefined && currentSession.get()) {
          try {
            const presentation = validateChatMessagePresentation(value, role);
            if (presentation.branch.state !== "available" || presentation.branch.binding.sessionId === currentSession.get()) {
              if (presentation.branch.state === "available" && previewValue !== undefined) {
                try { return { id, role, text: content, presentation, prefixPreview: validateChatPrefixPreview(previewValue) }; }
                catch { /* Preserve the verified clock, but do not offer consent without valid counts. */ }
              }
              return { id, role, text: content, presentation };
            }
          } catch { /* Invalid metadata cannot enable a message action. */ }
        }
        return { id, role, text: content };
      }
      if (!activity.get().stopped) messages.set([...messages.get().slice(-79), row(metadata, preview)]);
      // Compatibility with the existing controller's streaming text sink, not a DOM node.
      return {
        present(value: unknown, previewValue?: unknown) {
          if (generation !== current || activity.get().stopped) return;
          messages.set(messages.get().map(message => message.id === id ? row(value, previewValue) : message));
        },
        get textContent() { return content; },
        set textContent(value: string) {
          if (generation !== current || activity.get().stopped) return;
          content = value.slice(-32000);
          messages.set(messages.get().map(message => message.id === id ? row() : message));
        },
      };
    },
  };
}

export const presentation = createPresentation();
export const compactLayout = atom(false);
export const sidebarWidth = atom(240);
export const inspectorWidth = atom(340);
export const sidebarExpanded = atom(false);
export const sidebarRight = atom(false);
export const hudMode = atom(false);
export const sidebarCollapsed = atom(false);
export const profileDialogOpen = atom(false);
export const sessionConfiguration = atom<"model" | "reasoning" | null>(null);

/** Full workspace destinations; controller-owned nodes remain mounted in place. */
export const isWorkspacePage = (pane: string | null) => pane !== null
  && ["extensions", "plugins", "library", "skills", "mcp", "memory", "bots", "automation", "layout", "terminal", "profiles", "statistics"].includes(pane);
