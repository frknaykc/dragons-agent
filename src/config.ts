import { parseLspConfig, type LspConfig } from "./lsp-diagnostics.js";
import { parseDesktopCustomization, type DesktopCustomization } from "./desktop-appearance.js";
import { parseReasoningPreferences, type ReasoningPreferences } from "./provider/reasoning.js";
import { isCatalogueModelId } from "./provider/model-catalogue.js";
import { parseSubagentModelSelection, type SubagentModelSelection } from "./subagent-model.js";
import { chmod, lstat, mkdir, open, realpath, rename, rm, writeFile } from "node:fs/promises";
import { constants } from "node:fs";
import { basename, dirname, join, posix, resolve } from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { isIP } from "node:net";

import { parseMcpServerConfigs, type McpServerConfig } from "./mcp-client.js";
import { joinPlatformPath } from "./platform-path.js";
import { DEFAULT_PROVIDER_IDS, type ProviderId } from "./provider/registry.js";
import { isApiKeyProvider, isApiKeySlot, type ApiKeyProvider } from "./provider/api-key-auth.js";

/** Host-owned shell selection. Never include credentials, environment variables or arbitrary CLI flags. */
export type ExecutionConfig =
  | { type: "local" }
  | { type: "docker"; image: string }
  | { type: "ssh"; host: string; remoteWorkspace: string }
  | { type: "singularity"; image: string; engine: "singularity" | "apptainer" };

function executionString(value: unknown, key: string, limit: number): string {
  if (typeof value !== "string" || value.length === 0 || value.length > limit || /[\u0000-\u001f\u007f]/.test(value)) {
    throw new Error(`Dragons config execution.${key} must be bounded text.`);
  }
  return value;
}

export function parseExecutionConfig(value: unknown): ExecutionConfig {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Dragons config execution must be an object.");
  const source = value as Record<string, unknown>;
  const type = source.type;
  const allowed = type === "local" ? ["type"] : type === "docker" ? ["type", "image"]
    : type === "ssh" ? ["type", "host", "remoteWorkspace"]
      : type === "singularity" ? ["type", "image", "engine"] : [];
  if (allowed.length === 0 || Object.keys(source).some((key) => !allowed.includes(key))) throw new Error("Dragons config execution has an unknown type or key.");
  if (type === "local") return { type };
  if (type === "docker") {
    const image = executionString(source.image, "image", 256);
    if (!/^[a-zA-Z0-9][a-zA-Z0-9._/:@-]*@sha256:[a-fA-F0-9]{64}$/.test(image)) throw new Error("Dragons config execution.image must pin a Docker image digest.");
    return { type, image };
  }
  if (type === "ssh") {
    const host = executionString(source.host, "host", 253);
    const remoteWorkspace = executionString(source.remoteWorkspace, "remoteWorkspace", 2048);
    if (!/^[a-zA-Z0-9][a-zA-Z0-9.-]*$/.test(host) || host.startsWith("-") || host.includes("..")) throw new Error("Dragons config execution.host must be a safe SSH hostname.");
    if (!posix.isAbsolute(remoteWorkspace) || posix.normalize(remoteWorkspace) !== remoteWorkspace) throw new Error("Dragons config execution.remoteWorkspace must be a normalized absolute POSIX path.");
    return { type, host, remoteWorkspace };
  }
  const image = executionString(source.image, "image", 2048);
  if (!posix.isAbsolute(image) || !image.endsWith(".sif") || posix.normalize(image) !== image) throw new Error("Dragons config execution.image must be a normalized absolute local .sif image path.");
  if (source.engine !== "singularity" && source.engine !== "apptainer") throw new Error("Dragons config execution.engine must be singularity or apptainer.");
  return { type: "singularity", image, engine: source.engine };
}

/** Explicit trusted-host opt-in; the model cannot select an image or expand network access. */
export type BrowserConfig = { image: string; allowedOrigins: string[]; allowUnmaskedScreenshots?: boolean };

