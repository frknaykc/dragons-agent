import assert from "node:assert/strict";
import type { PluginManagementMutation } from "../../dist/plugin-management-contracts.js";
import type { PluginManagementService } from "../../dist/plugin-management.js";
import type { AgentModel } from "../../dist/agent.js";
import { createProviderRegistry } from "../../dist/provider/registry.js";

export const pluginList = { action: "list", source: "bundled", scope: "PROFILE" } as const;
export async function pluginConsent(service: PluginManagementService, action: PluginManagementMutation["action"], version = "1.0.0"): Promise<PluginManagementMutation> {
  const state = await service.request(pluginList); assert.ok(state.ok && state.action === "list");
  const entry = state.entries.find((row) => row.target.version === version)!;
  assert.notEqual(entry.enablement.state, "unavailable");
  return { action, scope: "PROFILE", target: entry.target, confirmed: true,
    expectedInstalled: action === "install" ? null : entry.installed.state === "installed_unchanged" ? entry.installed.revision : entry.target,
    expectedEnabled: entry.enablement.state === "enabled" || entry.enablement.state === "invalidated" ? entry.enablement.target : null,
    expectedEnablementRevision: state.enablementRevision } as PluginManagementMutation;
}
export async function pluginMutate(service: PluginManagementService, action: PluginManagementMutation["action"], version = "1.0.0") {
  const result = await service.request(await pluginConsent(service, action, version)); assert.ok(result.ok, JSON.stringify(result)); return result;
}
export async function enableHello(service: PluginManagementService) { await pluginMutate(service, "install"); await pluginMutate(service, "enable"); }
export const fixtureProviders = (createModel: () => AgentModel) => createProviderRegistry([{ id: "fixture", label: "Fixture", defaultModel: "fixture-1", credentialRequirement: "none",
  capabilities: { streaming: false, toolCalls: true, toolResultContinuation: true, usageMetadata: false }, createModel }]);
export function gate() { let resolve!: () => void; const promise = new Promise<void>((done) => { resolve = done; }); return { promise, resolve }; }
export const helloCall = { callId: "hello", name: "plugin_hello_greet", arguments: '{"name":"Ada"}' };
