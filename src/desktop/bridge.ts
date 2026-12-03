import { CHROME_READ, isChromeOrigin, isChromeRecipient } from "./chrome-read-tools.js";
import { chromeChat, type PersonalBrowserChat } from "../runtime.js";
import { appLaunchChat, type AppLauncher } from "./app-launch.js";
import { macTabChat, type MacTabHost } from "./mac-tab-chat.js";
import { INLINE_URL_TOOL, validateContextUrl } from "../inline-context-url.js";
import { randomUUID } from "node:crypto";
import { validateDesktopChatPrefixBranchCommand, type DesktopChatPrefixBranchCommand } from "../chat-presentation-contracts.js";
import type { ChatPrefixService } from "./chat-prefix-service.js";
import { PluginManagementContractError, validateDesktopPluginManagementCommand, type DesktopPluginManagementCommand } from "../plugin-management-contracts.js";
import type { PluginManagementService } from "../plugin-management.js";
import { isSessionId, isSessionOrganization } from "../session-store.js";
import { validateLspApproval } from "../lsp-approval.js";
import type {
  DragonsRuntime,
  RuntimeEvent,
  RuntimeRunHandle,
} from "../runtime.js";
import { DesktopUpdateController } from "./update-controller.js";
import { RuntimeTextRedactor } from "../runtime-redaction.js";
import { isCheckpointCommand } from "../checkpoint.js";
import { formatSlashHelp } from "../slash-commands.js";
import { formatProviderList, loginSetup, slashChoices } from "../slash-choices.js";
import { isApiKeyProvider, isApiKeySlot, type ApiKeyProvider, type SecretPrompt } from "../provider/api-key-auth.js";
import { isSafeProfileName } from "../profiles.js";
import type { DesktopCronCommand, DesktopCronTaskSummary } from "./cron-service.js";
import type { DesktopSessionLoopCommand } from "./session-loop-service.js";
import type { DesktopGoalCommand } from "./persistent-goal-service.js";
import { KANBAN_USAGE, parseInteractiveKanbanCommand, parseKanbanWorkerLane, parseKanbanWorkerStart } from "../cli/kanban-commands.js";
import { MIXTURE_USAGE, parseInteractiveMixtureCommand } from "../cli/mixture-commands.js";
import type { DesktopMixtureCommand } from "./mixture-service.js";
import type { DesktopKanbanCommand } from "./kanban-service.js";
import type { DesktopBatchCommand } from "./batch-service.js";
import { BATCH_USAGE, parseInteractiveBatchCommand } from "../cli/batch-commands.js";
import { observeRuntimeRun } from "../runtime-observation.js";
import { validateChatOperationProjection } from "../chat-presentation-contracts.js";
import type { WorkspaceListing, WorkspacePreview } from "./workspace-browser.js";
import type { GitReviewBranches, GitReviewDiff, GitReviewStatus, GitReviewWorktrees } from "./git-review.js";
import type { DesktopKnowledgeCommand, KnowledgeResult } from "./knowledge-service.js";
import { validDesktopBotInput, type createDesktopBotService } from "./bot-service.js";
import type { createDesktopSessionService } from "./session-service.js";
import { parseDesktopSettingsInput, type DesktopSettingsService } from "./settings-service.js";
import { createDesktopVoiceService, type DesktopVoiceService } from "./voice-service.js";
import type { DesktopProviderConnections } from "./provider-connections.js";
import { SkillHubContractError, validateDesktopSkillHubCommand, type DesktopSkillHubCommand } from "../extension-management-contracts.js";
import type { ExtensionManagementService } from "../extension-management.js";
import { SkillLearningContractError, validateDesktopSkillLearningCommand, type DesktopSkillLearningCommand } from "../skill-learning-contracts.js";
import { DesktopLearningAttachment, type DesktopSkillLearning } from "./skills-learning.js";
import { SessionSnapshotContractError, validateDesktopSessionSnapshotCommand, type DesktopSessionSnapshotCommand } from "../session-snapshot-contracts.js";
import type { DesktopSnapshotHost } from "./session-snapshot.js";
import { StaleStatisticsCursor } from "./statistics-service.js";
import type { DesktopStatisticsCommand, DesktopStatisticsReader } from "./statistics-contracts.js";

export const MAX_DESKTOP_CONTENT_CHARACTERS = 64_000;
export const MAX_DESKTOP_MESSAGE_BYTES = 256_000;
export type DesktopSessionSummary = { id: string; provider: string; updatedAt: string; model?: string; title?: string; tags?: string[]; organization?: import("../session-store.js").SessionOrganization };
export type DesktopSkillSummary = { id: string; scope: "USER" | "PROJECT" };
export type DesktopMemorySummary = { id: string; scope: "USER" | "PROJECT"; createdAt: string };

/** Decoded JSON only; unknown keys, nested values and session-wide approval are rejected. */
export type DesktopCommand =
  | DesktopStatisticsCommand
  | DesktopChatPrefixBranchCommand
  | DesktopSessionSnapshotCommand
  | DesktopPluginManagementCommand
  | DesktopSkillHubCommand
  | DesktopSkillLearningCommand
  | { type: "provider_connections" }
  | { type: "provider_endpoint_save"; revision: string; endpoint: string }
  | { type: "settings_read" }
  | { type: "settings_models"; provider: string; refresh?: "true" | "false" }
  | { type: "settings_save"; revision: string; content: string }
  | { type: "voice_status" | "voice_cancel" }
  | { type: "voice_start"; sessionId: string }
  | DesktopKnowledgeCommand
  | { type: "bot_list" }
  | { type: "bot_save"; content: string; id?: string }
  | { type: "bot_remove"; id: string }
  | { type: "bot_start"; id: string }
  | { type: "session_transcript"; sessionId: string }
  | { type: "session_branch"; sessionId: string }
  | { type: "session_metadata"; sessionId: string; title: string; tags: string }
  | { type: "session_organize"; sessionId: string; content: string }
  | { type: "session_remove"; sessionId: string }
  | { type: "session_skill"; sessionId: string; id: string; scope: "USER" | "PROJECT"; action: "activate" | "deactivate" }
  | { type: "choices"; content: string; provider?: string }
  | { type: "kanban_board" }
  | { type: "session_list" }
  | { type: "profile_list" }
  | { type: "skill_list" }
  | { type: "automation_list" }
  | { type: "memory_list" }
  | { type: "mcp_status" }
  | { type: "git_status" }
  | { type: "git_worktrees" }
  | { type: "git_branches" }
  | { type: "git_diff"; path: string }
  | { type: "workspace_pick" }
  | { type: "workspace_list" | "workspace_preview"; path: string }
  | { type: "slash"; content: string }
  | { type: "update_status" | "update_check" | "update_prepare" | "update_cancel" }
  | { type: "providers" }
  | { type: "create"; provider?: string; model?: string }
  | { type: "resume"; sessionId: string }
  | { type: "status" }
  | { type: "background" }
  | { type: "send"; content: string; sessionId?: string; mode?: "plan" | "execute"; tools?: "all" | "read" | "none" }
  | { type: "approve"; sessionId: string; runId: string; approvalId: string; decision: "allow_once" | "allow_site" | "deny" }
  | { type: "cancel"; runId: string };

export type DesktopBridgeErrorCode =
  | "INVALID_MESSAGE" | "CLOSED" | "BUSY" | "NO_SESSION"
  | "STALE_SESSION" | "NOT_OWNED" | "NOT_PENDING" | "RUNTIME_ERROR";

export type DesktopBridgeReply<T = unknown> =
  | { ok: true; value: T }
  | { ok: false; error: { code: DesktopBridgeErrorCode; message: string } };

/** send returns admission metadata; its result arrives only as an owned terminal RuntimeEvent. */
export type DesktopRunAdmission = { runId: string; sessionId: string };

const messages: Record<DesktopBridgeErrorCode, string> = {
  INVALID_MESSAGE: "Invalid desktop command.",
  CLOSED: "Desktop bridge is closed.",
  BUSY: "Desktop bridge is busy.",
  NO_SESSION: "Attach a desktop session first.",
  STALE_SESSION: "Desktop session is no longer attached.",
  NOT_OWNED: "Run is not active in this desktop bridge.",
  NOT_PENDING: "Approval is not pending in this desktop bridge.",
  RUNTIME_ERROR: "Desktop runtime request failed.",
};

function failure(code: DesktopBridgeErrorCode): DesktopBridgeReply<never> {
  return { ok: false, error: { code, message: messages[code] } };
}

function success<T>(value: T): DesktopBridgeReply<T> {
  return { ok: true, value };
}

const sessionIdPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const identifierPattern = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,127}$/;
const providerPattern = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,62}$/;

