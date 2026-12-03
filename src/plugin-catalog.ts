import { createHash, randomUUID } from "node:crypto";
import { lstat, mkdir, opendir, rename, rmdir, unlink } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { AgentTool } from "./tools.js";
import { decodePluginManifest, PluginRegistry, type PluginManifest, type PluginToolFactory } from "./plugins.js";
import { validatePluginUiContribution, type PluginUiContribution } from "./desktop/plugin-ui.js";
import { withStoreMutationLock } from "./store-mutation-lock.js";
import { validatePluginManagementRequest, validatePluginManagementResult, type PluginManagementEntry,
  type PluginManagementInstalledState, type PluginManagementMutation, type PluginManagementResult,
  type PluginManagementTarget, type PluginManagementUiState } from "./plugin-management-contracts.js";
import { checkDirectory, missing, pluginDirectory, pluginFail, readPluginEnablement, readPluginFile,
  samePin, syncPluginDirectory, writePluginEnablement, writePluginFile, type PluginEnablementStore } from "./plugin-storage.js";

export type ReviewedPlugin = Readonly<{ id: string; version: string; sha256: string; name: string }>;

// Reviewed in the repository; no external registry, script loader or dynamic import.
const REVIEWED: readonly ReviewedPlugin[] = Object.freeze([
  Object.freeze({ id: "hello", version: "1.0.0", sha256: "c4a3582773e4f7d75ed5c087b92c87a4f936cc8fc3773e676c7eb9ef59145dbb", name: "Reviewed Hello" }),
  Object.freeze({ id: "hello", version: "1.1.0", sha256: "b6e84bdac9f252cb7e9be10280334ab1f85bcaf7f4f610d00d192380e4c0255c", name: "Reviewed Hello" }),
]);

const helloTools: PluginToolFactory = (): readonly AgentTool[] => [{
  name: "greet",
  description: "Return a greeting for a short name.",
  operation: "EXECUTE",
  inputSchema: { type: "object", properties: { name: { type: "string" } }, required: ["name"], additionalProperties: false },
  async execute(input) {
    const name = (input as { name?: unknown }).name;
    if (typeof name !== "string" || !/^[a-zA-Z ]{1,80}$/.test(name)) return { ok: false, output: "Name must be 1–80 ASCII letters/spaces." };
    return { ok: true, output: `Hello, ${name}!` };
  },
}];
const TRUSTED_FACTORIES: Readonly<Record<string, PluginToolFactory>> = Object.freeze({ hello: helloTools });

// Host-authored presentation metadata only. Package manifests cannot specify UI code,
// HTML, URLs, CSS, or new renderer entry points. A reviewed version is required below.
const REVIEWED_UI: Readonly<Record<string, unknown>> = Object.freeze({
  "hello@1.1.0": {
    pluginId: "hello", version: "1.1.0",
    panels: [{ id: "greeting", title: "Reviewed Hello", slot: "sidebar", body: "A reviewed greeting tool is available." }],
    slots: [{ id: "hello-status", slot: "status", text: "Hello plugin installed" }],
    theme: { accent: "#398675" }, layout: { preset: "default" },
  },
});

function pinned(id: string, version?: string): ReviewedPlugin {
  const entry = REVIEWED.find((item) => item.id === id && (version === undefined || item.version === version));
  if (!entry) return pluginFail("NOT_FOUND");
  return entry;
}

function digest(bytes: Buffer): string {
  return createHash("sha256").update(bytes).digest("hex");
}

async function checkedManifest(path: string, entry: ReviewedPlugin): Promise<{ bytes: Buffer; manifest: PluginManifest }> {
  // Package managers may hardlink published files into their stores. The pinned digest authenticates this source;
  // installed metadata remains unlinked and is never adopted from a package-manager store.
  const bytes = await readPluginFile(path, true);
  if (digest(bytes) !== entry.sha256) pluginFail("SOURCE_CHANGED");
  const manifest = decodePluginManifest(bytes);
  if (manifest.id !== entry.id || manifest.version !== entry.version || manifest.name !== entry.name) {
    throw new Error("Catalog manifest identity does not match its reviewed entry.");
  }
  return { bytes, manifest };
}

