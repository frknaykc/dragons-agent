import { readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { createSessionStore } from "../../dist/session-store.js";

const [directory, id, action] = process.argv.slice(2);
if (!directory || !id) throw new Error("Missing isolated fixture arguments.");
const store = createSessionStore(directory, { providerIds: ["fixture"] });
if (action === "acquire") {
  try { const release = await store.acquireExecution!(id); await release(); process.stdout.write("acquired"); }
  catch { process.stdout.write("blocked"); }
} else if (action === "mutate") {
  await store.mutate!(id, current => ({ ...current, model: "second-owner" }));
} else if (action === "replace") {
  const path = join(directory, `${id}.json`);
  const bytes = await readFile(path); const temporary = join(directory, "fixture-replacement.json");
  await writeFile(temporary, bytes, { flag: "wx", mode: 0o600 }); await rename(temporary, path);
} else if (action === "delete") {
  process.stdout.write(await store.delete(id) ? "deleted" : "blocked");
} else if (action === "cli-delete") {
  const { main } = await import("../../dist/cli.js");
  let output = "";
  try {
    await main(["session", "delete", id], { sessionStore: store, configPath: join(directory, "fixture-config.json"), write: text => { output += text; } });
    process.stdout.write(JSON.stringify({ ok: true, output }));
  } catch (error) {
    process.stdout.write(JSON.stringify({ ok: false, output, error: error instanceof Error ? error.message : "unknown" }));
  }
} else throw new Error("Unknown isolated fixture action.");