export function parseBrowserConfig(value: unknown): BrowserConfig {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Dragons config browser must be an object.");
  const source = value as Record<string, unknown>;
  if (Object.keys(source).some((key) => !["image", "allowedOrigins", "allowUnmaskedScreenshots"].includes(key))) throw new Error("Dragons config browser has an unknown key.");
  if (source.allowUnmaskedScreenshots !== undefined && typeof source.allowUnmaskedScreenshots !== "boolean") {
    throw new Error("Dragons config browser.allowUnmaskedScreenshots must be a boolean.");
  }
  const imageConfig = parseExecutionConfig({ type: "docker", image: source.image });
  if (imageConfig.type !== "docker") throw new Error("Dragons config browser image must be a Docker digest.");
  const image = imageConfig.image;
  if (!Array.isArray(source.allowedOrigins) || source.allowedOrigins.length === 0 || source.allowedOrigins.length > 16) {
    throw new Error("Dragons config browser.allowedOrigins requires 1–16 HTTPS origins.");
  }
  const origins: string[] = [];
  for (const candidate of source.allowedOrigins) {
    if (typeof candidate !== "string" || candidate.length > 512 || /[^\x21-\x7e]/.test(candidate) || candidate.includes("\\")) {
      throw new Error("Dragons config browser.allowedOrigins contains an invalid origin.");
    }
    let parsed: URL;
    try { parsed = new URL(candidate); } catch { throw new Error("Dragons config browser.allowedOrigins contains an invalid origin."); }
    if (parsed.protocol !== "https:" || parsed.origin !== candidate || parsed.pathname !== "/" || parsed.search || parsed.hash ||
      parsed.username || parsed.password || parsed.port || !/^[a-z0-9.-]+$/.test(parsed.hostname) ||
      !parsed.hostname.includes(".") || parsed.hostname.includes("..") || isIP(parsed.hostname) ||
      parsed.hostname.split(".").some((label) => !label || label.startsWith("-") || label.endsWith("-")) ||
      /(?:^|\.)(?:localhost|local|internal|test|invalid|example|onion)$/.test(parsed.hostname)) {
      throw new Error("Dragons config browser.allowedOrigins contains an invalid origin.");
    }
    origins.push(candidate);
  }
  if (new Set(origins).size !== origins.length) throw new Error("Dragons config browser.allowedOrigins contains duplicates.");
  return { image, allowedOrigins: origins, ...(source.allowUnmaskedScreenshots !== undefined ? { allowUnmaskedScreenshots: source.allowUnmaskedScreenshots as boolean } : {}) };
}

export type DesktopAppearance = {
  compactLayout: boolean;
  sidebarRight: boolean;
  hudMode: boolean;
  sidebarWidth: number;
  inspectorWidth: number;
  customization?: Partial<DesktopCustomization>;
};

export function parseDesktopAppearance(value: unknown): DesktopAppearance {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Dragons config desktop appearance must be an object.");
  const source = value as Record<string, unknown>;
  const keys = ["compactLayout", "sidebarRight", "hudMode", "sidebarWidth", "inspectorWidth", ...("customization" in source ? ["customization"] : [])];
  if (Object.keys(source).length !== keys.length || Object.keys(source).some((key) => !keys.includes(key))
    || typeof source.compactLayout !== "boolean" || typeof source.sidebarRight !== "boolean" || typeof source.hudMode !== "boolean"
    || !Number.isSafeInteger(source.sidebarWidth) || (source.sidebarWidth as number) < 180 || (source.sidebarWidth as number) > 360
    || !Number.isSafeInteger(source.inspectorWidth) || (source.inspectorWidth as number) < 280 || (source.inspectorWidth as number) > 520) {
    throw new Error("Dragons config desktop appearance contains invalid values or keys.");
  }
  return { compactLayout: source.compactLayout, sidebarRight: source.sidebarRight, hudMode: source.hudMode,
    sidebarWidth: source.sidebarWidth as number, inspectorWidth: source.inspectorWidth as number,
    ...("customization" in source ? { customization: parseDesktopCustomization(source.customization) } : {}) };
}

