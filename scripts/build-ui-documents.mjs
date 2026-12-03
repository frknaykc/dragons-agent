// The credential window and unpacked browser extensions also work without a renderer runtime.
// Render their fixed documents with the same components used by the interactive workspace.
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { build, createServer } from "vite";
import tailwind from "@tailwindcss/vite";

const root = fileURLToPath(new URL("..", import.meta.url));
const desktop = join(root, "desktop");
const action = process.argv[2] ?? "--check";
if (!["--write", "--check", "--runtime"].includes(action)) throw new Error("Expected --write, --check or --runtime");
// SSR and the extension client must use the same React production build. Vite's
// middleware server otherwise initializes NODE_ENV to development for subsequent builds.
process.env.NODE_ENV = "production";
const config = { configFile: false, root: desktop, mode: "production", logLevel: "error", resolve: { tsconfigPaths: true } };
const server = await createServer({
  ...config, server: { middlewareMode: true, hmr: false, ws: false, watch: null },
  optimizeDeps: { noDiscovery: true, include: [] },
});
let documents;
try {
  const view = await server.ssrLoadModule("/surfaces/documents.tsx");
  documents = view.renderDocuments();
} finally {
  await server.close();
}
const bundled = await build({
  ...config, plugins: [tailwind()], build: { write: false, cssMinify: true, rolldownOptions: { input: join(desktop, "src/standalone.css") } },
});
const css = bundled.output.find(file => file.type === "asset" && file.fileName.endsWith(".css")).source;
if (action === "--runtime") {
  // This is shipped as part of the plain Node package. No React package is loaded by the CLI.
  const target = join(root, "dist/remote");
  await mkdir(target, { recursive: true });
  await writeFile(join(target, "dashboard.html"), documents.dashboard);
  await writeFile(join(target, "dashboard.css"), css);
} else {
  const client = await build({
    ...config, build: { write: false, target: "es2022", modulePreload: false, rolldownOptions: {
      input: join(desktop, "surfaces/pair-client.tsx"), output: { codeSplitting: false },
    } },
  });
  const assets = new Map([
    ["desktop/personal-browser/chrome-pair/pair-controls.js", client.output.find(file => file.type === "chunk" && file.isEntry).code],
    ["desktop/secret.html", documents.secret], ["desktop/style.css", css],
    ["desktop/chrome-session-extension/popup.html", documents.share], ["desktop/chrome-session-extension/popup.css", css],
    ["desktop/personal-browser/popup.html", documents.selection], ["desktop/personal-browser/review-popup.html", documents.review],
    ["desktop/personal-browser/chrome-pair/pair.html", documents.sites], ["desktop/personal-browser/chrome-pair/popup.css", css],
    ["scripts/desktop-chrome-pair/pair.html", documents.pair],
  ]);
  for (const [name, value] of assets) {
    const file = join(root, name);
    if (action === "--write") {
      await mkdir(dirname(file), { recursive: true });
      await writeFile(file, value);
    } else if (await readFile(file, "utf8") !== value) {
      throw new Error(`Shared UI document is stale: ${name}. Run pnpm ui:documents.`);
    }
  }
}