function commandFrom(input: unknown): DesktopCommand | undefined {
  if (input === null || typeof input !== "object" || Array.isArray(input)) return;
  const prototype: unknown = Object.getPrototypeOf(input);
  if (prototype !== null && prototype !== Object.prototype) return;
  // Only the agreed snapshot envelope permits an exact null attached ID.
  if (Object.getOwnPropertyDescriptor(input, "type")?.value === "session_snapshot") return validateDesktopSessionSnapshotCommand(input);
  if (Object.getOwnPropertyDescriptor(input, "type")?.value === "session_branch_prefix") return validateDesktopChatPrefixBranchCommand(input);
  const keys = Reflect.ownKeys(input);
  if (keys.length === 0 || keys.length > 6) return;
  // Copy data properties, never invoke getters or toJSON on an untrusted IPC value.
  const copy: Record<string, string> = Object.create(null) as Record<string, string>;
  for (const key of keys) {
    if (typeof key !== "string") return;
    const descriptor = Object.getOwnPropertyDescriptor(input, key);
    if (!descriptor?.enumerable || !("value" in descriptor) || typeof descriptor.value !== "string") return;
    if (descriptor.value.length > MAX_DESKTOP_CONTENT_CHARACTERS) return;
    copy[key] = descriptor.value;
  }
  const exact = (required: string[], optional: string[] = []): boolean =>
    required.every((key) => Object.hasOwn(copy, key)) && keys.every((key) => typeof key === "string" && (required.includes(key) || optional.includes(key)));
  const sessionId = (): boolean => isSessionId(copy.sessionId);
  let valid = false;
  switch (copy.type) {
    case "plugins":
      return validateDesktopPluginManagementCommand(copy);
    case "skills_hub":
      return validateDesktopSkillHubCommand(copy);
    case "skills_learning":
      return validateDesktopSkillLearningCommand(copy);
    case "statistics_read": valid = exact(["type"]); break;
    case "statistics_projects": case "statistics_contexts":
      valid = exact(["type"], ["cursor"]) && (copy.cursor === undefined || /^[0-9a-f]{32}$/.test(copy.cursor)); break;
    case "provider_connections": valid = exact(["type"]); break;
    case "provider_endpoint_save":
      valid = exact(["type", "revision", "endpoint"]) && /^[a-f0-9]{64}$/.test(copy.revision ?? "")
        && copy.endpoint!.length <= 2048;
      break;
    case "settings_read": valid = exact(["type"]); break;
    case "settings_models":
      valid = exact(["type", "provider"], ["refresh"]) && /^[a-z][a-z0-9-]{0,63}$/.test(copy.provider ?? "")
        && (copy.refresh === undefined || copy.refresh === "true" || copy.refresh === "false");
      break;
    case "settings_save":
      valid = exact(["type", "revision", "content"]) && /^[a-f0-9]{64}$/.test(copy.revision ?? "")
        && !!parseDesktopSettingsInput(copy.content!);
      break;
    case "voice_start": valid = exact(["type", "sessionId"]) && sessionId(); break;
    case "voice_status":
    case "voice_cancel":
    case "bot_list": valid = exact(["type"]); break;
    case "bot_save":
      valid = exact(["type", "content"], ["id"]) && (copy.id === undefined || sessionIdPattern.test(copy.id))
        && validDesktopBotInput(JSON.parse(copy.content!));
      break;
    case "bot_remove":
    case "bot_start": valid = exact(["type", "id"]) && sessionIdPattern.test(copy.id ?? ""); break;
    case "session_organize":
      valid = exact(["type", "sessionId", "content"]) && sessionId() && copy.content!.length <= 1024 && isSessionOrganization(JSON.parse(copy.content!));
      break;
    case "session_remove":
    case "session_transcript":
    case "session_branch": valid = exact(["type", "sessionId"]) && sessionId(); break;
    case "session_skill":
      valid = exact(["type", "sessionId", "id", "scope", "action"]) && sessionId()
        && /^[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?$/.test(copy.id ?? "")
        && (copy.scope === "USER" || copy.scope === "PROJECT") && (copy.action === "activate" || copy.action === "deactivate");
      break;
    case "session_metadata": {
      const tags: unknown = JSON.parse(copy.tags ?? "null");
      valid = exact(["type", "sessionId", "title", "tags"]) && sessionId() && copy.title!.length <= 100 && !/[\p{C}]/u.test(copy.title!)
        && Array.isArray(tags) && tags.length <= 8 && tags.every((tag) => typeof tag === "string" && /^[\p{L}\p{N}_-]{1,24}$/u.test(tag));
      break;
    }
    case "knowledge_list":
      valid = exact(["type", "kind"]) && (copy.kind === "memory" || copy.kind === "skill");
      break;
    case "knowledge_read":
    case "knowledge_create":
    case "knowledge_edit":
    case "knowledge_remove": {
      const content = copy.type === "knowledge_create" || copy.type === "knowledge_edit";
      const revision = copy.type === "knowledge_edit" || copy.type === "knowledge_remove";
      valid = exact(["type", "kind", "scope", "id", ...(content ? ["content"] : []), ...(revision ? ["revision"] : [])])
        && (copy.kind === "memory" || copy.kind === "skill") && (copy.scope === "USER" || copy.scope === "PROJECT")
        && (copy.kind === "skill" ? /^[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?$/.test(copy.id ?? "")
          : copy.type === "knowledge_create" ? copy.id === "" : identifierPattern.test(copy.id ?? ""))
        && (!content || (!!copy.content?.trim() && copy.content.length <= (copy.kind === "memory" ? 4000 : 16_384)
          && Buffer.byteLength(copy.content, "utf8") <= 16_384))
        && (!revision || /^[a-f0-9]{64}$/.test(copy.revision ?? ""));
      break;
    }
    case "choices":
      valid = exact(["type", "content"], ["provider"]) && copy.content!.length <= 8000 && (copy.provider === undefined || providerPattern.test(copy.provider));
      break;
    case "update_status":
    case "update_check":
    case "update_prepare":
    case "update_cancel":
    case "providers":
    case "kanban_board":
    case "session_list":
    case "profile_list":
    case "skill_list":
    case "automation_list":
    case "memory_list":
    case "mcp_status":
    case "git_status":
    case "git_worktrees":
    case "git_branches":
    case "workspace_pick":
    case "status":
    case "background":
      valid = exact(["type"]);
      break;
    case "workspace_list":
    case "workspace_preview":
    case "git_diff":
      valid = exact(["type", "path"]) && copy.path!.length <= 512;
      break;
    case "create":
      valid = exact(["type"], ["provider", "model"])
        && (copy.provider === undefined || providerPattern.test(copy.provider))
        && (copy.model === undefined || (copy.model.length > 0 && copy.model.length <= 256
          && copy.model === copy.model.trim() && !/[\u0000-\u001f\u007f]/.test(copy.model)));
      break;
    case "resume":
      valid = exact(["type", "sessionId"]) && sessionId();
      break;
    case "slash":
      valid = exact(["type", "content"]) && !!copy.content?.trim().startsWith("/");
      break;
    case "send":
      valid = exact(["type", "content"], ["sessionId", "mode", "tools"]) && !!copy.content?.trim()
        && (copy.sessionId === undefined || sessionId()) && (copy.mode === undefined || copy.mode === "plan" || copy.mode === "execute")
        && (copy.tools === undefined || ["all", "read", "none"].includes(copy.tools));
      break;
    case "approve":
      valid = exact(["type", "sessionId", "runId", "approvalId", "decision"])
        && sessionId() && identifierPattern.test(copy.runId ?? "") && identifierPattern.test(copy.approvalId ?? "")
        && (copy.decision === "allow_once" || copy.decision === "allow_site" || copy.decision === "deny");
      break;
    case "cancel":
      valid = exact(["type", "runId"]) && identifierPattern.test(copy.runId ?? "");
      break;
  }
  if (!valid || Buffer.byteLength(JSON.stringify(copy), "utf8") > MAX_DESKTOP_MESSAGE_BYTES) return;
  return copy as DesktopCommand;
}

type OwnedRun = {
  personalChat?: boolean;
  siteApproval?: string;
  handle: RuntimeRunHandle;
  operationLifecycle: string;
  settled: Promise<void>;
  approvals: Set<string>;
  cancelled: boolean;
};

/**
 * One trusted-main-process runtime per bridge. The host authenticates the IPC sender;
 * never expose this instance or runtime to the renderer. No fs/shell/config commands.
 *
 * providers/create/resume/status return public runtime DTOs. approve/cancel return booleans.
 * send optionally checks sessionId for stale renderer state and returns DesktopRunAdmission.
 * Memory suggestions are acknowledged only to reject them, never emitted or accepted.
 * close is idempotent: stop admissions/events synchronously, cancel and dispose the runtime.
 * In-flight store requests may finish later, but cannot reattach a session or publish events.
 */
export type DesktopLocalControls = {
  personalBrowser?: PersonalBrowserChat;
  appLauncher?: AppLauncher;
  macTabs?: MacTabHost;
  /** Contract only; do not admit IPC until bounded, privacy-safe result projection is wired. */
  statistics?: DesktopStatisticsReader;
  providerConnections?: DesktopProviderConnections;
  sessionDefaults?: (provider?: string) => Promise<{ provider: string; model: string }>;
  settings?: DesktopSettingsService;
  voice?: DesktopVoiceService;
  bots?: ReturnType<typeof createDesktopBotService>;
  sessionManagement?: ReturnType<typeof createDesktopSessionService>;
  sessionSnapshots?: DesktopSnapshotHost;
  requestSecret?: SecretPrompt;
  loginApiKey?: (provider: ApiKeyProvider, slot?: string) => Promise<boolean>;
  listApiKeySlots?: (provider: ApiKeyProvider) => Promise<string>;
  removeApiKeySlot?: (provider: ApiKeyProvider, slot: string) => Promise<void>;
  reasoning?: (provider: string, model: string, level?: string) => Promise<string>;
  worktree?: (action: "create" | "select", name: string) => Promise<string>;
  cron?: (command: DesktopCronCommand) => Promise<string>;
  goal?: (command: DesktopGoalCommand) => Promise<string>;
  kanban?: (command: DesktopKanbanCommand) => Promise<string>;
  mixture?: (command: DesktopMixtureCommand) => Promise<string>;
  batch?: (command: DesktopBatchCommand) => Promise<string>;
  kanbanBoard?: () => Promise<import("../kanban.js").KanbanTask[]>;
  sessionList?: () => Promise<DesktopSessionSummary[]>;
  profileList?: () => Promise<{ current: string; names: string[] }>;
  skillList?: () => Promise<DesktopSkillSummary[]>;
  automationList?: () => Promise<DesktopCronTaskSummary[]>;
  memoryList?: () => Promise<DesktopMemorySummary[]>;
  knowledge?: (command: DesktopKnowledgeCommand) => Promise<KnowledgeResult>;
  skillsHub?: ExtensionManagementService;
  skillLearning?: DesktopSkillLearning;
  plugins?: PluginManagementService;
  workspaceList?: (path: string) => Promise<WorkspaceListing>;
  workspacePreview?: (path: string) => Promise<WorkspacePreview>;
  workspacePick?: () => Promise<WorkspacePreview | undefined>;
  /** Main-process picker callback; never exposed as a renderer command. */
  workspacePickFromPath?: (path: string) => Promise<WorkspacePreview>;
  gitStatus?: () => Promise<GitReviewStatus>;
  gitWorktrees?: () => Promise<GitReviewWorktrees>;
  gitBranches?: () => Promise<GitReviewBranches>;
  gitDiff?: (path: string) => Promise<GitReviewDiff>;
  loop?: (command: DesktopSessionLoopCommand) => Promise<string>;
  loopActivity?: (sessionId: string) => void;
  sessions(): Promise<string>;
  defaultProvider?: string;
  auth(provider?: string): Promise<string>;
  login(): Promise<string>;
  isLoginPending?(): boolean;
  logout(provider?: string): Promise<string>;
  profiles(): Promise<string>;
  createProfile(name: string): Promise<string>;
  selectProfile(name: string): Promise<void>;
  close(): Promise<void>;
};

// Desktop, not the model/runtime, binds historical evidence to the attachment.
type DesktopBridgeEvent = RuntimeEvent | (Extract<RuntimeEvent, { type: "run_started" }> & { operationLifecycle: string });

export class DesktopBridge {
  readonly #runtime: DragonsRuntime;
  readonly #emit: (event: DesktopBridgeEvent) => void;
  #sessionId?: string;
  #active?: OwnedRun;
  #admitting = false;
  #modelsPending = false;
  #voicePending = false;
  #voiceRevision = 0;
  readonly #voice: DesktopVoiceService;
  #closed = false;
  #closing?: Promise<void>;
  #snapshotEpoch = {};
  #tabScope?: { origin: string; controller: AbortController };
  readonly #learning = new DesktopLearningAttachment();
  #prefixLifecycle = randomUUID();
  #operationLifecycle = randomUUID();
  readonly #prefix?: ChatPrefixService;
  #snapshotOperation?: { epoch: object; attachedId: string | null; abort: AbortController };
  readonly #snapshots?: ReturnType<DesktopSnapshotHost["create"]>;

  constructor(runtime: DragonsRuntime, emit: (event: DesktopBridgeEvent) => void, private readonly local?: DesktopLocalControls, private readonly updates = new DesktopUpdateController(),
    // Main-process lifecycle capability; neither IPC nor runtime output can request a reopen.
    private readonly switchLocalProfile?: (commit: () => Promise<void>) => Promise<void>) {
    this.#voice = local?.voice ?? createDesktopVoiceService();
    this.#runtime = runtime;
    this.#emit = emit;
    const prefixOwner = local?.sessionSnapshots;
    const prefixOwnerIdentity = prefixOwner?.readIdentity();
    this.#prefix = local?.sessionManagement?.prefix?.({
      attachment: () => !this.#closed && this.#sessionId && (!prefixOwner || (prefixOwnerIdentity !== undefined && prefixOwner.readIdentity() === prefixOwnerIdentity))
        ? { sessionId: this.#sessionId, lifecycle: this.#prefixLifecycle } : undefined,
      guard: signal => this.#snapshotGuard(signal),
    });
    this.#snapshots = local?.sessionSnapshots?.create({
      identity: () => this.#closed ? undefined : this.#snapshotEpoch,
      current: () => this.#snapshotCurrent(),
      guard: signal => this.#snapshotGuard(signal),
    });
  }

  /** Trusted window lifecycle only, not a renderer command. IDs are not epochs. */
  invalidateSnapshotConsent(preserveOperationLifecycle = false): void {
    this.#snapshotEpoch = {};
    this.#learning.invalidate();
    this.local?.statistics?.invalidate();
    this.#prefixLifecycle = randomUUID();
    if (!preserveOperationLifecycle) {
      this.#operationLifecycle = randomUUID();
      this.#tabScope?.controller.abort(); this.#tabScope = undefined;
    }
    this.#snapshotOperation?.abort.abort();
    this.#snapshots?.invalidate();
  }

  #snapshotCurrent(): boolean {
    const operation = this.#snapshotOperation;
    return !!operation && !this.#closed && !operation.abort.signal.aborted && this.#admitting && !this.#active
      && operation.epoch === this.#snapshotEpoch && operation.attachedId === (this.#sessionId ?? null);
  }

  async #snapshotGuard(signal?: AbortSignal): Promise<void> {
    const check = () => {
      if (this.#closed) throw new SessionSnapshotContractError("CLOSED");
      if (signal?.aborted) throw new SessionSnapshotContractError("CANCELLED");
      if (!this.#snapshotCurrent()) throw new SessionSnapshotContractError("STALE_SESSION");
    };
    check();
    const attachedId = this.#snapshotOperation!.attachedId;
    const status = await this.#runtime.status(attachedId === null ? {} : { sessionId: attachedId });
    check();
    if (attachedId !== null && status.session?.id !== attachedId) throw new SessionSnapshotContractError("STALE_SESSION");
    if (status.activeRunId) throw new SessionSnapshotContractError("BUSY");
  }

  async request(input: unknown): Promise<DesktopBridgeReply> {
    if (this.#closed) return failure("CLOSED");
    let command: DesktopCommand | undefined;
    try { command = commandFrom(input); } catch { /* Non-JSON/proxy input also fails closed. */ }
    if (!command) return failure("INVALID_MESSAGE");

    if (command.type === "statistics_read" || command.type === "statistics_contexts" || command.type === "statistics_projects") {
      const service = this.local?.statistics;
      if (!service) return failure("INVALID_MESSAGE");
      const epoch = this.#snapshotEpoch; const attached = this.#sessionId;
      const stale = () => epoch !== this.#snapshotEpoch || attached !== this.#sessionId || this.local?.statistics !== service;
      try {
        const result = command.type === "statistics_read" ? await service.summary() : command.type === "statistics_projects" ? await service.projects(command.cursor) : await service.contexts(command.cursor);
        return this.#closed ? failure("CLOSED") : stale() ? failure("STALE_SESSION") : success(result);
      } catch (error) { return failure(this.#closed ? "CLOSED" : stale() || error instanceof StaleStatisticsCursor ? "STALE_SESSION" : "RUNTIME_ERROR"); }
    }

    // Owned browsing is read-only, independent of snapshot mutation admission.
    // Targets may differ from attachment, but private replies cannot outlive
    // their attachment epoch or host profile/workspace/service owner.
    if (command.type === "session_transcript") {
      const service = this.local?.sessionManagement;
      if (!service) return failure("INVALID_MESSAGE");
      const epoch = this.#snapshotEpoch; const attached = this.#sessionId;
      const owner = this.local?.sessionSnapshots;
      const serviceIdentity = service.readIdentity(); const ownerIdentity = owner?.readIdentity();
      const current = () => epoch === this.#snapshotEpoch && attached === this.#sessionId
        && this.local?.sessionManagement === service && serviceIdentity !== undefined && service.readIdentity() === serviceIdentity
        && this.local?.sessionSnapshots === owner && (!owner || (ownerIdentity !== undefined && owner.readIdentity() === ownerIdentity));
      if (!current()) return failure("STALE_SESSION");
      try {
        const result = await service.transcript(command.sessionId, command.sessionId === attached ? this.#prefix : undefined);
        return this.#closed ? failure("CLOSED") : !current() ? failure("STALE_SESSION") : success(result);
      } catch { return failure(this.#closed ? "CLOSED" : !current() ? "STALE_SESSION" : "RUNTIME_ERROR"); }
    }

    // Preferences are read-only metadata, safe even while a run or save owns admission.
    if (command.type === "settings_read") {
      if (!this.local?.settings) return failure("INVALID_MESSAGE");
      try {
        const result = await this.local.settings.read();
        return this.#closed ? failure("CLOSED") : success(result);
      } catch { return failure(this.#closed ? "CLOSED" : "RUNTIME_ERROR"); }
    }

    // Cancel/status bypass admission so a blocked consent/device/provider can always be discarded.
    if (command.type === "voice_status") return success(this.#voice.status());
    if (command.type === "voice_cancel") {
      this.#voiceRevision++;
      return success(this.#voice.cancel());
    }
    if (this.#voicePending) return failure("BUSY");

    if (command.type === "update_status") return success(this.updates.status());
    if (command.type === "update_prepare") return success(this.updates.prepare());
    if (command.type === "update_check") return success(this.updates.check());
    if (command.type === "update_cancel") return success(this.updates.cancel());

    if (command.type === "kanban_board") {
      if (!this.local?.kanbanBoard) return failure("INVALID_MESSAGE");
      try {
        const tasks = await this.local.kanbanBoard();
        return this.#closed ? failure("CLOSED") : success(tasks);
      } catch { return failure(this.#closed ? "CLOSED" : "RUNTIME_ERROR"); }
    }
    if (command.type === "session_list") {
      if (!this.local?.sessionList) return failure("INVALID_MESSAGE");
      try {
        const sessions = await this.local.sessionList();
        return this.#closed ? failure("CLOSED") : success(sessions);
      } catch { return failure(this.#closed ? "CLOSED" : "RUNTIME_ERROR"); }
    }
    if (command.type === "profile_list") {
      if (!this.local?.profileList) return failure("INVALID_MESSAGE");
      try {
        const profiles = await this.local.profileList();
        return this.#closed ? failure("CLOSED") : success(profiles);
      } catch { return failure(this.#closed ? "CLOSED" : "RUNTIME_ERROR"); }
    }
    if (command.type === "skill_list") {
      if (!this.local?.skillList) return failure("INVALID_MESSAGE");
      try {
        const skills = await this.local.skillList();
        return this.#closed ? failure("CLOSED") : success(skills);
      } catch { return failure(this.#closed ? "CLOSED" : "RUNTIME_ERROR"); }
    }
    if (command.type === "automation_list") {
      if (!this.local?.automationList) return failure("INVALID_MESSAGE");
      try {
        const tasks = await this.local.automationList();
        return this.#closed ? failure("CLOSED") : success(tasks);
      } catch { return failure(this.#closed ? "CLOSED" : "RUNTIME_ERROR"); }
    }
    if (command.type === "memory_list") {
      if (!this.local?.memoryList) return failure("INVALID_MESSAGE");
      try {
        const memories = await this.local.memoryList();
        return this.#closed ? failure("CLOSED") : success(memories);
      } catch { return failure(this.#closed ? "CLOSED" : "RUNTIME_ERROR"); }
    }
    if (command.type === "git_status") {
      if (!this.local?.gitStatus) return failure("INVALID_MESSAGE");
      try {
        const status = await this.local.gitStatus();
        return this.#closed ? failure("CLOSED") : success(status);
      } catch { return failure(this.#closed ? "CLOSED" : "RUNTIME_ERROR"); }
    }
    if (command.type === "git_worktrees") {
      if (!this.local?.gitWorktrees) return failure("INVALID_MESSAGE");
      try {
        const listing = await this.local.gitWorktrees();
        return this.#closed ? failure("CLOSED") : success(listing);
      } catch { return failure(this.#closed ? "CLOSED" : "RUNTIME_ERROR"); }
    }
    if (command.type === "git_branches") {
      if (!this.local?.gitBranches) return failure("INVALID_MESSAGE");
      try {
        const listing = await this.local.gitBranches();
        return this.#closed ? failure("CLOSED") : success(listing);
      } catch { return failure(this.#closed ? "CLOSED" : "RUNTIME_ERROR"); }
    }
    if (command.type === "git_diff") {
      if (!this.local?.gitDiff) return failure("INVALID_MESSAGE");
      try {
        const diff = await this.local.gitDiff(command.path);
        return this.#closed ? failure("CLOSED") : success(diff);
      } catch { return failure(this.#closed ? "CLOSED" : "INVALID_MESSAGE"); }
    }
    if (command.type === "workspace_list" || command.type === "workspace_preview") {
      const operation = command.type === "workspace_list" ? this.local?.workspaceList : this.local?.workspacePreview;
      if (!operation) return failure("INVALID_MESSAGE");
      try {
        const result = await operation(command.path);
        return this.#closed ? failure("CLOSED") : success(result);
      } catch { return failure(this.#closed ? "CLOSED" : "INVALID_MESSAGE"); }
    }
    if (command.type === "workspace_pick") {
      if (!this.local?.workspacePick) return failure("INVALID_MESSAGE");
      try {
        const file = await this.local.workspacePick();
        return this.#closed ? failure("CLOSED") : success(file);
      } catch { return failure(this.#closed ? "CLOSED" : "INVALID_MESSAGE"); }
    }

    if (command.type === "choices") {
      try {
        // Model and reasoning choices belong to the attached host session.
        const session = (command.content.startsWith("/reasoning ") || command.content.startsWith("/model ")) && this.#sessionId
          ? (await this.#runtime.status({ sessionId: this.#sessionId })).session : undefined;
        if (this.#closed) return failure("CLOSED");
        return success(slashChoices(command.content, ["/help", "/checkpoint", "/rollback", "/new", "/resume", "/status", "/provider", "/model", ...(this.local?.reasoning ? ["/reasoning"] : []), ...(this.local ? ["/sessions", "/login", "/logout", "/auth", "/profile", "/worktree"] : []), ...(this.local?.cron ? ["/cron"] : []), ...(this.local?.goal ? ["/goal"] : []), ...(this.local?.kanban ? ["/kanban"] : []), ...(this.local?.mixture ? ["/moa"] : []), ...(this.local?.batch ? ["/batch"] : []), ...(this.local?.loop ? ["/loop", "/heartbeat"] : [])], this.#runtime.providers(), session?.provider ?? command.provider, session?.model));
      } catch { return failure("RUNTIME_ERROR"); }
    }
    if (command.type === "slash" && isCheckpointCommand(command.content)) command = { type: "send", content: command.content };
    if (command.type === "slash" || (command.type === "send" && command.content.trimStart().startsWith("/") && !isCheckpointCommand(command.content))) {
      return this.#slash(command.content);
    }

    // Controls are synchronous and remain available while status/admission/run work awaits.
    try {
      if (command.type === "providers") return success(this.#runtime.providers());
      if (command.type === "mcp_status") return success(this.#runtime.mcpStatus().slice(0, 100).map((server) => ({
        id: server.id, state: server.state, transport: server.transport, toolCount: server.toolCount,
      })));
      if (command.type === "approve") {
        if (command.sessionId !== this.#sessionId) return failure("STALE_SESSION");
        const run = this.#active;
        if (!run || run.handle.id !== command.runId) return failure("NOT_OWNED");
        if (command.decision === "allow_site" && command.approvalId !== run.siteApproval) return failure("NOT_PENDING");
        if (run.cancelled || !run.approvals.delete(command.approvalId)) return failure("NOT_PENDING");
        return this.#runtime.resolveAuthorization({ runId: command.runId, approvalId: command.approvalId, decision: command.decision })
          ? success(true) : failure("NOT_PENDING");
      }
      if (command.type === "cancel") {
        const run = this.#active;
        if (!run || run.handle.id !== command.runId) return failure("NOT_OWNED");
        run.cancelled = true;
        run.approvals.clear();
        return success(this.#runtime.cancelRun(command.runId));
      }
    } catch { return failure(this.#closed ? "CLOSED" : "RUNTIME_ERROR"); }

    // Bound discovery independently: a metadata read must not block a user's send.
    // New discovery still fails closed during admission/runs; controls remain available.
    if (command.type === "settings_models") {
      if (!this.local?.settings) return failure("INVALID_MESSAGE");
      if (this.#modelsPending || this.#admitting || this.#active) return failure("BUSY");
      this.#modelsPending = true;
      try {
        const result = await this.local.settings.models(command.provider, command.refresh === "true");
        return this.#closed ? failure("CLOSED") : success(result);
      } catch { return failure(this.#closed ? "CLOSED" : "RUNTIME_ERROR"); }
      finally { this.#modelsPending = false; }
    }

    // Reserve before the first await: concurrent creates, sends and session swaps cannot race.
    if (this.#admitting || (this.#active && command.type !== "status" && command.type !== "background")) return failure("BUSY");
    if (command.type === "send" || command.type === "voice_start") {
      if (!this.#sessionId) return failure("NO_SESSION");
      if (command.sessionId !== undefined && command.sessionId !== this.#sessionId) return failure("STALE_SESSION");
    }
    this.#admitting = true;
    try {
      if (command.type === "session_branch_prefix") {
        if (command.sessionId !== this.#sessionId) return failure("STALE_SESSION");
        const body = JSON.parse(command.content);
        if (!this.#prefix) return success({ version: 1, requestId: body.requestId, expected: body.expected, ok: false, code: "UNAVAILABLE" });
        this.#snapshotOperation = { epoch: this.#snapshotEpoch, attachedId: command.sessionId, abort: new AbortController() };
        // Preserve publication results even when close/cancel wins the subsequent cleanup race.
        return success(await this.#prefix.execute(body, this.#snapshotOperation.abort.signal));
      }
      if (command.type === "session_snapshot") {
        if ((this.#sessionId ?? null) !== command.sessionId) return failure("STALE_SESSION");
        const body = JSON.parse(command.content);
        if (!this.#snapshots) return success({ ok: false, action: body.action, sourceId: body.sourceId, code: "UNAVAILABLE" });
        this.#snapshotOperation = { epoch: this.#snapshotEpoch, attachedId: command.sessionId, abort: new AbortController() };
        try {
          await this.#snapshotGuard(this.#snapshotOperation.abort.signal);
        } catch (error) {
          return failure(error instanceof SessionSnapshotContractError && ["CLOSED", "STALE_SESSION", "BUSY"].includes(error.code)
            ? error.code as "CLOSED" | "STALE_SESSION" | "BUSY" : this.#closed ? "CLOSED" : "RUNTIME_ERROR");
        }
        // No refresh, attachment, cancellation rewrite, rollback or retry after publication.
        return success(await this.#snapshots.execute(body, this.#snapshotOperation.abort.signal));
      }
      if (command.type === "plugins") {
        if (!this.local?.plugins) return failure("INVALID_MESSAGE");
        if (!this.#sessionId) return failure("NO_SESSION");
        if (command.sessionId !== this.#sessionId) return failure("STALE_SESSION");
        const guard = async (): Promise<void> => {
          if (this.#closed) throw new PluginManagementContractError("CLOSED");
          if (this.#sessionId !== command.sessionId) throw new PluginManagementContractError("STALE_SESSION");
          const status = await this.#runtime.status({ sessionId: command.sessionId });
          if (this.#closed) throw new PluginManagementContractError("CLOSED");
          if (this.#sessionId !== command.sessionId) throw new PluginManagementContractError("STALE_SESSION");
          if (!status.session || status.session.id !== command.sessionId) throw new PluginManagementContractError("NO_SESSION");
          if (status.activeRunId) throw new PluginManagementContractError("BUSY");
        };
        try { await guard(); }
        catch (error) { return failure(error instanceof PluginManagementContractError && ["CLOSED", "STALE_SESSION", "NO_SESSION", "BUSY"].includes(error.code)
          ? error.code as "CLOSED" | "STALE_SESSION" | "NO_SESSION" | "BUSY" : "RUNTIME_ERROR"); }
        return success(await this.local.plugins.request(JSON.parse(command.content), undefined, guard));
      }
      if (command.type === "skills_learning") {
        const service = this.local?.skillLearning;
        if (!service) return failure("INVALID_MESSAGE");
        if (!this.#sessionId) return failure("NO_SESSION");
        if (this.#sessionId !== command.sessionId) return failure("STALE_SESSION");
        const epoch = this.#snapshotEpoch;
        const current = () => !this.#closed && this.#snapshotEpoch === epoch && this.#sessionId === command.sessionId
          && this.local?.skillLearning === service && !service.lifetime.aborted;
        try {
          const result = await this.#learning.execute(command, service, this.#runtime, current);
          return this.#closed ? failure("CLOSED") : !current() ? failure("STALE_SESSION") : success(result);
        } catch (error) {
          if (this.#closed) return failure("CLOSED");
          if (!current()) return failure("STALE_SESSION");
          return failure(error instanceof SkillLearningContractError && (error.code === "STALE_SESSION" || error.code === "BUSY") ? error.code : "RUNTIME_ERROR");
        }
      }
      if (command.type === "skills_hub") {
        if (!this.local?.skillsHub) return failure("INVALID_MESSAGE");
        if (!this.#sessionId) return failure("NO_SESSION");
        if (command.sessionId !== this.#sessionId) return failure("STALE_SESSION");
        const guard = async (): Promise<void> => {
          if (this.#closed) throw new SkillHubContractError("CLOSED");
          if (this.#sessionId !== command.sessionId) throw new SkillHubContractError("STALE_SESSION");
          const status = await this.#runtime.status({ sessionId: command.sessionId });
          if (this.#closed) throw new SkillHubContractError("CLOSED");
          if (!status.session || status.session.id !== command.sessionId) throw new SkillHubContractError("NO_SESSION");
          if (status.activeRunId) throw new SkillHubContractError("BUSY");
        };
        try { await guard(); }
        catch (error) { return failure(error instanceof SkillHubContractError && ["CLOSED", "STALE_SESSION", "NO_SESSION", "BUSY"].includes(error.code)
          ? error.code as "CLOSED" | "STALE_SESSION" | "NO_SESSION" | "BUSY" : "RUNTIME_ERROR"); }
        // A committed mutation remains success even if close starts during cleanup.
        return success(await this.local.skillsHub.request(JSON.parse(command.content), undefined, guard));
      }
      if (command.type === "provider_connections" || command.type === "provider_endpoint_save") {
        if (!this.local?.providerConnections) return failure("INVALID_MESSAGE");
        if (command.type === "provider_endpoint_save") this.invalidateSnapshotConsent();
        const result = command.type === "provider_connections" ? await this.local.providerConnections.read()
          : await this.local.providerConnections.save(command.revision, command.endpoint);
        return this.#closed ? failure("CLOSED") : success(result);
      }
      if (command.type === "settings_save") {
        if (!this.local?.settings) return failure("INVALID_MESSAGE");
        this.invalidateSnapshotConsent();
        const result = await this.local.settings.save(command.revision, command.content);
        return this.#closed ? failure("CLOSED") : success(result);
      }
      if (command.type === "voice_start") {
        this.#voicePending = true;
        const revision = this.#voiceRevision;
        const sessionId = this.#sessionId!;
        // Also reject background work not admitted through this bridge.
        const before = await this.#runtime.status({ sessionId });
        if (this.#closed) return failure("CLOSED");
        if (revision !== this.#voiceRevision) return failure("STALE_SESSION");
        if (before.activeRunId) return failure("BUSY");
        const draft = await this.#voice.start();
        const after = await this.#runtime.status({ sessionId });
        if (this.#closed) return failure("CLOSED");
        if (revision !== this.#voiceRevision || this.#sessionId !== sessionId || after.activeRunId
          || before.session?.updatedAt !== after.session?.updatedAt
          || before.session?.messageCount !== after.session?.messageCount) return failure("STALE_SESSION");
        return success({ ...draft, sessionId });
      }
      if (command.type === "knowledge_list" || command.type === "knowledge_read" || command.type === "knowledge_create"
        || command.type === "knowledge_edit" || command.type === "knowledge_remove") {
        if (!this.local?.knowledge) return failure("INVALID_MESSAGE");
        const reviewed = command.type === "knowledge_read" ? this.#learning.documentRead() : undefined;
        const result = await this.local.knowledge(command);
        if (!this.#closed) reviewed?.(result);
        return this.#closed ? failure("CLOSED") : success(result);
      }
      if (command.type === "bot_list" || command.type === "bot_save" || command.type === "bot_remove") {
        if (!this.local?.bots) return failure("INVALID_MESSAGE");
        const result = command.type === "bot_list" ? await this.local.bots.list()
          : command.type === "bot_remove" ? await this.local.bots.remove(command.id)
          : await this.local.bots.save(JSON.parse(command.content), command.id);
        return this.#closed ? failure("CLOSED") : success(result);
      }
      if (command.type === "session_organize" || command.type === "session_remove") {
        if (!this.local?.sessionManagement) return failure("INVALID_MESSAGE");
        // Attached-session lifecycle belongs to the controller; never leave it pointing at a deleted record.
        if (command.type === "session_remove" && command.sessionId === this.#sessionId) return failure("BUSY");
        const result = command.type === "session_remove" ? await this.local.sessionManagement.remove(command.sessionId)
          : await this.local.sessionManagement.organize(command.sessionId, JSON.parse(command.content));
        return this.#closed ? failure("CLOSED") : success(result);
      }
      if (command.type === "session_skill") {
        if (!this.local?.sessionManagement) return failure("INVALID_MESSAGE");
        if (command.sessionId !== this.#sessionId) return failure("STALE_SESSION");
        const result = await this.local.sessionManagement.skill(command.sessionId, command.id, command.scope, command.action);
        return this.#closed ? failure("CLOSED") : success(result);
      }
      if (command.type === "session_metadata") {
        if (!this.local?.sessionManagement) return failure("INVALID_MESSAGE");
        const result = await this.local.sessionManagement.metadata(command.sessionId, command.title, JSON.parse(command.tags));
        return this.#closed ? failure("CLOSED") : success(result);
      }
      if (command.type === "bot_start" || command.type === "session_branch") {
        if (command.type === "bot_start" ? !this.local?.bots : !this.local?.sessionManagement) return failure("INVALID_MESSAGE");
        if (command.type === "session_branch" && command.sessionId !== this.#sessionId) return failure("STALE_SESSION");
        this.invalidateSnapshotConsent();
        const result = command.type === "bot_start" ? await this.local!.bots!.start(command.id)
          : { session: await this.local!.sessionManagement!.branch(command.sessionId) };
        if (this.#closed) return failure("CLOSED");
        if (this.#sessionId) await this.local?.loop?.({ action: "stop", sessionId: this.#sessionId });
        if (this.#closed) return failure("CLOSED");
        this.#sessionId = result.session.id;
        return success(result);
      }
      if (command.type === "create" || command.type === "resume") {
        this.invalidateSnapshotConsent();
        const defaults = command.type === "create" && (command.provider === undefined || command.model === undefined)
          ? await this.local?.sessionDefaults?.(command.provider) : undefined;
        if (this.#closed) return failure("CLOSED");
        const session = command.type === "create"
          ? await this.#runtime.createSession({
            ...defaults,
            ...(command.provider === undefined ? {} : { provider: command.provider }),
            ...(command.model === undefined ? {} : { model: command.model }),
          })
          : await this.#runtime.resumeSession(command.sessionId);
        if (this.#closed) return failure("CLOSED");
        if (session.id !== this.#sessionId && this.#sessionId) await this.local?.loop?.({ action: "stop", sessionId: this.#sessionId });
        if (this.#closed) return failure("CLOSED");
        this.#sessionId = session.id;
        if (command.type === "resume") {
          const handle = observeRuntimeRun(this.#runtime, session.id);
          if (handle) {
            const run: OwnedRun = { handle, operationLifecycle: this.#operationLifecycle, settled: handle.result.then(() => {}, () => {}), approvals: new Set(), cancelled: false };
            this.#active = run;
            void this.#consume(run).catch(() => { void this.close(); });
          }
        }
        return success(session);
      }
      if (command.type === "status") {
        const status = await this.#runtime.status(this.#sessionId === undefined ? {} : { sessionId: this.#sessionId });
        if (!this.#closed && !this.#active && this.#sessionId) {
          const handle = observeRuntimeRun(this.#runtime, this.#sessionId);
          if (handle) {
            const run: OwnedRun = { handle, operationLifecycle: this.#operationLifecycle, settled: handle.result.then(() => {}, () => {}), approvals: new Set(), cancelled: false };
            this.#active = run;
            void this.#consume(run).catch(() => { void this.close(); });
          }
        }
        return this.#closed ? failure("CLOSED") : success(status);
      }
      if (command.type === "background") {
        if (!this.#sessionId) return failure("NO_SESSION");
        const tasks = await this.#runtime.listBackgroundTasks(this.#sessionId);
        return this.#closed ? failure("CLOSED") : success(tasks);
      }
      if (command.type === "send") {
        this.invalidateSnapshotConsent(true);
        const sessionId = this.#sessionId!;
        this.local?.loopActivity?.(sessionId);
        // Input is admitted only against the revision acknowledged by this client's facade.
        const handle = await this.#runtime.sendUserInput({ sessionId, content: command.content,
          ...(this.local?.personalBrowser ? { [chromeChat]: this.local.personalBrowser } : {}),
          ...(this.local?.appLauncher ? { [appLaunchChat]: this.local.appLauncher } : {}),
          ...(this.local?.macTabs && this.#tabScope ? { [macTabChat]: { ...this.local.macTabs, origin: this.#tabScope.origin, lifetime: this.#tabScope.controller.signal } } : {}),
          ...(this.local?.plugins ? { profilePlugins: true } : {}),
          ...(this.local?.skillLearning && !this.local.skillLearning.lifetime.aborted ? { skillLearning: true } : {}),
          ...(command.mode === "plan" || command.tools === "read" ? { readOnly: true } : {}),
          ...(command.tools === "none" ? { noTools: true } : {}) });
        // Observe rejection before any lifecycle check, event iteration, or further await.
        const settled = handle.result.then(() => {}, () => {});
        if (this.#closed || handle.sessionId !== sessionId) {
          handle.cancel();
          return failure(this.#closed ? "CLOSED" : "RUNTIME_ERROR");
        }
        const run: OwnedRun = { handle, personalChat: !!this.local?.personalBrowser && command.mode !== "plan" && (!command.tools || command.tools === "all"), operationLifecycle: this.#operationLifecycle, settled, approvals: new Set(), cancelled: false };
        this.#active = run;
        void this.#consume(run).catch(() => { void this.close(); });
        return success<DesktopRunAdmission>({ runId: handle.id, sessionId });
      }
      return failure("INVALID_MESSAGE");
    } catch {
      return failure(this.#closed ? "CLOSED" : "RUNTIME_ERROR");
    } finally {
      this.#snapshotOperation = undefined;
      this.#voicePending = false;
      this.#admitting = false;
    }
  }

  async #slash(content: string): Promise<DesktopBridgeReply> {
    const [name, ...args] = content.trim().split(/\s+/);
    const text = (value: string) => {
      const redactor = new RuntimeTextRedactor();
      return success({ kind: "text", text: (redactor.push(value) + redactor.finish()).slice(0, 32000) });
    };
    const supported = ["/help", "/checkpoint", "/rollback", "/new", "/resume", "/status", "/provider", "/model", ...(this.local?.reasoning ? ["/reasoning"] : []), ...(this.local ? ["/sessions", "/login", "/logout", "/auth", "/profile", "/worktree"] : []), ...(this.local?.cron ? ["/cron"] : []), ...(this.local?.goal ? ["/goal"] : []), ...(this.local?.kanban ? ["/kanban"] : []), ...(this.local?.mixture ? ["/moa"] : []), ...(this.local?.batch ? ["/batch"] : []), ...(this.local?.loop ? ["/loop", "/heartbeat"] : [])];
    if (name === "/browser" && args[0] === "tabs" && this.local?.macTabs) {
      if (!this.#sessionId) return failure("NO_SESSION");
      if (args.length !== 2 || !(args[1] === "off" || isChromeOrigin(args[1]))) return text("Usage: /browser tabs https://exact.site | /browser tabs off");
      if (args[1] !== "off" && (this.#active || this.#admitting)) return failure("BUSY");
      this.#tabScope?.controller.abort(); this.#tabScope = undefined;
      if (args[1] === "off") return text("Chrome tab access disabled.");
      this.#tabScope = { origin: args[1], controller: new AbortController() };
      return text(`Chrome tab controls enabled for ${args[1]} in this chat. Each list or switch requires approval. Disable with /browser tabs off.`);
    }
    if (name === "/browser" && this.local?.personalBrowser?.grants) {
      const grants = this.local.personalBrowser.grants;
      try {
        if (args.length === 1 && args[0] === "grants") return text(grants.list().join("\n") || "No remembered browser sites.");
        if (args.length === 2 && args[0] === "revoke" && isChromeOrigin(args[1])) { grants.revoke(args[1]); return text("Site permission revoked."); }
        return text("Usage: /browser grants | /browser revoke https://exact.origin");
      } catch { return failure("RUNTIME_ERROR"); }
    }
    if (name === "/help") return text(formatSlashHelp(args.join(" "), supported));
    if (name === "/batch" && this.local?.batch) {
      if (!this.#sessionId) return failure("NO_SESSION");
      const sessionId = this.#sessionId;
      const input = content.trim();
      const command = input === "/batch confirm RUN" ? { action: "confirm" as const }
        : input === "/batch confirm RECOVER" ? { action: "recover_confirm" as const }
        : input === "/batch lock status" ? { action: "lock_status" as const }
        : input === "/batch lock recover" ? { action: "lock_recover" as const }
        : input === "/batch lock confirm RECOVER" ? { action: "lock_confirm" as const }
        : (() => { const request = parseInteractiveBatchCommand(input); return request ? { action: "request" as const, request } : undefined; })();
      if (!command) return text(`${BATCH_USAGE} Confirm with /batch confirm RUN or /batch confirm RECOVER. Lock: /batch lock status | recover | confirm RECOVER.`);
      if (this.#admitting || this.#active) return failure("BUSY");
      this.#admitting = true;
      try {
        const status = await this.#runtime.status({ sessionId });
        if (this.#closed || this.#sessionId !== sessionId) return failure(this.#closed ? "CLOSED" : "STALE_SESSION");
        if (!status.session) return failure("NO_SESSION");
        const result = await this.local.batch({ ...command, sessionId, provider: status.session.provider, model: status.session.model });
        return this.#closed || this.#sessionId !== sessionId ? failure(this.#closed ? "CLOSED" : "STALE_SESSION") : text(result);
      } catch { return failure(this.#closed ? "CLOSED" : "RUNTIME_ERROR"); }
      finally { this.#admitting = false; }
    }
    if (name === "/moa" && this.local?.mixture) {
      if (!this.#sessionId) return failure("NO_SESSION");
      const sessionId = this.#sessionId;
      const command: DesktopMixtureCommand | undefined = content.trim() === "/moa confirm SHARE"
        ? { action: "confirm", sessionId }
        : (() => { const request = parseInteractiveMixtureCommand(content.trim(), this.#runtime.providers().map(({ id }) => id));
          return request ? { action: "prepare", sessionId, request } : undefined; })();
      if (!command) return text(MIXTURE_USAGE);
      if (this.#admitting || this.#active) return failure("BUSY");
      this.#admitting = true;
      try {
        const result = await this.local.mixture(command);
        return this.#closed || this.#sessionId !== sessionId ? failure(this.#closed ? "CLOSED" : "STALE_SESSION") : text(result);
      } catch { return failure(this.#closed ? "CLOSED" : "RUNTIME_ERROR"); }
      finally { this.#admitting = false; }
    }
    if (name === "/kanban" && this.local?.kanban) {
      const input = content.trim();
      const lock = input === "/kanban lock status" ? { action: "lock_status" } as const
        : input === "/kanban lock recover" ? { action: "lock_recover" } as const
        : input === "/kanban lock confirm RECOVER" ? { action: "lock_confirm" } as const
        : input === "/kanban lane lock status" ? { action: "lane_lock_status" } as const
        : input === "/kanban lane lock recover" ? { action: "lane_lock_recover" } as const
        : input === "/kanban lane lock confirm RECOVER" ? { action: "lane_lock_confirm" } as const
        : input === "/kanban worker confirm RECOVER" ? { action: "worker_confirm" } as const : undefined;
      const start = parseKanbanWorkerStart(input);
      const lane = parseKanbanWorkerLane(input);
      const command: DesktopKanbanCommand | undefined = lock ?? (start ? { action: "worker_start", ...start }
        : lane ? { action: "worker_lane", tasks: lane } : parseInteractiveKanbanCommand(input));
      if (!command) return text(input.startsWith("/kanban lane lock")
        ? "Usage: /kanban lane lock status | /kanban lane lock recover | /kanban lane lock confirm RECOVER."
        : input.startsWith("/kanban lock")
        ? "Usage: /kanban lock status | /kanban lock recover | /kanban lock confirm RECOVER."
        : input.startsWith("/kanban worker") ? "Usage: /kanban worker start <id> <revision> | lane <id>:<revision> [<id>:<revision> ...] (up to 8) | recover <id> <revision> <pid> | confirm RECOVER." : KANBAN_USAGE);
      if (this.#admitting || this.#active) return failure("BUSY");
      this.#admitting = true;
      try {
        const result = await this.local.kanban(command);
        return this.#closed ? failure("CLOSED") : text(result);
      } catch { return failure(this.#closed ? "CLOSED" : "RUNTIME_ERROR"); }
      finally { this.#admitting = false; }
    }
    if (name === "/goal" && this.local?.goal) {
      if (!this.#sessionId) return failure("NO_SESSION");
      const sessionId = this.#sessionId;
      const usage = "Usage: /goal list | status|run|pause|resume|complete|interrupt <id> | add <max-turns> <UTC ISO deadline> -- <objective> -- <completion criterion>.";
      const action = args[0] ?? "list";
      let goalCommand: DesktopGoalCommand;
      if (action === "list" && args.length <= 1) goalCommand = { action, sessionId };
      else if (["status", "run", "pause", "resume", "complete", "interrupt"].includes(action) && args.length === 2 && sessionIdPattern.test(args[1]!))
        goalCommand = { action: action as "status" | "run" | "pause" | "resume" | "complete" | "interrupt", sessionId, id: args[1]! };
      else if (action === "add") {
        const first = content.indexOf(" -- ");
        const second = first < 0 ? -1 : content.indexOf(" -- ", first + 4);
        const fields = first < 0 ? [] : content.slice(0, first).trim().split(/\s+/);
        const objective = second < 0 ? "" : content.slice(first + 4, second).trim();
        const criterion = second < 0 ? "" : content.slice(second + 4).trim();
        if (fields.length !== 4 || !/^[1-9][0-9]{0,1}$/.test(fields[2]!) || !objective || !criterion
          || objective.length > 4_000 || criterion.length > 1_000
          || /[\u0000-\u001f\u007f]/.test(objective + criterion)) return text(usage);
        goalCommand = { action, sessionId, maxTurns: Number(fields[2]), deadlineAt: fields[3]!, objective, criterion };
      } else return text(usage);
      if (this.#admitting || this.#active) return failure("BUSY");
      this.#admitting = true;
      try {
        if (goalCommand.action === "run" && this.local.loop) await this.local.loop({ action: "stop", sessionId });
        const output = await this.local.goal(goalCommand);
        return this.#closed || this.#sessionId !== sessionId ? failure(this.#closed ? "CLOSED" : "STALE_SESSION") : text(output);
      } catch { return failure(this.#closed ? "CLOSED" : "RUNTIME_ERROR"); }
      finally { this.#admitting = false; }
    }
    if ((name === "/loop" || name === "/heartbeat") && this.local?.loop) {
      if (!this.#sessionId) return failure("NO_SESSION");
      const usage = name === "/loop" ? "Usage: /loop [status|stop|start <interval-seconds> <max-runs> -- <prompt>]."
        : "Usage: /heartbeat [status|stop|start <interval-seconds> <idle-seconds> <max-runs> -- <prompt>].";
      const action = args[0] ?? "status";
      let loopCommand: DesktopSessionLoopCommand;
      if ((action === "status" || action === "stop") && args.length <= 1) loopCommand = { action, sessionId: this.#sessionId };
      else if (action === "start") {
        const marker = content.indexOf(" -- ");
        if (marker === -1) return text(usage);
        const fields = content.slice(0, marker).trim().split(/\s+/).slice(2);
        const prompt = content.slice(marker + 4).trim();
        if (fields.length !== (name === "/loop" ? 2 : 3) || fields.some((field) => !/^[1-9][0-9]{0,5}$/.test(field))
          || !prompt || prompt.length > 4_000 || /[\u0000-\u001f\u007f]/.test(prompt)) return text(usage);
        const values = fields.map(Number);
        loopCommand = { action: "start", sessionId: this.#sessionId, prompt,
          intervalMs: values[0]! * 1_000, maxRuns: values[name === "/loop" ? 1 : 2]!,
          ...(name === "/heartbeat" ? { idleMs: values[1]! * 1_000 } : {}) };
      } else return text(usage);
      if (this.#admitting || (this.#active && action === "start")) return failure("BUSY");
      this.#admitting = true;
      try { const result = await this.local.loop(loopCommand); return this.#closed ? failure("CLOSED") : text(result); }
      catch { return failure(this.#closed ? "CLOSED" : "RUNTIME_ERROR"); }
      finally { this.#admitting = false; }
    }
    if (name === "/cron" && this.local?.cron) {
      const action = args[0] ?? "list";
      const usage = "Usage: /cron [list|status|pause <id>|resume <id>|trigger <id>|retry <id>|remove <id>|once <UTC ISO timestamp> [--skill user|project <id>] -- <prompt>|add <minute> <hour> <day> <month> <weekday> [--skill user|project <id>] -- <prompt>].";
      let command: DesktopCronCommand;
      if ((action === "list" || action === "status") && args.length <= 1) command = { action };
      else if ((action === "pause" || action === "resume" || action === "trigger" || action === "retry" || action === "remove") && args.length === 2 && sessionIdPattern.test(args[1]!))
        command = { action, id: args[1]! };
      else if (action === "add" || action === "once") {
        const marker = content.indexOf(" -- ");
        if (marker === -1) return text(usage);
        const fields = content.slice(0, marker).trim().split(/\s+/).slice(2);
        const prompt = content.slice(marker + 4).trim();
        const count = action === "add" ? 5 : 1;
        if (!prompt || prompt.length > 4_000 || /[\u0000-\u001f\u007f]/.test(prompt)
          || (fields.length !== count && fields.length !== count + 3)) return text(usage);
        let skill: { scope: "USER" | "PROJECT"; id: string } | undefined;
        if (fields.length === count + 3) {
          const scope = fields[count + 1];
          const id = fields[count + 2]!;
          if (fields[count] !== "--skill" || (scope !== "user" && scope !== "project") || !/^[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?$/.test(id)) return text(usage);
          skill = { scope: scope === "user" ? "USER" : "PROJECT", id };
        }
        command = { action, expression: fields.slice(0, count).join(" "), prompt, ...(skill === undefined ? {} : { skill }) };
      } else return text(usage);
      if (this.#admitting || this.#active) return failure("BUSY");
      this.#admitting = true;
      try {
        const result = await this.local.cron(command);
        return this.#closed ? failure("CLOSED") : text(result);
      } catch { return failure(this.#closed ? "CLOSED" : "RUNTIME_ERROR"); }
      finally { this.#admitting = false; }
    }
    if (name === "/worktree" && this.local?.worktree) {
      if (args.length !== 2 || (args[0] !== "create" && args[0] !== "select")) return text("Usage: /worktree create <name> | /worktree select <name>");
      if (this.#admitting || this.#active) return failure("BUSY");
      this.#admitting = true;
      try {
        const target = await this.local.worktree(args[0], args[1]!);
        return this.#closed ? failure("CLOSED") : text(`Worktree: ${target}. Desktop is still bound to its original workspace. Reopen and select this folder to switch.`);
      } catch { return failure(this.#closed ? "CLOSED" : "RUNTIME_ERROR"); }
      finally { this.#admitting = false; }
    }
    if (name === "/reasoning" && this.local?.reasoning) {
      if (this.#admitting || this.#active) return failure("BUSY");
      if (!this.#sessionId) return failure("NO_SESSION");
      if (args.length > 1) return text("Usage: /reasoning [default|level]");
      this.#admitting = true;
      if (args.length) this.invalidateSnapshotConsent();
      try {
        const status = await this.#runtime.status({ sessionId: this.#sessionId });
        if (this.#closed) return failure("CLOSED");
        if (!status.session) return failure("NO_SESSION");
        return text(await this.local.reasoning(status.session.provider, status.session.model, args[0]));
      } catch { return text("Unable to set reasoning: unsupported level or profile could not be saved."); }
      finally { this.#admitting = false; }
    }
    if (name === "/provider" || name === "/model") {
      if (args.length > 1) return text(`Usage: ${name} <id>`);
      const status = this.#sessionId ? await this.#runtime.status({ sessionId: this.#sessionId }) : undefined;
      if (!args.length) return text(name === "/provider" ? formatProviderList(this.#runtime.providers(), status?.session?.provider) : `Current model: ${status?.session?.model ?? "none"}. Type /model followed by a space for the adapter default (access not verified).`);
      const reply = await this.request(name === "/provider" ? { type: "create", provider: args[0] } : { type: "create", ...(status?.session?.provider ? { provider: status.session.provider } : {}), model: args[0] });
      return reply.ok ? success({ kind: "session", session: reply.value }) : reply;
    }
    if (["/status", "/session"].includes(name!) && !args.length) {
      const reply = await this.request({ type: "status" });
      return reply.ok ? text(JSON.stringify(reply.value, null, 2)) : reply;
    }
    if (["/new", "/reset", "/resume"].includes(name!)) {
      if ((name === "/resume" && (args.length !== 1 || !isSessionId(args[0]))) || (name !== "/resume" && args.length)) return text("Usage: /new or /resume <id>");
      const reply = await this.request(name === "/resume" ? { type: "resume", sessionId: args[0] } : { type: "create" });
      return reply.ok ? success({ kind: "session", session: reply.value }) : reply;
    }
    if (!["/sessions", "/auth", "/login", "/logout", "/profile"].includes(name!)) return text("Unknown or unavailable command. Run /help.");
    if (!this.local) return text("This command is unavailable on remote connections. Run /help.");
    if (name === "/login" && args.length === 2 && args[0] === "list" && isApiKeyProvider(args[1]) && this.local.listApiKeySlots) {
      if (this.#admitting || this.#active) return failure("BUSY");
      this.#admitting = true;
      try { return this.#closed ? failure("CLOSED") : text(await this.local.listApiKeySlots(args[1]!)); }
      catch { return failure(this.#closed ? "CLOSED" : "RUNTIME_ERROR"); }
      finally { this.#admitting = false; }
    }
    if (name === "/login" && ((args.length === 1 && isApiKeyProvider(args[0])) || (args.length === 2 && isApiKeyProvider(args[0]) && isApiKeySlot(args[1]))) && this.local.loginApiKey && this.local.requestSecret) {
      if (this.#admitting || this.#active) return failure("BUSY");
      this.#admitting = true;
      try {
        const saved = await this.local.loginApiKey(args[0]!, args[1]);
        this.invalidateSnapshotConsent();
        if (this.#closed) return failure("CLOSED");
        if (!saved) return text("API-key sign-in cancelled.");
        await this.close();
        return success({ kind: "restart", text: "API key saved in profile OS credential storage. Restart Dragons to use it. Provider access not yet verified." });
      } catch { return failure(this.#closed ? "CLOSED" : "RUNTIME_ERROR"); }
      finally { this.#admitting = false; }
    }
    if (name === "/login") {
      const setup = args.length > 1 ? "Usage: /login <provider>. Never include credentials." : loginSetup(args[0]);
      if (setup) return text(setup);
    }
    if (name === "/logout" && args.length === 2 && isApiKeyProvider(args[0]) && isApiKeySlot(args[1]) && this.local.removeApiKeySlot) {
      if (this.#admitting || this.#active) return failure("BUSY");
      this.#admitting = true;
      try {
        await this.close();
        await this.local.removeApiKeySlot(args[0], args[1]);
        return success({ kind: "restart", text: "Named API-key slot removed. Restart Dragons to continue." });
      } catch { return failure("RUNTIME_ERROR"); }
      finally { this.#admitting = false; }
    }
    if (name === "/auth" || name === "/logout") {
      const providerArgs = name === "/auth" && args[0] === "status" ? args.slice(1) : args;
      if (providerArgs.length > 1) return text(name === "/auth" ? "Usage: /auth [status] [provider]" : "Usage: /logout [provider]");
      if (this.#admitting || this.#active) return failure("BUSY");
      this.#admitting = true;
      if (name === "/logout") this.invalidateSnapshotConsent();
      try {
        const session = !providerArgs.length && this.#sessionId ? (await this.#runtime.status({ sessionId: this.#sessionId })).session : undefined;
        if (this.#closed) return failure("CLOSED");
        const provider = providerArgs[0] ?? session?.provider ?? this.local.defaultProvider ?? "chatgpt";
        if (provider !== "chatgpt" && !isApiKeyProvider(provider)) return text("This provider has no supported stored login.");
        if (name === "/auth") {
          const output = await this.local.auth(provider);
          return this.#closed ? failure("CLOSED") : text(output);
        }
        if (isApiKeyProvider(provider)) {
          // Quiesce cached credential-bearing adapters before removal, including partial failures.
          await this.close();
          await this.local.logout(provider);
          return success({ kind: "restart", text: "Provider API key removed from profile OS credential storage. Restart Dragons to continue. Environment credentials remain unchanged." });
        }
        const output = await this.local.logout(provider);
        return this.#closed ? failure("CLOSED") : text(output);
      } catch { return failure("RUNTIME_ERROR"); }
      finally { this.#admitting = false; }
    }
    if (!["/profile", "/login"].includes(name!) && args.length) return text(`Usage: ${name}`);
    const action = args[0] ?? "list";
    if (name === "/profile" && !((action === "list" && args.length <= 1) || (["create", "select"].includes(action) && args.length === 2 && isSafeProfileName(args[1]!)))) return text("Usage: /profile [list|create <name>|select <name>]");
    if (this.#admitting || this.#active) return failure("BUSY");
    this.#admitting = true;
    try {
      let output: string;
      switch (name) {
        case "/sessions": output = await this.local.sessions(); break;
        case "/login": this.invalidateSnapshotConsent(); output = await this.local.login(); break;
        default:
          if (action === "select") {
            const local = this.local;
            const selected = args[1]!;
            if (this.switchLocalProfile) {
              const list = await local.profileList?.();
              if (this.#closed) return failure("CLOSED");
              if (!list?.names.includes(selected)) return text("Profile unavailable. Create it before switching.");
              if (selected === list.current) return text("This profile is already running.");
            }
            // Drain the old runtime and cancel login before changing persistent selection.
            await this.close();
            if (this.switchLocalProfile) {
              await this.switchLocalProfile(() => local.selectProfile(selected));
              return success({ kind: "restart", text: "Profile selected. Reopening the workspace." });
            }
            await local.selectProfile(selected);
            return success({ kind: "restart", text: "Profile selected. Restart Dragons Desktop to continue." });
          }
          output = action === "create" ? await this.local.createProfile(args[1]!) : await this.local.profiles();
      }
      return this.#closed ? failure("CLOSED") : text(output);
    } catch { return failure("RUNTIME_ERROR"); }
    finally { this.#admitting = false; }
  }

  close(): Promise<void> {
    if (this.#closing) return this.#closing;
    this.#closed = true;
    this.invalidateSnapshotConsent();
    this.#snapshots?.close();
    this.#prefix?.close();
    this.#voice.cancel();
    const run = this.#active;
    this.#active = undefined;
    this.#sessionId = undefined;
    run?.approvals.clear();
    let settingsCleanup: Promise<void> | undefined;
    let connectionsCleanup: Promise<void> | undefined;
    let authCleanup: Promise<void> | undefined;
    let skillsCleanup: Promise<void> | undefined;
    let pluginsCleanup: Promise<void> | undefined;
    let cleanupFailed = false;
    const recordFailure = () => { cleanupFailed = true; };
    // Publish ownership before invoking reentrant services; defer only awaited cleanup.
    this.#closing = Promise.resolve().then(async () => {
      // Observe rejection immediately, including synchronous throws, without blocking siblings.
      const updateCleanup = Promise.resolve().then(() => this.updates.close()).then(() => false, () => true);
      try { await this.#voice.close(); } catch { recordFailure(); }
      await settingsCleanup;
      await connectionsCleanup;
      await authCleanup;
      await skillsCleanup;
      await pluginsCleanup;
      try { await this.#runtime.dispose(); } catch { recordFailure(); }
      if (await updateCleanup) throw new Error("Desktop update cleanup failed.");
      if (cleanupFailed && this.switchLocalProfile) throw new Error("Desktop runtime cleanup failed.");
    });
    try { run?.handle.cancel(); } catch { /* Disposal must still run. */ }
    // Revoke BOTH persistence paths synchronously. Device/settings cleanup must not
    // give a pending secret prompt a microtask in which to commit a late login.
    try { settingsCleanup = this.local?.settings?.close().catch(recordFailure); } catch { recordFailure(); }
    try { connectionsCleanup = this.local?.providerConnections?.close().catch(recordFailure); } catch { recordFailure(); }
    try { authCleanup = this.local?.close().catch(recordFailure); } catch { recordFailure(); }
    try { skillsCleanup = this.local?.skillsHub?.close().catch(recordFailure); } catch { recordFailure(); }
    try { pluginsCleanup = this.local?.plugins?.close().catch(recordFailure); } catch { recordFailure(); }
    return this.#closing;
  }

  #owns(run: OwnedRun, event: RuntimeEvent): boolean {
    return !this.#closed && this.#active === run && event.runId === run.handle.id
      && event.sessionId === run.handle.sessionId && event.sessionId === this.#sessionId;
  }

  async #consume(run: OwnedRun): Promise<void> {
    try {
      for await (const event of run.handle.events) {
        if (!this.#owns(run, event)) continue;
        if (event.type === "run_started") {
          this.#emit({ ...event, operationLifecycle: run.operationLifecycle });
          continue;
        }
        if (event.type === "operation_patch") {
          if (run.operationLifecycle !== this.#operationLifecycle) continue;
          if (event.projection.sessionId !== event.sessionId || event.projection.runId !== event.runId) continue;
          try {
            const projection = validateChatOperationProjection({ ...event.projection, lifecycle: run.operationLifecycle },
              { sessionId: this.#sessionId!, lifecycle: this.#operationLifecycle });
            this.#emit({ ...event, projection });
          } catch { /* Malformed/stale evidence is not a patch and never grants authority. */ }
          continue;
        }
        if (event.type === "memory_suggestion") {
          const input = { runId: event.runId, sessionId: event.sessionId, suggestionId: event.suggestionId };
          if (!this.#runtime.acknowledgeMemorySuggestion(input)
            || !await this.#runtime.resolveMemorySuggestion({ ...input, decision: "reject" })) {
            run.handle.cancel();
          }
          continue;
        }
        if (event.type === "approval_requested") {
          if (run.cancelled) continue;
          if (event.toolName === CHROME_READ ? (!run.personalChat || event.operation !== "EXECUTE" || !isChromeOrigin(event.browserOrigin) || !isChromeRecipient(event.browserRecipient)
            || (event.rememberBrowserSite !== undefined && (event.rememberBrowserSite !== true || !this.local?.personalBrowser?.grants)))
            : event.browserOrigin !== undefined || event.browserRecipient !== undefined || event.rememberBrowserSite !== undefined) {
            this.#runtime.resolveAuthorization({ runId: event.runId, approvalId: event.approvalId, decision: "deny" });
            run.handle.cancel(); continue;
          }
          run.siteApproval = event.rememberBrowserSite ? event.approvalId : undefined;
          if ((event.toolName === "lsp_diagnostics_start" && (event.operation !== "EXECUTE" || !validateLspApproval(event.lspApproval)))
            || (event.toolName !== "lsp_diagnostics_start" && event.lspApproval !== undefined)) {
            this.#runtime.resolveAuthorization({ runId: event.runId, approvalId: event.approvalId, decision: "deny" });
            run.handle.cancel(); continue;
          }
          if ((event.toolName === INLINE_URL_TOOL && (event.operation !== "EXECUTE" || !validateContextUrl(event.contextUrl)))
            || (event.toolName !== INLINE_URL_TOOL && event.contextUrl !== undefined)) {
            this.#runtime.resolveAuthorization({ runId: event.runId, approvalId: event.approvalId, decision: "deny" });
            run.handle.cancel(); continue;
          }
          // Defensive cap in addition to the runtime's bounded queue; never retain history.
          if (run.approvals.size >= 256) { run.handle.cancel(); continue; }
          run.approvals.add(event.approvalId);
        }
        if (event.type === "run_completed" || event.type === "run_failed" || event.type === "run_cancelled") {
          // Runtime terminal events precede its finally cleanup. Wait for that cleanup so an
          // emit callback can immediately send again, then release ownership BEFORE emitting.
          await run.settled;
          if (!this.#owns(run, event)) continue;
          run.approvals.clear();
          this.#active = undefined;
          this.#emit(event.type === "run_failed" ? { ...event, message: "Desktop run failed." } : event);
          return;
        }
        this.#emit(event);
      }
    } finally {
      if (this.#active === run) {
        run.approvals.clear();
        run.handle.cancel();
        await run.settled;
        if (this.#active === run) this.#active = undefined;
      }
    }
  }
}