export type DragonsConfig = {
  desktop?: { appearance: DesktopAppearance; subagentModel?: SubagentModelSelection };
  version?: 1;
  provider?: ProviderId;
  /** Legacy global model value retained for existing local configuration. */
  model?: string;
  models?: Partial<Record<ProviderId, string>>;
  /** Selected non-default OS credential slot per API-key provider; values are references, never keys. */
  apiKeySlots?: Partial<Record<ApiKeyProvider, string>>;
  reasoning?: ReasoningPreferences;
  /** Explicit consent: fallback may disclose request/context to the listed providers. */
  fallback?: { enabled: boolean; consent: "allow-context-sharing"; targets: { provider: ProviderId; model: string }[] };
  /** Explicit credential-free OpenAI-compatible local-runtime endpoint. */
  localEndpoint?: string;
  maxTurns?: number;
  maxToolOutputBytes?: number;
  shellTimeoutMilliseconds?: number;
  /** Trusted host chooses the shell backend; provider tool calls cannot override it. */
  execution?: ExecutionConfig;
  /** Explicit isolated-browser image and allowed HTTPS origins; absent means disabled. */
  browser?: BrowserConfig;
  contextBudgetChars?: number;
  retryMaxAttempts?: number;
  /** Explicit, app-owned stdio or Streamable HTTP MCP servers. Never auto-connected or persisted in sessions. */
  mcpServers?: McpServerConfig[];
  lsp?: LspConfig;
};

export type ConfigPathOptions = { platform?: NodeJS.Platform; homeDirectory?: string; xdgConfigHome?: string; appData?: string };
const ALLOWED = new Set<keyof DragonsConfig>(["desktop", "version", "provider", "model", "models", "apiKeySlots", "reasoning", "fallback", "localEndpoint", "maxTurns", "maxToolOutputBytes", "shellTimeoutMilliseconds", "execution", "browser", "contextBudgetChars", "retryMaxAttempts", "mcpServers", "lsp"]);

