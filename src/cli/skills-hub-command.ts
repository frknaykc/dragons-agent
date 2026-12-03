import { createExtensionManagementService, skillHubMessages, type ExtensionManagementService } from "../extension-management.js";
import { SkillHubContractError, validateSkillHubRequest, type SkillHubRequest, type SkillHubResult } from "../extension-management-contracts.js";

export type SkillsHubCliCommand = {
  kind: "skills-hub"; action: "list" | "show" | "install" | "update" | "remove";
  source: "bundled"; scope: "USER"; id?: string; version?: string;
  sha256?: string; expectedVersion?: string; expectedSha256?: string; yes: boolean;
};
const invalid = (): never => { throw new SkillHubContractError(); };
export function parseSkillsHubCommand(args: readonly string[]): SkillsHubCliCommand {
  const action = args[0];
  if (!["list", "show", "install", "update", "remove"].includes(action ?? "")) invalid();
  const positionals: string[] = [];
  const flags = new Map<string, string>();
  for (let index = 1; index < args.length; index++) {
    const argument = args[index]!;
    if (!argument.startsWith("--")) { positionals.push(argument); continue; }
    if (!["--scope", "--sha256", "--expected-version", "--expected-sha256", "--yes"].includes(argument) || flags.has(argument)) invalid();
    if (argument === "--yes") { flags.set(argument, "true"); continue; }
    const value = args[++index];
    if (!value || value.startsWith("--")) invalid();
    flags.set(argument, value);
  }
  const scope = flags.get("--scope") ?? "user";
  if (scope === "project") throw new SkillHubContractError("UNSUPPORTED_SCOPE");
  if (scope !== "user") invalid();
  if (positionals.length !== (action === "list" ? 0 : 3)) invalid();
  const [source = "bundled", id, version] = positionals;
  validateSkillHubRequest(action === "list" ? { action: "list", source, scope: "USER" }
    : { action: "preview", source, scope: "USER", id, version });
  const sha256 = flags.get("--sha256");
  const expectedVersion = flags.get("--expected-version");
  const expectedSha256 = flags.get("--expected-sha256");
  if ((action === "list" || action === "show") && [...flags.keys()].some((flag) => flag !== "--scope")) invalid();
  if ((expectedVersion === undefined) !== (expectedSha256 === undefined) || (action !== "update" && expectedVersion !== undefined)) invalid();
  for (const hash of [sha256, expectedSha256]) if (hash !== undefined && !/^[a-f0-9]{64}$/.test(hash)) invalid();
  if (expectedVersion !== undefined) validateSkillHubRequest({ action: "preview", source, scope: "USER", id, version: expectedVersion });
  return { kind: "skills-hub", action: action as SkillsHubCliCommand["action"], source: "bundled", scope: "USER", id, version,
    sha256, expectedVersion, expectedSha256, yes: flags.has("--yes") };
}
export function formatSkillHubResult(result: SkillHubResult): string {
  if (!result.ok) return `${result.error.code}: ${skillHubMessages[result.error.code]}\n`;
  const identity = (target: { source: string; id: string; version: string; sha256: string }): string =>
    `USER ${target.source} ${target.id}@${target.version} sha256=${target.sha256}`;
  if (result.action === "list") return result.entries.map((entry) => `${identity(entry.target)} source=${entry.sourceState} installed=${entry.installed.state}${entry.installed.state === "installed_unchanged" ? ` (${identity(entry.installed.revision)})` : "reason" in entry.installed ? ` (${entry.installed.reason})` : ""}\n`).join("");
  if (result.action === "preview") return `${identity(result.target)}\nInstalled: ${JSON.stringify(result.installed)}\nAdvisory document (not activated):\n${result.content}\n`;
  return `${result.action} committed: ${identity(result.target)}. Session selection unchanged.\n`;
}
export async function runSkillsHubCommand(input: {
  command: SkillsHubCliCommand; directory: string; write: (text: string) => void;
  interactive?: boolean; confirm?: () => Promise<boolean>; signal?: AbortSignal; service?: ExtensionManagementService;
  beforeCommit?: () => Promise<void>;
}): Promise<SkillHubResult> {
  const service = input.service ?? createExtensionManagementService(input.directory);
  const { command } = input;
  try {
    let request: SkillHubRequest;
    if (command.action === "list") request = { action: "list", source: "bundled", scope: "USER" };
    else {
      if (command.action !== "show" && (command.yes ? !command.sha256 || (command.action === "update" && !command.expectedVersion)
        : !input.interactive || !input.confirm)) throw new SkillHubContractError("CONFIRMATION_REQUIRED");
      const preview = await service.request({ action: "preview", source: command.source, scope: command.scope, id: command.id, version: command.version }, input.signal);
      if (!preview.ok || preview.action !== "preview") { input.write(formatSkillHubResult(preview)); return preview; }
      if (command.action === "show") { input.write(formatSkillHubResult(preview)); return preview; }
      if (command.sha256 !== undefined && command.sha256 !== preview.target.sha256) throw new SkillHubContractError("CONFLICT");
      if (preview.installed.state === "locally_modified") throw new SkillHubContractError("MODIFIED_INSTALLATION");
      if (preview.installed.state === "unavailable") throw new SkillHubContractError(preview.installed.reason);
      if (command.action === "install") {
        if (preview.installed.state !== "not_installed") throw new SkillHubContractError("CONFLICT");
        request = { action: "install", scope: "USER", target: preview.target, expectedInstalled: null, confirmed: true };
      } else {
        if (preview.installed.state !== "installed_unchanged") throw new SkillHubContractError("CONFLICT");
        const previous = preview.installed.revision;
        if (command.action === "remove" && (previous.version !== preview.target.version || previous.sha256 !== preview.target.sha256)) throw new SkillHubContractError("CONFLICT");
        if ((command.expectedVersion !== undefined && command.expectedVersion !== previous.version)
          || (command.expectedSha256 !== undefined && command.expectedSha256 !== previous.sha256)) throw new SkillHubContractError("CONFLICT");
        request = validateSkillHubRequest({ action: command.action, scope: "USER", target: preview.target, expectedInstalled: previous, confirmed: true });
      }
      if (!command.yes) {
        input.write(formatSkillHubResult(preview));
        input.write(`Confirm ${command.action} of the exact revision above? Type yes: `);
        if (!await input.confirm!()) throw new SkillHubContractError("CANCELLED");
      }
    }
    const result = await service.request(request, input.signal, input.beforeCommit);
    input.write(formatSkillHubResult(result));
    return result;
  } catch (error) {
    const code = error instanceof SkillHubContractError ? error.code : input.signal?.aborted ? "CANCELLED" : "UNAVAILABLE";
    const result: SkillHubResult = { ok: false, error: { code } };
    input.write(formatSkillHubResult(result));
    return result;
  } finally { if (!input.service) await service.close(); }
}
