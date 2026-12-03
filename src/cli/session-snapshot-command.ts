import { isSessionId, type SessionStore } from "../session-store.js";
import { isCatalogueModelId } from "../provider/model-catalogue.js";
import type { ProviderRegistry } from "../provider/registry.js";
import { createSessionSnapshotService, type SessionSnapshotServiceOptions } from "../session-snapshot-service.js";
import { SessionSnapshotContractError, type SessionSnapshotResult, type SessionSnapshotSelection } from "../session-snapshot-contracts.js";
import { formatSessionSnapshotContext } from "../session-snapshot-context.js";

export const SNAPSHOT_USAGE = "dragons sessions snapshot SOURCE [--preview] [--provider ID] [--model MODEL]; non-TTY fork: --yes --expected-digest <64hex> --expected-binding <64hex>. No cross-process tokens.";
export const SNAPSHOT_RETENTION_NOTICE = "Snapshot advisory remains after /clear and is resent on EVERY model request, including tool turns/retries, increasing input/context usage and potentially billed tokens. /new starts without imported snapshot context; a new snapshot fork copies only current messages, not inherited snapshot history.\n";
export type SessionSnapshotCliCommand = {
  kind: "session-snapshot"; sourceId: string; preview: boolean; yes: boolean;
  provider?: string; model?: string; expectedDigest?: string; expectedBinding?: string;
};
export function parseSessionSnapshotCommand(args: string[], providers: readonly string[]): SessionSnapshotCliCommand {
  const invalid = (): never => { throw new Error(`Use ${SNAPSHOT_USAGE}`); };
  const sourceId = args[0]; if (!sourceId || !isSessionId(sourceId)) return invalid();
  const result: SessionSnapshotCliCommand = { kind: "session-snapshot", sourceId, preview: false, yes: false };
  const seen = new Set<string>();
  for (let index = 1; index < args.length; index++) {
    const flag = args[index]!;
    if (seen.has(flag)) return invalid(); seen.add(flag);
    if (flag === "--preview") { result.preview = true; continue; }
    if (flag === "--yes") { result.yes = true; continue; }
    if (!["--provider", "--model", "--expected-digest", "--expected-binding"].includes(flag)) return invalid();
    const value = args[++index]; if (!value || value.startsWith("--")) return invalid();
    if (flag === "--provider") { if (!providers.includes(value)) return invalid(); result.provider = value; }
    if (flag === "--model") { if (!isCatalogueModelId(value)) return invalid(); result.model = value; }
    if (flag === "--expected-digest" || flag === "--expected-binding") {
      if (!/^[a-f0-9]{64}$/.test(value)) return invalid();
      if (flag === "--expected-digest") result.expectedDigest = value; else result.expectedBinding = value;
    }
  }
  const hashes = result.expectedDigest !== undefined || result.expectedBinding !== undefined;
  if (result.preview && (result.yes || hashes)) return invalid();
  if ((result.yes || hashes) && !(result.yes && result.expectedDigest && result.expectedBinding)) return invalid();
  return result;
}

export class SnapshotCommitUnknownError extends Error {
  readonly code = "COMMIT_UNKNOWN";
  constructor(readonly targetId: string) {
    super(`Snapshot publication COMMIT_UNKNOWN: target ${targetId}. Do not retry or delete publication evidence; explicit inspection is required.`);
  }
}

/** Dedicated sessionless CLI invocation. No runtime/run/attachment exists in this branch.
 * All dependencies below are host-owned, not parsed request fields. Configuration and
 * provider policy are captured for this invocation; a later invocation gets a fresh scope. */