export function getDragonsConfigPath(options: ConfigPathOptions = {}): string {
  const platform = options.platform ?? process.platform;
  const home = options.homeDirectory ?? process.env.HOME ?? process.env.USERPROFILE;
  if (!home) throw new Error("Unable to determine a home directory for Dragons config.");
  if (platform === "darwin") return joinPlatformPath(platform, home, "Library", "Application Support", "Dragons Agent", "config.json");
  if (platform === "win32") return joinPlatformPath(platform, options.appData ?? process.env.APPDATA ?? home, "Dragons Agent", "config.json");
  return joinPlatformPath(platform, options.xdgConfigHome ?? process.env.XDG_CONFIG_HOME ?? joinPlatformPath(platform, home, ".config"), "dragons-agent", "config.json");
}
function positiveInteger(value: unknown, key: string): number {
  if (!Number.isSafeInteger(value) || (value as number) < 1) throw new Error(`Dragons config ${key} must be a positive integer.`);
  return value as number;
}
function validLocalEndpoint(value: unknown): string {
  if (typeof value !== "string" || !value.trim() || value.length > 2_048) throw new Error("Dragons config localEndpoint must be a bounded non-empty URL.");
  let endpoint: URL;
  try { endpoint = new URL(value.trim()); } catch { throw new Error("Dragons config localEndpoint must be a valid URL."); }
  const loopbackHttp = endpoint.protocol === "http:" && (endpoint.hostname === "127.0.0.1" || endpoint.hostname === "[::1]" || endpoint.hostname === "::1");
  if ((endpoint.protocol !== "https:" && !loopbackHttp) || endpoint.username || endpoint.password || endpoint.search || endpoint.hash) {
    throw new Error("Dragons config localEndpoint must be credential-free HTTPS or literal loopback HTTP.");
  }
  return endpoint.toString().replace(/\/$/, "");
}
export function parseDragonsConfig(value: unknown, providerIds: readonly ProviderId[] = DEFAULT_PROVIDER_IDS): DragonsConfig {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Dragons config must be a JSON object.");
  const source = value as Record<string, unknown>;
  for (const key of Object.keys(source)) if (!ALLOWED.has(key as keyof DragonsConfig)) throw new Error(`Unknown Dragons config key: ${key}`);
  const config: DragonsConfig = {};
  if (source.desktop !== undefined) {
    const desktop = source.desktop as Record<string, unknown>;
    if (!desktop || typeof desktop !== "object" || Array.isArray(desktop)
      || Object.keys(desktop).some((key) => key !== "appearance" && key !== "subagentModel")
      || !Object.hasOwn(desktop, "appearance")) throw new Error("Dragons config desktop has invalid keys.");
    config.desktop = { appearance: parseDesktopAppearance(desktop.appearance),
      ...(Object.hasOwn(desktop, "subagentModel") ? { subagentModel: parseSubagentModelSelection(desktop.subagentModel, providerIds) } : {}) };
  }
  if (source.version !== undefined) {
    if (source.version !== 1) throw new Error("Dragons config version must be 1.");
    config.version = 1;
  }
  if (source.provider !== undefined) { if (typeof source.provider !== "string" || !providerIds.includes(source.provider)) throw new Error("Dragons config provider must be a registered provider."); config.provider = source.provider; }
  if (source.model !== undefined) { if (!isCatalogueModelId(source.model)) throw new Error("Dragons config model must be a bounded safe exact model ID."); config.model = source.model; }
  if (source.models !== undefined) {
    if (!source.models || typeof source.models !== "object" || Array.isArray(source.models)) throw new Error("Dragons config models must be an object.");
    const models = source.models as Record<string, unknown>;
    for (const [provider, model] of Object.entries(models)) {
      if (!providerIds.includes(provider) || !isCatalogueModelId(model)) {
        throw new Error("Dragons config models must contain non-empty supported provider model values.");
      }
    }
    config.models = { ...models } as DragonsConfig["models"];
  }
  if (source.apiKeySlots !== undefined) {
    if (!source.apiKeySlots || typeof source.apiKeySlots !== "object" || Array.isArray(source.apiKeySlots)) throw new Error("Dragons config apiKeySlots must be an object.");
    const slots = source.apiKeySlots as Record<string, unknown>;
    for (const [provider, slot] of Object.entries(slots)) {
      if (!providerIds.includes(provider) || !isApiKeyProvider(provider) || !isApiKeySlot(slot)) {
        throw new Error("Dragons config apiKeySlots must contain registered API-key providers and safe slot IDs.");
      }
    }
    config.apiKeySlots = { ...slots } as DragonsConfig["apiKeySlots"];
  }
  if (source.fallback !== undefined) {
    const f = source.fallback as Record<string, unknown>;
    if (!f || typeof f !== "object" || Array.isArray(f)
      || Object.keys(f).some((key) => !["enabled", "consent", "targets"].includes(key))
      || typeof f.enabled !== "boolean" || f.consent !== "allow-context-sharing"
      || !Array.isArray(f.targets) || f.targets.length > 3 || (f.enabled && !f.targets.length)) {
      throw new Error("Dragons config fallback requires explicit context-sharing consent and at most three targets.");
    }
    const seen = new Set<string>();
    const targets = f.targets.map((target: unknown) => {
      const t = target as Record<string, unknown>;
      if (!t || typeof t !== "object" || Array.isArray(t)
        || Object.keys(t).some((key) => key !== "provider" && key !== "model")
        || typeof t.provider !== "string" || !providerIds.includes(t.provider) || !isCatalogueModelId(t.model)) {
        throw new Error("Dragons config fallback target must be an exact registered provider/model ID.");
      }
      const key = JSON.stringify([t.provider, t.model]);
      if (seen.has(key)) throw new Error("Dragons config fallback contains duplicate targets.");
      seen.add(key);
      return { provider: t.provider, model: t.model as string };
    });
    config.fallback = { enabled: f.enabled, consent: "allow-context-sharing", targets };
  }
  if (source.reasoning !== undefined) config.reasoning = parseReasoningPreferences(source.reasoning, providerIds);
  if (source.localEndpoint !== undefined) config.localEndpoint = validLocalEndpoint(source.localEndpoint);
  if (source.execution !== undefined) config.execution = parseExecutionConfig(source.execution);
  if (source.browser !== undefined) config.browser = parseBrowserConfig(source.browser);
  if (source.lsp !== undefined) config.lsp = parseLspConfig(source.lsp);
  if (source.mcpServers !== undefined) config.mcpServers = parseMcpServerConfigs(source.mcpServers);
  for (const key of ["maxTurns", "maxToolOutputBytes", "shellTimeoutMilliseconds", "contextBudgetChars", "retryMaxAttempts"] as const) if (source[key] !== undefined) config[key] = positiveInteger(source[key], key);
  return config;
}
export const MAX_DRAGONS_CONFIG_BYTES = 1_048_576;
export type DragonsConfigSnapshot = { config: DragonsConfig; revision: string };
const configWrites = new Map<string, Promise<unknown>>();
const missingFile = (error: unknown): boolean => !!error && typeof error === "object" && "code" in error && error.code === "ENOENT";
const revisionOf = (bytes: string | Buffer): string => createHash("sha256").update(bytes).digest("hex");

