// No arguments: skip, no network or credential lookup. Build dist before live use.
// --live-extract: one read per fixed public page. --live-brave | --live-tavily | --live-x:
// one billable search for the selected service only. Supply a disposable authorized token via a
// private stdin pipe from a trusted launcher (never argv, an interactive terminal or a file).
import { fstatSync } from "node:fs";
import { createWebResearchTools } from "../dist/web-research.js";
import { createSpecializedSearchTools } from "../dist/specialized-search.js";

async function readPipedToken() {
  const input = fstatSync(0);
  if (!input.isFIFO() && !input.isSocket()) throw new Error();
  const chunks = [];
  let bytes = 0;
  const timer = setTimeout(() => process.stdin.destroy(new Error()), 5_000);
  try {
    for await (const chunk of process.stdin) {
      bytes += chunk.length;
      if (bytes > 4098) throw new Error();
      chunks.push(chunk);
    }
    const token = Buffer.concat(chunks).toString("utf8").replace(/\r?\n$/, "");
    if (!/^[\x21-\x7e]{8,4096}$/.test(token)) throw new Error();
    return token;
  } finally { clearTimeout(timer); }
}

async function verify() {
  const modes = new Map(["extract", "brave", "tavily", "x"].map((name) => [`--live-${name}`, name]));
  const args = process.argv.slice(2);
  if (!args.length) { console.log("SKIP: live web research not selected"); return; }
  const mode = args.length === 1 && modes.get(args[0]);
  if (!mode || process.env.NODE_TLS_REJECT_UNAUTHORIZED === "0" || process.env.NODE_DEBUG ||
      process.env.NODE_DEBUG_NATIVE || process.env.NODE_OPTIONS || process.execArgv.length || process.env.SSLKEYLOGFILE) throw new Error();
  if (mode === "extract") {
    const [tool] = createWebResearchTools({ allowUrlExtraction: true });
    for (const [label, url, marker] of [["example.com", "https://example.com/", /documentation examples/i],
      ["IANA", "https://www.iana.org/domains/reserved", /example domains/i]]) {
      try {
        const result = await tool.execute({ url });
        if (!result.ok || Buffer.byteLength(result.output) > 24_000) throw new Error();
        const page = JSON.parse(result.output);
        if (page.url !== url || typeof page.content !== "string" || !marker.test(page.content)) throw new Error();
        console.log(`PASS: public extraction (${label})`);
      } catch { console.error(`FAIL: public extraction (${label}); no retry`); process.exitCode = 1; }
    }
    return;
  }
  const token = await readPipedToken();
  const credential = async () => token;
  const [tool] = mode === "x" ? createSpecializedSearchTools({ allowRemoteSearch: true, x: { bearerToken: credential } }) :
    createWebResearchTools({ allowRemoteSearch: true, backends: [{ provider: mode, token: credential }] });
  const limit = mode === "x" ? 10 : 1;
  const input = mode === "x" ? { query: "from:NASA", limit } : { query: "IANA example domains", backend: mode, limit };
  const result = await tool.execute(input);
  if (!result.ok || Buffer.byteLength(result.output) > 24_000 || result.output.includes(token)) throw new Error();
  const data = JSON.parse(result.output);
  if ((data.provider ?? data.backend) !== mode || !Array.isArray(data.results) || !data.results.length || data.results.length > limit ||
      !data.results.every((r) => typeof r.url === "string" && (mode === "x" ? /^https:\/\/x\.com\/i\/web\/status\/\d+$/.test(r.url) &&
        typeof r.text === "string" && r.text.length > 0 : new URL(r.url).protocol === "https:" && typeof r.snippet === "string"))) throw new Error();
  console.log(`PASS: live ${mode} search`);
}

try { await verify(); } catch { console.error("FAIL: live web research check refused or unsuccessful"); process.exitCode = 1; }
