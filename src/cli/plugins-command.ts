import { createPluginManagementService, pluginManagementFailure, pluginManagementMessages, type PluginManagementService } from "../plugin-management.js";
import { PluginManagementContractError, validatePluginManagementRequest, type PluginManagementMutation, type PluginManagementRequest, type PluginManagementResult } from "../plugin-management-contracts.js";

export type PluginsCliCommand = { kind: "plugins"; request: PluginManagementRequest; interactiveAction?: PluginManagementMutation["action"] };
const invalid = (): never => { throw new PluginManagementContractError("INVALID_MESSAGE"); };
/** Full pin JSON is deliberately shell-quoted data, never an inferred installed/enabled revision. */
export function parsePluginsCommand(args: readonly string[]): PluginsCliCommand {
  if (args.length > 18 || args.some((arg) => arg.length > 1_024)) invalid();
  const [action, ...rest] = args;
  if (!["list", "show", "install", "update", "remove", "enable", "disable"].includes(action ?? "")) invalid();
  const positionals: string[] = [];
  const flags = new Map<string, string>();
  for (let i = 0; i < rest.length; i++) {
    const arg = rest[i]!;
    if (!arg.startsWith("--")) { positionals.push(arg); continue; }
    if (!["--scope", "--yes", "--sha256", "--expected-installed", "--expected-enabled", "--expected-enablement-revision"].includes(arg) || flags.has(arg)) invalid();
    if (arg === "--yes") { flags.set(arg, "true"); continue; }
    const value = rest[++i];
    if (!value || value.startsWith("--")) invalid();
    flags.set(arg, value);
  }
  if (flags.has("--scope") && flags.get("--scope") !== "profile") throw new PluginManagementContractError("UNSUPPORTED_SCOPE");
  if (positionals.length !== (action === "list" ? 0 : 3)) invalid();
  const [source, id, version] = positionals;
  const read = validatePluginManagementRequest(action === "list" ? { action, source: "bundled", scope: "PROFILE" }
    : { action: "show", source, scope: "PROFILE", id, version });
  if (action === "list" || action === "show") {
    if ([...flags.keys()].some((key) => key !== "--scope")) invalid();
    return { kind: "plugins", request: read };
  }
  if (!flags.has("--yes")) {
    if ([...flags.keys()].some((key) => key !== "--scope")) invalid();
    return { kind: "plugins", request: read, interactiveAction: action as PluginManagementMutation["action"] };
  }
  if (["--sha256", "--expected-installed", "--expected-enabled", "--expected-enablement-revision"].some((key) => !flags.has(key))) {
    throw new PluginManagementContractError("CONFIRMATION_REQUIRED");
  }
  let expectedInstalled: unknown; let expectedEnabled: unknown;
  try { expectedInstalled = JSON.parse(flags.get("--expected-installed")!); expectedEnabled = JSON.parse(flags.get("--expected-enabled")!); } catch { invalid(); }
  const generation = flags.get("--expected-enablement-revision")!;
  return { kind: "plugins", request: validatePluginManagementRequest({ action, scope: "PROFILE", target: { source, id, version, sha256: flags.get("--sha256") },
    expectedInstalled, expectedEnabled, expectedEnablementRevision: generation === "null" ? null : generation, confirmed: true }) };
}
export function formatPluginResult(result: PluginManagementResult): string {
  if (!result.ok) return `${result.error.code}: ${pluginManagementMessages[result.error.code]}\n`;
  return `${JSON.stringify(result, null, 2)}\n${result.action === "list" || result.action === "show" ? "" : `${result.action} committed. Future runs only; execution still requires approval.\n`}`;
}
export async function runPluginsCommand(input: {
  command: PluginsCliCommand; profileDirectory: string; write(text: string): void; service?: PluginManagementService;
  interactive?: boolean; confirm?: () => Promise<boolean>; signal?: AbortSignal; beforeCommit?: () => Promise<void>;
}): Promise<PluginManagementResult> {
  const service = input.service ?? createPluginManagementService(input.profileDirectory);
  try {
    let request = input.command.request;
    if (input.command.interactiveAction) {
      if (!input.interactive || !input.confirm) throw new PluginManagementContractError("CONFIRMATION_REQUIRED");
      const preview = await service.request(request, input.signal);
      if (!preview.ok || preview.action !== "show") { input.write(formatPluginResult(preview)); return preview; }
      const { entry } = preview;
      if (entry.installed.state === "locally_modified") throw new PluginManagementContractError("MODIFIED_INSTALLATION");
      if (entry.installed.state === "unavailable") throw new PluginManagementContractError(entry.installed.reason);
      if (entry.enablement.state === "unavailable") throw new PluginManagementContractError(entry.enablement.reason);
      request = validatePluginManagementRequest({ action: input.command.interactiveAction, scope: "PROFILE", target: entry.target,
        expectedInstalled: entry.installed.state === "installed_unchanged" ? entry.installed.revision : null,
        expectedEnabled: entry.enablement.state === "disabled" ? null : entry.enablement.target,
        expectedEnablementRevision: preview.enablementRevision, confirmed: true });
      input.write(formatPluginResult(preview));
      input.write(`Confirm ${input.command.interactiveAction} with these exact pins and generation? Type yes: `);
      if (!await input.confirm()) throw new PluginManagementContractError("CANCELLED");
    }
    const result = await service.request(request, input.signal, input.beforeCommit);
    input.write(formatPluginResult(result)); return result;
  } catch (error) {
    const result = pluginManagementFailure(error instanceof PluginManagementContractError ? error.code : input.signal?.aborted ? "CANCELLED" : "UNAVAILABLE");
    input.write(formatPluginResult(result)); return result;
  } finally { if (!input.service) await service.close(); }
}