/** The host owns ancestor selection; reject links at the config file/profile-directory boundary. */
async function checkConfigPath(configPath: string): Promise<void> {
  for (const [path, file] of [[resolve(configPath), true], [dirname(resolve(configPath)), false]] as const) {
    try {
      const stat = await lstat(path);
      if (stat.isSymbolicLink() || (file ? !stat.isFile() : !stat.isDirectory())) throw new Error("Dragons config path must not contain links or special files.");
    } catch (error) { if (!missingFile(error)) throw error; }
  }
}

// Canonicalize the existing ancestor for serialization, allowing OS-owned aliases such as /var.
async function configLockKey(path: string): Promise<string> {
  try { return await realpath(path); }
  catch (error) {
    if (!missingFile(error)) throw error;
    const parent = dirname(path);
    if (parent === path) throw error;
    return join(await configLockKey(parent), basename(path));
  }
}

/** Bounded, no-follow read; missing means defaults, malformed never means reset. */
export async function readDragonsConfigSnapshot(configPath = getDragonsConfigPath(), providerIds: readonly ProviderId[] = DEFAULT_PROVIDER_IDS): Promise<DragonsConfigSnapshot> {
  await checkConfigPath(configPath);
  let handle;
  try { handle = await open(configPath, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK); }
  catch (error) {
    if (missingFile(error)) return { config: {}, revision: revisionOf("missing Dragons config") };
    throw error;
  }
  try {
    const stat = await handle.stat();
    if (!stat.isFile() || stat.size > MAX_DRAGONS_CONFIG_BYTES) throw new Error("Dragons config exceeds the file bound.");
    const buffer = Buffer.alloc(MAX_DRAGONS_CONFIG_BYTES + 1);
    let size = 0;
    for (;;) {
      const { bytesRead } = await handle.read(buffer, size, buffer.length - size, size);
      size += bytesRead;
      if (size > MAX_DRAGONS_CONFIG_BYTES) throw new Error("Dragons config exceeds the file bound.");
      if (!bytesRead) break;
    }
    const bytes = buffer.subarray(0, size);
    return { config: parseDragonsConfig(JSON.parse(bytes.toString("utf8")) as unknown, providerIds), revision: revisionOf(bytes) };
  } finally { await handle.close(); }
}

export async function loadDragonsConfig(configPath = getDragonsConfigPath(), providerIds: readonly ProviderId[] = DEFAULT_PROVIDER_IDS): Promise<DragonsConfig> {
  return (await readDragonsConfigSnapshot(configPath, providerIds)).config;
}

