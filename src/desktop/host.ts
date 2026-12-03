import { createApiKeyAuth, isApiKeyProvider } from "../provider/api-key-auth.js";
import { createPluginManagementService } from "../plugin-management.js";
import { realpath } from "node:fs/promises";
import { dirname, isAbsolute, join } from "node:path";

import { createDesktopSettingsService } from "./settings-service.js";
import { createDesktopProviderConnections } from "./provider-connections.js";
import { configureProfileReasoning } from "../reasoning-preferences.js";
import { loadDragonsConfig } from "../config.js";
import { createConfiguredExecutionBackend } from "../execution-backend-factory.js";
import type { HostEgressOptions } from "../host-egress.js";
import type { WebResearchOptions } from "../web-research.js";
import type { SpecializedSearchOptions } from "../specialized-search.js";
import type { ComputerUseOptions } from "../computer-use.js";
import { createFileKanbanBoard, kanbanWorkspaceDirectory } from "../kanban.js";
import { createMemoryStore, createProjectMemoryScope } from "../memory.js";
import { createBuiltInProviderRegistry } from "../provider/builtins.js";
import { createDesktopCronService } from "./cron-service.js";
import { createDesktopKanbanService } from "./kanban-service.js";
import { createDesktopMixtureService } from "./mixture-service.js";
import { createDesktopBatchService } from "./batch-service.js";
import { createDesktopPersistentGoalService } from "./persistent-goal-service.js";
import { createDesktopSessionLoopService } from "./session-loop-service.js";
import { createDesktopWorkspaceBrowser } from "./workspace-browser.js";
import { createDesktopGitReview } from "./git-review.js";
import { createDesktopLocalControls } from "./local-controls.js";
import { createDesktopKnowledgeService } from "./knowledge-service.js";
import { createExtensionManagementService } from "../extension-management.js";
import { createSkillLearningService } from "../skill-learning.js";
import { SkillManager } from "../skill-management.js";
import { desktopLearningInventory } from "./skills-learning.js";
import { createProfileUsage } from "../profile-usage.js";
import { createStatisticsReader } from "./statistics-service.js";
import { installedStatisticsSample } from "./statistics-sample.js";
import { createDesktopBotService } from "./bot-service.js";
import { createDesktopSessionService } from "./session-service.js";
import { createDesktopSnapshotHost } from "./session-snapshot.js";
import type { DesktopLocalControls } from "./bridge.js";
import { createDragonsProfileStore, DEFAULT_DRAGONS_PROFILE, isSafeProfileName } from "../profiles.js";
import { createDragonsRuntime, type DragonsRuntime } from "../runtime.js";
import { createSessionStore } from "../session-store.js";
import { createCodingTools } from "../tools.js";
import { createChromeReadTools, type ChromeReadBridge } from "./chrome-read-tools.js";
import { createChromeReadGrants } from "./chrome-read-grants.js";

import { createIsolatedWorktree, selectIsolatedWorktree } from "../worktree.js";
import { McpClientManager } from "../mcp-client.js";
import { createDesktopVoiceService, type DesktopVoiceOptions } from "./voice-service.js";

/** Trusted local composition only. The renderer cannot choose paths or dependencies. */
const localControls = new WeakMap<DragonsRuntime, DesktopLocalControls>();
/** Only runtimes composed by this host can expose local profile/auth controls. */
export function desktopLocalControls(runtime: DragonsRuntime): DesktopLocalControls | undefined { return localControls.get(runtime); }

/** Trusted main-process composition only; never accept these options over IPC.
 * A different config root does NOT isolate OS credentials: the caller must choose
 * a unique profileName for acceptance (credential account labels use only names).
 */
export type DesktopRuntimeOptions = {
  configPath?: string;
  /** Pins this host instance without changing the store's active selection. */
  profileName?: string;
  /** Trusted main-process service bindings; never from renderer or profile JSON. */
  hostEgress?: HostEgressOptions;
  /** Trusted main-process search and URL retrieval permissions; never renderer supplied. */
  webResearch?: WebResearchOptions;
  specializedSearch?: SpecializedSearchOptions;
  /** Trusted native driver and fresh per-action consent; never renderer supplied. */
  computerUse?: ComputerUseOptions;

  /** Local packaged Desktop only; does not accept renderer or provider capabilities. */
  chromeRead?: ChromeReadBridge;
  /** Explicit host-only configuration; no profile/OAuth fallback or renderer-provided credentials. */
  voice?: DesktopVoiceOptions;
  /** Opens only the fixed ChatGPT device page during explicit sign-in; no URL argument. */
  openChatGPTVerification?: () => boolean;
};

