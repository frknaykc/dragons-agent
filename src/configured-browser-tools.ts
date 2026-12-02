import { createBrowserTools, type BrowserDriver, type BrowserTools } from "./browser-automation.js";
import type { AgentTool } from "./tools.js";
import { type BrowserConfig } from "./config.js";
import { createIsolatedBrowserDriver } from "./isolated-browser-driver.js";
import { launchIsolatedBrowserContainer } from "./isolated-browser-launcher.js";

// This URL is a capability label validated by the driver, never a host TCP destination.
const BRIDGE_ENDPOINT = "ws://127.0.0.1:9222/devtools/browser/dragons-isolated";
const owners = new WeakMap<AgentTool, BrowserTools>();

/** Dispose the browser belonging to a tool list, including lists copied by the runtime. */
export async function disposeConfiguredBrowserTools(tools: readonly AgentTool[]): Promise<void> {
  const bundles = new Set(tools.map((tool) => owners.get(tool)).filter((bundle): bundle is BrowserTools => Boolean(bundle)));
  await Promise.all([...bundles].map((bundle) => bundle.dispose()));
}

/** Host opt-in; every browser tool remains EXECUTE with per-call approval. */
export function createConfiguredBrowserTools(config: BrowserConfig): BrowserTools {
  const driver: BrowserDriver = {
    async open(options) {
      if (options.endpoint !== BRIDGE_ENDPOINT || options.signal.aborted) throw new Error("Isolated browser capability unavailable.");
      const container = await launchIsolatedBrowserContainer(config, options.signal);
      try {
        const actual = createIsolatedBrowserDriver({
          ownsEndpoint: (value) => value === BRIDGE_ENDPOINT,
          connectCdpWebSocket: () => container.bridge.connectCdpWebSocket(),
          allowUnmaskedScreenshots: config.allowUnmaskedScreenshots === true,
        });
        const session = await actual.open(options);
        let closed: Promise<void> | undefined;
        return {
          ...session,
          close: () => closed ??= (async () => {
            try { await session.close(); }
            finally { await container.close(); }
          })(),
        };
      } catch (error) {
        await container.close();
        throw error;
      }
    },
  };
  const tools = createBrowserTools({
    connection: { kind: "local", websocketUrl: BRIDGE_ENDPOINT },
    driver,
    allowedOrigins: config.allowedOrigins,
    timeoutMilliseconds: 30_000,
  });
  for (const tool of tools) {
    if (tool.name === "browser_screenshot") {
      tool.description = config.allowUnmaskedScreenshots === true
        ? "Capture a bounded PNG of the allowlisted page's viewport, without pixel masking. Test-only opt-in; pixels may contain sensitive information. Requires per-call EXECUTE approval."
        : "Unavailable unless trusted config explicitly enables unmasked test screenshots. Do not call this tool.";
    }
    owners.set(tool, tools);
  }
  return tools;
}