const targetOf = (entry: ReviewedPlugin): PluginManagementTarget => ({ source: "bundled", id: entry.id, version: entry.version, sha256: entry.sha256 });
const checkCancelled = (signal?: AbortSignal): void => { if (signal?.aborted) pluginFail("CANCELLED"); };
/** One future run's tools, never a mutable register-only registry shared across runs. */
export type ReviewedPluginSnapshot = Readonly<{ enablementRevision: string | null; tools: readonly AgentTool[] }>;
function freezeData<T>(value: T): T {
  if (value && typeof value === "object") { for (const child of Object.values(value)) freezeData(child); Object.freeze(value); }
  return value;
}

/** Host-owned metadata lifecycle. Factories are compiled here, never loaded from installation files. */
export class ReviewedPluginCatalog {
  private readonly root: string;
  private readonly profile: string;
  constructor(root: string) {
    if (!root) throw new Error("An explicit host-owned plugin root is required.");
    this.root = resolve(root); this.profile = dirname(this.root);
  }
  list(): ReviewedPlugin[] { return REVIEWED.map((entry) => ({ ...entry })); }
  private async source(entry: ReviewedPlugin): Promise<{ bytes: Buffer; manifest: PluginManifest }> {
    return checkedManifest(fileURLToPath(new URL(`../catalog/plugins/${entry.id}/${entry.version}/plugin.json`, import.meta.url)), entry);
  }
  private async inspect(id: string): Promise<PluginManagementInstalledState> {
    pinned(id);
    if (!await pluginDirectory(this.profile) || !await pluginDirectory(this.root)) return { state: "not_installed" };
    const directory = join(this.root, id);
    try { await lstat(directory); } catch (error) { if (missing(error)) return { state: "not_installed" }; throw error; }
    try {
      if (!(await lstat(directory)).isDirectory()) pluginFail("CORRUPT_INSTALLATION");
      // Stop at the first foreign entry rather than allocate an unbounded directory listing.
      for await (const entry of await opendir(directory, { bufferSize: 2 })) {
        if (entry.name !== "plugin.json") return { state: "locally_modified", reason: "FOREIGN_FILES" };
      }
      const bytes = await readPluginFile(join(directory, "plugin.json"));
      const manifest = decodePluginManifest(bytes);
      if (manifest.id !== id) pluginFail("CORRUPT_INSTALLATION");
      const known = REVIEWED.find((entry) => entry.id === id && entry.version === manifest.version);
      if (!known) return { state: "locally_modified", reason: "UNMANAGED" };
      return digest(bytes) === known.sha256 ? { state: "installed_unchanged", revision: targetOf(known) }
        : { state: "locally_modified", reason: "CONTENT_CHANGED" };
    } catch { return { state: "unavailable", reason: "CORRUPT_INSTALLATION" }; }
  }
  private requireInstalled(state: PluginManagementInstalledState): PluginManagementTarget {
    if (state.state === "locally_modified") return pluginFail("MODIFIED_INSTALLATION");
    if (state.state === "unavailable") return pluginFail(state.reason);
    if (state.state !== "installed_unchanged") return pluginFail("CONFLICT");
    return state.revision;
  }
  private factory(target: PluginManagementTarget): PluginToolFactory {
    const reviewed = REVIEWED.find((entry) => samePin(targetOf(entry), target));
    const factory = reviewed && Object.hasOwn(TRUSTED_FACTORIES, target.id) ? TRUSTED_FACTORIES[target.id] : undefined;
    if (!factory) return pluginFail("FACTORY_UNAVAILABLE");
    return factory;
  }
  private async entry(entry: ReviewedPlugin, store: PluginEnablementStore): Promise<PluginManagementEntry> {
    const target = targetOf(entry);
    let sourceState: PluginManagementEntry["sourceState"] = "available";
    try { await this.source(entry); } catch { sourceState = "unavailable"; }
    const installed = await this.inspect(entry.id);
    const enabled = store.enabled.find((item) => item.id === entry.id);
    let enablement: PluginManagementEntry["enablement"] = { state: "disabled" };
    if (enabled) {
      if (installed.state === "not_installed") enablement = { state: "invalidated", target: enabled, reason: "NOT_INSTALLED" };
      else if (installed.state !== "installed_unchanged" || !samePin(installed.revision, enabled)) enablement = { state: "invalidated", target: enabled, reason: "INSTALLATION_CHANGED" };
      else {
        try { this.factory(enabled); await this.source(pinned(enabled.id, enabled.version)); enablement = { state: "enabled", target: enabled }; }
        catch { enablement = { state: "invalidated", target: enabled, reason: "FACTORY_UNAVAILABLE" }; }
      }
    }
    let ui: PluginManagementUiState = { state: "none" };
    if (installed.state === "installed_unchanged") {
      const pin = installed.revision;
      const data = REVIEWED_UI[`${pin.id}@${pin.version}`];
      if (data !== undefined) {
        try {
          const { manifest } = await this.source(pinned(pin.id, pin.version));
          const validated = validatePluginUiContribution(data, manifest);
          ui = { state: "visible", target: pin, contribution: { pluginId: pin.id, version: pin.version,
            panels: validated.panels, slots: validated.slots,
            appearance: validated.theme ? { state: "unsupported", reason: "ACCENT_NOT_SUPPORTED" } : { state: "none" },
            layout: !validated.layout ? { state: "none" } : validated.layout.preset === "split"
              ? { state: "unsupported", reason: "SPLIT_NOT_SUPPORTED" } : { state: "supported", preset: validated.layout.preset } } };
        } catch { ui = { state: "unavailable", reason: "INVALID_UI" }; }
      }
    }
    return { target, sourceState, installed, enablement, ui };
  }
  async listInstalled(): Promise<PluginManifest[]> {
    const result: PluginManifest[] = [];
    for (const id of new Set(REVIEWED.map((entry) => entry.id))) {
      const state = await this.inspect(id);
      if (state.state === "not_installed") continue;
      const pin = this.requireInstalled(state);
      result.push((await this.source(pinned(pin.id, pin.version))).manifest);
    }
    return result;
  }
  async listInstalledUi(): Promise<PluginUiContribution[]> {
    return (await this.listInstalled()).flatMap((manifest) => {
      const data = REVIEWED_UI[`${manifest.id}@${manifest.version}`];
      return data === undefined ? [] : [validatePluginUiContribution(data, manifest)];
    });
  }
  async install(id: string, version: string): Promise<PluginManifest> { return this.legacy("install", id, version); }
  async update(id: string, version: string): Promise<PluginManifest> { return this.legacy("update", id, version); }
  async remove(id: string): Promise<void> { await this.legacy("remove", id); }
  async activate(id: string, registry: PluginRegistry): Promise<void> {
    pinned(id);
    if (!await pluginDirectory(this.profile)) pluginFail("CONFLICT");
    // Explicit SDK activation is separate from persisted product enablement.
    await withStoreMutationLock(this.profile, ".plugins.lock", async () => {
      const pin = this.requireInstalled(await this.inspect(id));
      registry.register((await this.source(pinned(pin.id, pin.version))).manifest, this.factory(pin));
    });
  }
  private async legacy(action: "install" | "update" | "remove", id: string, version?: string): Promise<PluginManifest> {
    pinned(id, version);
    await pluginDirectory(this.profile, true);
    return withStoreMutationLock(this.profile, ".plugins.lock", async () => {
      const state = await this.inspect(id);
      const current = state.state === "not_installed" ? null : this.requireInstalled(state);
      const selected = targetOf(pinned(id, version ?? current?.version));
      const { manifest } = await this.source(pinned(id, selected.version));
      if (action === "update" && current && samePin(selected, current)) return manifest;
      const store = await readPluginEnablement(this.profile);
      const request = validatePluginManagementRequest({ action, scope: "PROFILE", target: selected, expectedInstalled: action === "install" ? null : current,
        expectedEnabled: store.enabled.find((item) => item.id === id) ?? null, expectedEnablementRevision: store.revision, confirmed: true });
      if (request.action === "list" || request.action === "show") return pluginFail("INVALID_MESSAGE");
      await this.mutate(request);
      return manifest;
    });
  }
  /** Product READ never creates roots/locks. Only confirmed mutations create profile state. */
  async request(input: unknown, signal?: AbortSignal, beforeCommit?: () => Promise<void>): Promise<PluginManagementResult> {
    const request = validatePluginManagementRequest(input);
    checkCancelled(signal);
    let result: PluginManagementResult;
    if (request.action === "list" || request.action === "show") {
      const store = await readPluginEnablement(this.profile);
      if (request.action === "list") {
        const rows = new Map<string, PluginManagementEntry>();
        const entries: PluginManagementEntry[] = [];
        for (const reviewed of REVIEWED) {
          const row = await this.entry(reviewed, store);
          const previous = rows.get(reviewed.id);
          if (previous) entries.push({ ...row, installed: previous.installed, enablement: previous.enablement, ui: previous.ui });
          else { rows.set(reviewed.id, row); entries.push(row); }
        }
        result = { ok: true, action: "list", source: "bundled", scope: "PROFILE", enablementRevision: store.revision, entries };
      } else {
        const reviewed = pinned(request.id, request.version);
        result = { ok: true, action: "show", scope: "PROFILE", enablementRevision: store.revision,
          manifest: (await this.source(reviewed)).manifest, entry: await this.entry(reviewed, store) };
      }
      checkCancelled(signal);
    } else {
      await pluginDirectory(this.profile, true);
      result = await withStoreMutationLock(this.profile, ".plugins.lock", () => this.mutate(request, signal, beforeCommit));
    }
    return validatePluginManagementResult(result, request);
  }
  private async mutate(request: PluginManagementMutation, signal?: AbortSignal, beforeCommit?: () => Promise<void>): Promise<PluginManagementResult> {
    const reviewed = pinned(request.target.id, request.target.version);
    if (!samePin(targetOf(reviewed), request.target)) pluginFail("CONFLICT");
    const { bytes } = await this.source(reviewed);
    const parent = await pluginDirectory(this.profile);
    const root = await pluginDirectory(this.root);
    const store = await readPluginEnablement(this.profile);
    const previousEnabled = store.enabled.find((item) => item.id === request.target.id) ?? null;
    const verify = async (): Promise<void> => {
      await checkDirectory(this.profile, parent); await checkDirectory(this.root, root);
      const state = await this.inspect(request.target.id);
      const current = state.state === "not_installed" ? null : this.requireInstalled(state);
      if (!samePin(current, request.expectedInstalled) || !samePin(previousEnabled, request.expectedEnabled)
        || store.revision !== request.expectedEnablementRevision) pluginFail("CONFLICT");
      if (JSON.stringify(await readPluginEnablement(this.profile)) !== JSON.stringify(store)) pluginFail("CONFLICT");
      await this.source(reviewed);
    };
    await verify();
    if (request.action === "enable") this.factory(request.target); // Lookup only; never invoke a factory here.
    checkCancelled(signal);
    const enabled = store.enabled.filter((item) => item.id !== request.target.id);
    if (request.action === "enable") enabled.push(request.target);
    // Durable revocation/generation FIRST. Failure later means partial lifecycle failure, never rollback.
    const revision = await writePluginEnablement(this.profile, store, enabled, async () => {
      checkCancelled(signal); await beforeCommit?.(); checkCancelled(signal); await verify(); checkCancelled(signal);
    }, () => checkCancelled(signal));
    try {
      if (request.action === "install" || request.action === "update" || request.action === "remove") {
        await checkDirectory(this.profile, parent); await checkDirectory(this.root, root);
        const state = await this.inspect(request.target.id);
        const current = state.state === "not_installed" ? null : this.requireInstalled(state);
        if (!samePin(current, request.expectedInstalled)) pluginFail("CONFLICT");
        await this.source(reviewed);
        await this.commitInstallation(request, bytes);
      }
    } catch { return pluginFail("UNAVAILABLE"); }
    return { ok: true, action: request.action, scope: "PROFILE", target: request.target, previous: request.expectedInstalled,
      current: request.action === "remove" ? null : request.target, previousEnabled,
      currentEnabled: request.action === "enable" ? request.target : null, enablementRevision: revision };
  }
  /** Trusted-host specialization seam; never reachable from request data. */
  protected async commitInstallation(request: PluginManagementMutation, bytes: Buffer): Promise<void> {
    await pluginDirectory(this.root, true);
    const directory = join(this.root, request.target.id);
    const temporary = join(this.root, `.plugin-${randomUUID()}`);
    if (request.action === "install") {
      await mkdir(temporary, { mode: 0o700 });
      try {
        await writePluginFile(join(temporary, "plugin.json"), bytes); await syncPluginDirectory(temporary);
        try { await lstat(directory); pluginFail("CONFLICT"); } catch (error) { if (!missing(error)) throw error; }
        await rename(temporary, directory);
      } finally { await unlink(join(temporary, "plugin.json")).catch(() => undefined); await rmdir(temporary).catch(() => undefined); }
    } else if (request.action === "update") {
      try {
        await writePluginFile(temporary, bytes);
        if (!samePin(this.requireInstalled(await this.inspect(request.target.id)), request.expectedInstalled)) pluginFail("CONFLICT");
        await rename(temporary, join(directory, "plugin.json")); await syncPluginDirectory(directory);
      } finally { await unlink(temporary).catch(() => undefined); }
    } else if (request.action === "remove") {
      if (!samePin(this.requireInstalled(await this.inspect(request.target.id)), request.expectedInstalled)) pluginFail("CONFLICT");
      await rename(directory, temporary);
      // Never recursively delete unexpected files, including during best-effort tombstone cleanup.
      await unlink(join(temporary, "plugin.json")).catch(() => undefined); await rmdir(temporary).catch(() => undefined);
    }
    await syncPluginDirectory(this.root);
  }
  async snapshot(signal?: AbortSignal, beforeCompose?: () => Promise<void>): Promise<ReviewedPluginSnapshot> {
    checkCancelled(signal);
    if (!await pluginDirectory(this.profile)) {
      // An empty snapshot still needs host lifetime/admission checks, without mkdir for a missing profile.
      await beforeCompose?.(); checkCancelled(signal);
      if (!await pluginDirectory(this.profile)) return Object.freeze({ enablementRevision: null, tools: Object.freeze([]) });
      // A profile created during admission must be inspected under the normal lock, not assumed empty.
    }
    return withStoreMutationLock(this.profile, ".plugins.lock", async () => {
      const store = await readPluginEnablement(this.profile);
      const registry = new PluginRegistry();
      for (const target of store.enabled) {
        const factory = this.factory(target);
        if (!samePin(this.requireInstalled(await this.inspect(target.id)), target)) pluginFail("CONFLICT");
        registry.register((await this.source(pinned(target.id, target.version))).manifest, factory);
      }
      await beforeCompose?.(); checkCancelled(signal);
      if (JSON.stringify(await readPluginEnablement(this.profile)) !== JSON.stringify(store)) pluginFail("CONFLICT");
      for (const target of store.enabled) {
        if (!samePin(this.requireInstalled(await this.inspect(target.id)), target)) pluginFail("CONFLICT");
        await this.source(pinned(target.id, target.version));
      }
      return freezeData({ enablementRevision: store.revision, tools: registry.tools() });
    });
  }
}