export async function createDesktopRuntime(workingDirectory: string, options: DesktopRuntimeOptions = {}): Promise<DragonsRuntime> {
  if (options.configPath !== undefined) {
    if (!isAbsolute(options.configPath)) throw new Error("Desktop configPath must be absolute.");
    if (!options.profileName || options.profileName === DEFAULT_DRAGONS_PROFILE) {
      throw new Error("An injected Desktop config root requires an explicit unique non-default profile name.");
    }
  }
  if (options.profileName !== undefined && !isSafeProfileName(options.profileName)) throw new Error("Invalid Desktop profile name.");
  const profiles = createDragonsProfileStore({ configPath: options.configPath });
  const profile = profiles.paths(options.profileName ?? await profiles.active());
  const canonicalWorkspace = await realpath(workingDirectory);
  const projectMemoryScope = await createProjectMemoryScope(canonicalWorkspace);
  const boardDirectory = kanbanWorkspaceDirectory(profiles.paths(DEFAULT_DRAGONS_PROFILE).configPath, canonicalWorkspace);
  const board = createFileKanbanBoard(boardDirectory, profiles);
  const config = await loadDragonsConfig(profile.configPath);
  let localEndpoint = config.localEndpoint;
  const sessions = createSessionStore(profile.sessionDirectory, {trackProjectMembership:true});
  const memoryStore = createMemoryStore(profile.memoryDirectory);
  const apiKeyAuth = createApiKeyAuth(profile.name);
  const { controls, auth: chatgptAuth } = createDesktopLocalControls({
    apiKeyAuth, profiles, profileName: profile.name, sessions, workingDirectory: canonicalWorkspace, skillsDirectory: profile.skillsDirectory,
    authOptions: {
      credentialPath: join(dirname(profile.configPath), "auth.json"),
      nativeCredentialAccount: profile.credentialAccount,
      openBrowser: () => options.openChatGPTVerification?.() ?? false,
    },
  });
  const providers = createBuiltInProviderRegistry({
    apiKeyAuth,
    apiKeySlots: config.apiKeySlots,
    getLocalEndpoint: () => localEndpoint,
    chatgptAuth: { credentials: chatgptAuth.credentials },
  });
  configureProfileReasoning(providers, config, profile.configPath);
  controls.reasoning = providers.reasoning.bind(providers);
  controls.worktree = (action, name) => action === "create"
    ? createIsolatedWorktree(workingDirectory, name)
    : selectIsolatedWorktree(workingDirectory, name);
  const provider = config.provider ?? providers.ids()[0]!;
  const cronModel = config.models?.[provider] ?? config.model;
  controls.defaultProvider = provider;
  const plugins = createPluginManagementService(dirname(profile.configPath));
  const learningLifetime = new AbortController();
  const skillManager = new SkillManager(profile.skillsDirectory);
  const learning = createSkillLearningService({ profileDirectory: dirname(profile.configPath), workspaceDirectory: canonicalWorkspace,
    archiveUserSkill: skillManager.archive.bind(skillManager),
    inventory: () => desktopLearningInventory(profile.skillsDirectory, canonicalWorkspace) });
  const usage = createProfileUsage(dirname(profile.configPath));
  const runtime = await createDragonsRuntime({
    skillLearning: learning, profileUsage: usage,
    profilePlugins: plugins,
    workingDirectory,
    providerRegistry: providers,
    defaultProvider: provider,
    defaultModel: config.models?.[provider] ?? config.model,
    subagentModel: config.desktop?.subagentModel,
    maxTurns: config.maxTurns,
    contextBudgetChars: config.contextBudgetChars,
    sessionStore: createSessionStore(profile.sessionDirectory, { providerIds: providers.ids() }),
    memoryStore,
    skillsDirectory: profile.skillsDirectory,
    tools: [...await createCodingTools(workingDirectory, {
      maxToolOutputBytes: config.maxToolOutputBytes,
      shellTimeoutMilliseconds: config.shellTimeoutMilliseconds,
      executionBackend: await createConfiguredExecutionBackend(config.execution, canonicalWorkspace),
      hostEgress: options.hostEgress,
      webResearch: options.webResearch,
      specializedSearch: options.specializedSearch,
      computerUse: options.computerUse,
      browser: config.browser,
    }), ...(options.chromeRead ? createChromeReadTools(options.chromeRead) : [])],
    mcpManager: new McpClientManager(config.mcpServers ?? []),
    lsp: config.lsp,
  });
  const closeLocal = controls.close.bind(controls);
  const cleanup: (() => void | Promise<void>)[] = [];
  cleanup.push(() => plugins.close(), () => learning.close());
  let closing: Promise<void> | undefined;
  // Publish ownership as each service is acquired, before the next constructor/await.
  const own = <T extends { close(): void | Promise<void> }>(service: T): T => {
    cleanup.push(() => service.close());
    return service;
  };
  controls.close = () => {
    if (closing) return closing;
    let resolve!: () => void;
    let reject!: (error: unknown) => void;
    closing = new Promise<void>((done, failed) => { resolve = done; reject = failed; });
    learningLifetime.abort();
    // Revoke auth before any owned cleanup can stall. Each callback starts now,
    // after ownership is published; only completion waits for sibling services.
    void Promise.allSettled([closeLocal, ...cleanup.reverse()].map(async (close) => close())).then((results) => {
      const failed = results.find((result) => result.status === "rejected");
      if (failed?.status === "rejected") throw failed.reason;
    }).then(resolve, reject);
    return closing;
  };
  try {
    if (options.chromeRead) {
      const local: DesktopLocalControls = controls;
      local.personalBrowser = {};
      try { local.personalBrowser.grants = createChromeReadGrants(dirname(profile.configPath), canonicalWorkspace); }
      catch { /* Without an existing private profile root, always ask in chat. */ }
    }
    const snapshots = own(createDesktopSnapshotHost({ store: sessions, workspace: canonicalWorkspace, profileDirectory: dirname(profile.configPath),
      readPolicy: async () => {
        if (closing) throw new Error("Closed");
        const latest = await loadDragonsConfig(profile.configPath, providers.ids());
        if (closing) throw new Error("Closed");
        const selected = latest.provider ?? providers.ids()[0]!;
        const defaults = { provider: selected, model: latest.models?.[selected] ?? latest.model ?? providers.get(selected).defaultModel };
        const allowed = providers.ids().flatMap(id => {
          const descriptor = providers.get(id);
          return [...new Set([descriptor.defaultModel, ...(descriptor.modelCatalogue ?? []),
            ...(latest.models?.[id] ? [latest.models[id]!] : []), ...(id === selected ? [defaults.model] : [])])]
            .map(model => ({ provider: id, model }));
        });
        return { defaults, allowed };
      },
    }));
    (controls as DesktopLocalControls).sessionSnapshots = snapshots;
    const sample = await installedStatisticsSample(profile.name, dirname(profile.configPath));
    const statistics = own(createStatisticsReader(dirname(profile.configPath), profile.sessionDirectory, usage, new Set(providers.ids()), sample));
    (controls as DesktopLocalControls).statistics = statistics;
    const selectProfile = controls.selectProfile.bind(controls);
    controls.selectProfile = async name => { learningLifetime.abort(); snapshots.invalidate(); statistics.invalidate(); await selectProfile(name); };
    controls.settings = own(createDesktopSettingsService({ configPath: profile.configPath, profileName: profile.name, providers }));
    const saveSettings = controls.settings.save.bind(controls.settings);
    controls.settings.save = async (revision, content) => {
      snapshots.invalidate();
      const saved = await saveSettings(revision, content);
      const latest = await loadDragonsConfig(profile.configPath, providers.ids());
      if (closing) throw new Error("Closed");
      // Reinstall the persistence callback without writing again. Existing model
      // instances retain their captured effort; fallback remains restart-scoped.
      configureProfileReasoning(providers, { ...latest, fallback: config.fallback }, profile.configPath);
      controls.defaultProvider = saved.defaults.provider;
      return saved;
    };
    controls.sessionDefaults = async (selectedProvider) => {
      if (closing) throw new Error("Closed");
      const latest = await loadDragonsConfig(profile.configPath, providers.ids());
      if (closing) throw new Error("Closed");
      const selected = selectedProvider ?? latest.provider ?? providers.ids()[0]!;
      const model = latest.models?.[selected]
        ?? (selected === (latest.provider ?? providers.ids()[0]!) ? latest.model : undefined)
        ?? providers.get(selected).defaultModel;
      return { provider: selected, model };
    };
    const environmentKeys = { "openai-api": "OPENAI_API_KEY", anthropic: "ANTHROPIC_API_KEY", gemini: "GEMINI_API_KEY", openrouter: "OPENROUTER_API_KEY" } as const;
    controls.providerConnections = own(createDesktopProviderConnections({
      configPath: profile.configPath, providers,
      loginPending: (id) => id === "chatgpt" && controls.isLoginPending?.() === true,
      connected: async (id) => {
        if (id === "chatgpt") return (await chatgptAuth.status()).authenticated;
        if (!isApiKeyProvider(id)) return false;
        // Match builtins' per-model resolver, including selected-slot failures.
        // Never fall back to environment when native resolution throws.
        const stored = await apiKeyAuth.forRun(config.apiKeySlots).credentials(id);
        return Boolean(stored ?? process.env[environmentKeys[id]]?.trim());
      },
      endpointChanged: (endpoint) => { snapshots.invalidate(); localEndpoint = endpoint; },
    }));
    const loop = own(createDesktopSessionLoopService(runtime));
    const goals = own(createDesktopPersistentGoalService(runtime, join(dirname(profile.configPath), "goals"), await realpath(workingDirectory)));
    const kanban = own(createDesktopKanbanService(board, profile.name, boardDirectory,
      canonicalWorkspace, profiles.paths(DEFAULT_DRAGONS_PROFILE).configPath));
    const mixture = own(createDesktopMixtureService({ providers, configPath: profile.configPath, workingDirectory: canonicalWorkspace }));
    const batch = own(createDesktopBatchService({ providers, configPath: profile.configPath, workingDirectory: canonicalWorkspace }));
    const cron = own(await createDesktopCronService({
      profileCronRoot: join(dirname(profile.configPath), "cron"),
      workingDirectory, skillsDirectory: profile.skillsDirectory,
      createModel: () => providers.createModel(provider, cronModel === undefined ? {} : { model: cronModel }),
      ...(cronModel ? { modelLabel: cronModel } : {}),
    }));
    const desktopControls: DesktopLocalControls = controls;

    const bots = own(createDesktopBotService({ directory: join(dirname(profile.configPath), "bots"), workingDirectory: canonicalWorkspace,
      skillsDirectory: profile.skillsDirectory, sessions, runtime, recordStart: usage.recordBot }));
    const sessionManagement = own(createDesktopSessionService({ sessions, runtime, workingDirectory: canonicalWorkspace, skillsDirectory: profile.skillsDirectory, profileDirectory: dirname(profile.configPath) }));
    desktopControls.voice = createDesktopVoiceService(options.voice);
    cleanup.push(() => desktopControls.voice?.close());
    desktopControls.bots = bots;
    desktopControls.sessionManagement = sessionManagement;
    desktopControls.sessionList = sessionManagement.list;
    const knowledge = own(createDesktopKnowledgeService({ memories: memoryStore, projectScope: projectMemoryScope,
      skillsDirectory: profile.skillsDirectory, workingDirectory: canonicalWorkspace }));
    desktopControls.knowledge = knowledge.request;
    desktopControls.skillsHub = own(createExtensionManagementService(profile.skillsDirectory));
    desktopControls.skillLearning = { workspace: canonicalWorkspace, lifetime: learningLifetime.signal, request: learning.request };
    desktopControls.plugins = plugins;
    desktopControls.cron = cron.command;
    desktopControls.automationList = () => cron.list({ includeHistory: true });
    desktopControls.memoryList = async () => {
      if (closing) throw new Error("Closed");
      const [user, project] = await Promise.all([memoryStore.list({ kind: "USER" }), memoryStore.list(projectMemoryScope)]);
      if (closing) throw new Error("Closed");
      return [...user, ...project].slice(0, 100).map(({ id, scope, createdAt }) => ({ id, scope: scope.kind, createdAt }));
    };
    desktopControls.loop = loop.command;
    desktopControls.loopActivity = loop.markActivity;
    desktopControls.goal = goals.command;
    desktopControls.kanban = kanban.command;
    desktopControls.kanbanBoard = kanban.list;
    const browser = createDesktopWorkspaceBrowser(canonicalWorkspace);
    desktopControls.workspaceList = browser.list;
    desktopControls.workspacePreview = browser.preview;
    desktopControls.workspacePickFromPath = browser.pick;
    const gitReview = createDesktopGitReview(canonicalWorkspace);
    desktopControls.gitStatus = gitReview.status;
    desktopControls.gitWorktrees = gitReview.worktrees;
    desktopControls.gitBranches = gitReview.branches;
    desktopControls.gitDiff = gitReview.diff;
    desktopControls.mixture = mixture.command;
    desktopControls.batch = batch.command;
  } catch (error) {
    try { await controls.close(); } finally { await runtime.dispose(); }
    throw error;
  }
  localControls.set(runtime, controls);
  return runtime;
}
