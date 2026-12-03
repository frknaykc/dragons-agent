import { join } from "node:path";
import { main } from "../../dist/cli.js";
import { createProviderRegistry } from "../../dist/provider/registry.js";

// Isolated PTY fixture: no credentials, provider traffic or user profile access.
const root = process.argv[2];
if (!root) throw new Error("Disposable fixture directory is required.");
const providers = createProviderRegistry([{
  id: "fixture", label: "PTY Fixture", defaultModel: "fixture-0",
  modelCatalogue: Array.from({ length: 65 }, (_, index) => `fixture-${index}`),
  reasoningModels: { "fixture-42": ["low", "high"] },
  credentialRequirement: "none",
  capabilities: { streaming: true, toolCalls: true, toolResultContinuation: true, usageMetadata: false },
  createModel() {
    return { async respond() { return { responseId: "pty-response", text: "PTY_REPLY", toolCalls: [] }; } };
  },
}]);
await main(process.argv[3] === "standalone" ? ["model"] : [], {
  workingDirectory: root, config: {}, configPath: join(root, "config.json"),
  sessionDirectory: join(root, "sessions"), providerRegistry: providers, tools: [],
});