export async function runSessionSnapshotCommand(options: {
  command: SessionSnapshotCliCommand; store: SessionStore; workspace: string; profileDirectory: string;
  providers: ProviderRegistry; defaultSelection: SessionSnapshotSelection; configuredModels?: Readonly<Partial<Record<string, string>>>;
  interactive: boolean; confirm(): Promise<boolean>; write(text: string): void; signal?: AbortSignal;
  /** Existing service fault seam, host-test only; never exposed by the CLI parser. */
  publication?: SessionSnapshotServiceOptions["publication"];
}): Promise<SessionSnapshotResult | undefined> {
  const { command, signal, write } = options;
  if (!command.preview && !options.interactive && !(command.yes && command.expectedDigest && command.expectedBinding)) {
    throw new SessionSnapshotContractError("CONFIRMATION_REQUIRED");
  }
  // Snapshot the trusted policy rather than retaining caller-mutable config objects.
  const defaults = { ...options.defaultSelection }; const configured = { ...options.configuredModels };
  const policy = new Map(options.providers.ids().map(id => {
    const descriptor = options.providers.get(id);
    return [id, { defaultModel: configured[id] ?? (id === defaults.provider ? defaults.model : descriptor.defaultModel),
      allowed: new Set([descriptor.defaultModel, ...(descriptor.modelCatalogue ?? []), ...(configured[id] ? [configured[id]!] : []),
        ...(id === defaults.provider ? [defaults.model] : [])]) }] as const;
  }));
  let active = true; let admitted = false; const identity = {};
  const live = (): boolean => active && !signal?.aborted;
  const service = createSessionSnapshotService({ store: options.store, workspace: options.workspace, profileDirectory: options.profileDirectory,
    identity: () => live() ? identity : undefined,
    resolveSelection: async requested => {
      if (!live()) return null;
      const selected = requested ?? defaults; const provider = policy.get(selected.provider);
      return provider && isCatalogueModelId(selected.model) && provider.allowed.has(selected.model) ? { ...selected } : null;
    },
    admit: async () => {
      if (!live() || admitted) return null;
      admitted = true;
      return { current: () => live() && admitted, release: () => { admitted = false; } };
    },
    publication: options.publication,
  });
  const cancelled = (): void => { if (signal?.aborted) throw new SessionSnapshotContractError("CANCELLED"); };
  try {
    cancelled();
    const provider = command.provider ?? defaults.provider;
    const selection = command.provider !== undefined || command.model !== undefined
      ? { provider, model: command.model ?? policy.get(provider)?.defaultModel ?? "" } : null;
    const inspected = await service.execute({ action: "preview", sourceId: command.sourceId, selection }, signal);
    if (!inspected.ok) {
      if (inspected.code === "COMMIT_UNKNOWN") throw new SnapshotCommitUnknownError(inspected.targetId);
      throw new SessionSnapshotContractError(inspected.code);
    }
    if (inspected.action !== "preview") throw new SessionSnapshotContractError("UNAVAILABLE");
    const { preview } = inspected; const { history } = preview;
    const formatted = formatSessionSnapshotContext(history);
    const age = history.sourceUpdatedAt === null ? "unknown" : `${Math.max(0, Date.parse(history.capturedAt) - Date.parse(history.sourceUpdatedAt))}ms at capture (not a latest-state guarantee)`;
    write(`Snapshot source: ${command.sourceId}\nSource age: ${age}\nSelection: ${JSON.stringify(preview.selection)}\nSource digest: ${preview.pin.sourceDigest}\nBinding digest: ${preview.pin.bindingDigest}\nConsent expires: ${preview.expiresAt}\n`);
    write("Source and locks remain unchanged. No copied continuation, tools, approvals, skills, learning evidence, plan, automation or checkpoints. Fresh authorization still applies; framing is not a prompt-injection guarantee.\n");
    write(`${formatted.text}\nAdvisory reservation: ${formatted.text.length} UTF-16 units; a smaller configured budget fails before provider dispatch. Other context can be displaced; inline/tool-output budgets are independent.\n`);
    write(SNAPSHOT_RETENTION_NOTICE);
    write("No run started; no attachment changed.\n");
    cancelled();
    if (command.preview) return inspected;
    if (command.yes && (command.expectedDigest !== preview.pin.sourceDigest || command.expectedBinding !== preview.pin.bindingDigest)) {
      throw new SessionSnapshotContractError("CONFLICT");
    }
    if (options.interactive) {
      write("Type exactly yes to create a separate snapshot session; anything else declines: ");
      let confirmed: boolean;
      try { cancelled(); confirmed = await options.confirm(); } catch (error) { cancelled(); throw error; }
      cancelled();
      if (!confirmed) { write("Snapshot declined; no target created.\n"); return undefined; }
    }
    const result = await service.execute({ action: "fork", sourceId: command.sourceId, expected: preview.pin,
      selection: preview.selection, confirmed: true }, signal);
    // No post-publication cancellation, refresh, automatic attach, retry or rollback.
    if (!result.ok) {
      if (result.code === "COMMIT_UNKNOWN") throw new SnapshotCommitUnknownError(result.targetId);
      throw new SessionSnapshotContractError(result.code);
    }
    if (result.action !== "fork") throw new SessionSnapshotContractError("UNAVAILABLE");
    write(`Committed snapshot: ${result.target.id}\nDurability: ${result.durability}${result.durability === "unconfirmed" ? " (commit known; directory durability unconfirmed; do not blindly retry)" : ""}\nSource preserved. No run started; no attachment changed.\n`);
    return result;
  } finally { active = false; service.close(); }
}