async function serializeConfig<T>(configPath: string, operation: () => Promise<T>): Promise<T> {
  await checkConfigPath(configPath);
  const key = await configLockKey(resolve(configPath));
  const pending = (configWrites.get(key) ?? Promise.resolve()).catch(() => {}).then(async () => {
    await checkConfigPath(configPath);
    await mkdir(dirname(key), { recursive: true, mode: 0o700 });
    const lockPath = `${key}.write-lock`;
    let lock;
    try { lock = await open(lockPath, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o600); }
    catch { throw new Error("Dragons config write lock is unavailable. Close other writers; after a crashed writer, remove its config.json.write-lock only when no Dragons process is running."); }
    const identity = await lock.stat();
    try { return await operation(); }
    finally {
      await lock.close().catch(() => {});
      // Never steal crash leftovers or delete a replacement owned by another writer.
      // Cleanup failure blocks future writes; it cannot undo a successful commit.
      await (async () => {
        const current = await lstat(lockPath);
        if (!current.isSymbolicLink() && current.dev === identity.dev && current.ino === identity.ino) await rm(lockPath);
      })().catch(() => {});
    }
  });
  configWrites.set(key, pending);
  void pending.finally(() => { if (configWrites.get(key) === pending) configWrites.delete(key); }).catch(() => {});
  return pending;
}

async function writeConfig(config: DragonsConfig, configPath: string, providerIds: readonly ProviderId[], beforeCommit?: () => void | Promise<void>): Promise<DragonsConfigSnapshot> {
  const valid = parseDragonsConfig(config, providerIds);
  const content = `${JSON.stringify(valid, null, 2)}\n`;
  if (Buffer.byteLength(content) > MAX_DRAGONS_CONFIG_BYTES) throw new Error("Dragons config exceeds the file bound.");
  const directory = dirname(configPath);
  await checkConfigPath(configPath);
  await mkdir(directory, { recursive: true, mode: 0o700 });
  await checkConfigPath(configPath);
  const pinnedDirectory = await realpath(directory);
  await chmod(directory, 0o700);
  const temporary = `${configPath}.${randomUUID()}.tmp`;
  try {
    await writeFile(temporary, content, { mode: 0o600, flag: "wx" });
    await checkConfigPath(configPath);
    if (await realpath(directory) !== pinnedDirectory) throw new Error("Dragons config directory changed.");
    await beforeCommit?.();
    // Atomic replacement is the commit point. No fallible chmod after a successful commit.
    await rename(temporary, configPath);
    return { config: valid, revision: revisionOf(content) };
  } finally { await rm(temporary, { force: true }); }
}

/** Shared transaction for preference writers: process queue plus fail-closed interprocess lock. */
export function updateDragonsConfig(configPath: string = getDragonsConfigPath(), providerIds: readonly ProviderId[] = DEFAULT_PROVIDER_IDS,
  update: (current: DragonsConfig, revision: string) => DragonsConfig | Promise<DragonsConfig>, assertOpen?: () => void): Promise<DragonsConfigSnapshot> {
  return serializeConfig(configPath, async () => {
    assertOpen?.();
    const before = await readDragonsConfigSnapshot(configPath, providerIds);
    assertOpen?.();
    const next = await update(before.config, before.revision);
    assertOpen?.();
    return writeConfig(next, configPath, providerIds, async () => {
      const current = await readDragonsConfigSnapshot(configPath, providerIds);
      if (current.revision !== before.revision) throw new Error("Dragons config revision is stale.");
      assertOpen?.();
    });
  });
}

export async function saveDragonsConfig(config: DragonsConfig, configPath = getDragonsConfigPath(), providerIds: readonly ProviderId[] = DEFAULT_PROVIDER_IDS): Promise<void> {
  await serializeConfig(configPath, () => writeConfig(config, configPath, providerIds));
}
