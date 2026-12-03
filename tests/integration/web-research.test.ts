import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { Agent as HttpsAgent } from "node:https";
import type { LookupFunction } from "node:net";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { runAgent } from "../../dist/agent.js";
import { createSpecializedSearchTools } from "../../dist/specialized-search.js";
import { createWebResearchTools, safeHttpsRequest } from "../../dist/web-research.js";

const resolveHost = async () => [{ address: "93.184.216.34", family: 4 as const }];
const json = (value: unknown) => new Response(JSON.stringify(value), { status: 200, headers: { "content-type": "application/json" } });

test("search destinations require host opt-in; selected backends are bounded and credential-free", async () => {
  const token = "private-test-credential";
  assert.throws(() => createWebResearchTools({ backends: [{ provider: "brave", token: async () => token }] }), /opt-in/);
  const calls: string[] = [];
  const tools = createWebResearchTools({ allowRemoteSearch: true, backends: [
    { provider: "brave", token: async () => token }, { provider: "tavily", token: async () => token },
  ], resolveHost, fetchImpl: async (url, init) => {
    calls.push(String(url));
    assert.equal(init?.redirect, "manual");
    assert.equal(init?.credentials, "omit");
    if (String(url).includes("brave.com")) {
      assert.equal((init?.headers as Record<string, string>)["x-subscription-token"], token);
      return json({ web: { results: [{ title: token, url: "https://example.com/a?secret=1", description: "Helpful result" },
        { url: "http://invalid.example/no", title: "Excluded" }] } });
    }
    assert.equal((init?.headers as Record<string, string>).authorization, `Bearer ${token}`);
    return json({ results: [{ title: "Secondary", url: "https://example.net/b", content: "Snippet" }] });
  } });
  assert.equal(tools.length, 1);
  const tool = tools[0];
  assert.equal(tool.operation, "READ");
  const brave = await tool.execute({ query: "test", backend: "brave", limit: 2 });
  assert.equal(brave.ok, true);
  assert.doesNotMatch(brave.output, /private-test-credential|secret=1/);
  assert.deepEqual(JSON.parse(brave.output).results.map((item: {url: string}) => item.url), ["https://example.com/a"]);
  const tavily = await tool.execute({ query: "test", backend: "tavily" });
  assert.equal(tavily.ok, true);
  assert.equal(JSON.parse(tavily.output).results[0].url, "https://example.net/b");
  assert.equal(calls.length, 2);
  assert.equal((await tool.execute({ query: "x", backend: "other" })).ok, false);
  assert.equal((await tool.execute({ query: "x", backend: "brave", limit: 11 })).ok, false);
  assert.equal(calls.length, 2);
});

test("public HTTPS validation denies local, private, mixed DNS, and redirect-to-private targets before fetch", async () => {
  let calls = 0;
  const fetchImpl: typeof fetch = async () => { calls++; return new Response("ignored"); };
  const tools = createWebResearchTools({ allowUrlExtraction: true, fetchImpl, resolveHost });
  const extract = tools[0];
  for (const url of ["http://example.com/", "https://127.0.0.1/", "https://[::ffff:127.0.0.1]/",
    "https://localhost/", "https://169.254.169.254/latest/meta-data/", "https://user:pass@example.com/"]) {
    assert.equal((await extract.execute({ url })).ok, false, url);
  }
  assert.equal(calls, 0);
  const mixed = await safeHttpsRequest("https://public.example/", {}, new AbortController().signal, {
    resolveHost: async () => [{ address: "93.184.216.34", family: 4 }, { address: "10.1.0.1", family: 4 }], fetchImpl,
  }).then(() => "allowed", () => "blocked");
  assert.equal(mixed, "blocked");
  assert.equal(calls, 0);
  const redirect = createWebResearchTools({ allowUrlExtraction: true, resolveHost,
    fetchImpl: async () => { calls++; return new Response(null, { status: 302, headers: { location: "https://127.0.0.1/private" } }); },
  })[0];
  assert.equal((await redirect.execute({ url: "https://public.example" })).ok, false);
  assert.equal(calls, 1);
});

test("extraction cites final safe URL, removes active HTML and bounds result; cancellation stops transport", async () => {
  const tool = createWebResearchTools({ allowUrlExtraction: true, resolveHost,
    fetchImpl: async (url) => String(url).includes("/start")
      ? new Response(null, { status: 302, headers: { location: "/article?tracking=abc" } })
      : new Response("<title>Report &amp; findings</title><nav>Menu</nav><main><h1>Headline</h1><script>steal()</script><p>One &amp; two</p></main>",
        { headers: { "content-type": "text/html; charset=utf-8" } }),
  })[0];
  const result = await tool.execute({ url: "https://public.example/start" });
  assert.equal(result.ok, true);
  const content = JSON.parse(result.output);
  assert.equal(content.url, "https://public.example/article");
  assert.equal(content.title, "Report & findings");
  assert.match(content.content, /Headline/);
  assert.doesNotMatch(content.content, /steal|Menu/);
  const controller = new AbortController();
  controller.abort();
  assert.equal((await tool.execute({ url: "https://public.example/" }, { signal: controller.signal })).ok, false);
});

test("search refuses credential-bearing redirects and never emits token on failures", async () => {
  let calls = 0;
  const tool = createWebResearchTools({ allowRemoteSearch: true,
    backends: [{ provider: "brave", token: async () => "secret-provider-token" }], resolveHost,
    fetchImpl: async () => { calls++; return new Response(null, { status: 302, headers: { location: "https://other.example/" } }); },
  })[0];
  const result = await tool.execute({ query: "hello", backend: "brave" });
  assert.equal(result.ok, false);
  assert.doesNotMatch(result.output, /secret-provider-token/);
  assert.equal(calls, 1);
});

test("search masks reflected credentials before truncation and omits credential-bearing URLs", async () => {
  const token = 'test"key';
  const [tool] = createWebResearchTools({ allowRemoteSearch: true, backends: [{ provider: "tavily", token: async () => token }],
    resolveHost, fetchImpl: async () => json({ results: [{ url: `https://example.com/${token}` },
      { url: "https://example.com/", title: token.repeat(40), content: token.repeat(100) }] }) });
  const result = await tool.execute({ query: "fixture", backend: "tavily" });
  assert.equal(result.ok, true);
  assert.deepEqual(JSON.parse(result.output).results, [{ url: "https://example.com/", title: "[redacted]".repeat(16), snippet: "[redacted]".repeat(50) }]);
});

test("case-insensitive credential headers do not follow redirects", async () => {
  let calls = 0;
  await assert.rejects(safeHttpsRequest("https://public.example/", {
    headers: { Authorization: "Bearer fixture", Cookie: "session=fixture" },
  }, new AbortController().signal, { resolveHost,
    fetchImpl: async () => { calls += 1; return new Response(null, { status: 302, headers: { location: "https://other.example/" } }); },
  }), /Credential-bearing redirect refused/);
  assert.equal(calls, 1);
});

test("only literal host opt-ins enable tools; runAgent READ denial reaches no credentials, DNS or transport", async () => {
  let effects = 0;
  const never = async (): Promise<never> => { effects++; throw new Error("unexpected effect"); };
  const backends = [{ provider: "brave" as const, token: never }];
  const x = { bearerToken: never };
  assert.deepEqual(createWebResearchTools({ allowUrlExtraction: "false" as never }), []);
  assert.throws(() => createWebResearchTools({ allowRemoteSearch: "false" as never, backends }), /opt-in/);
  assert.throws(() => createSpecializedSearchTools({ allowRemoteSearch: "false" as never, x }), /opt-in/);
  const io = { resolveHost: never, fetchImpl: never };
  const tools = [...createWebResearchTools({ ...io, allowRemoteSearch: true, backends, allowUrlExtraction: true }),
    ...createSpecializedSearchTools({ ...io, allowRemoteSearch: true, x })];
  const requests = [{ query: "fixture", backend: "brave" }, { url: "https://example.com/" }, { query: "fixture" }];
  const denied: string[] = [];
  let turns = 0;
  await runAgent({ task: "Fixture", tools, authorize(request) {
    assert.equal(request.operation, "READ"); denied.push(request.name); return false;
  }, model: { async respond(request) {
    if (++turns === 1) return { responseId: "one", text: "", toolCalls: tools.map((tool, i) => ({
      name: tool.name, callId: String(i), arguments: JSON.stringify(requests[i]),
    })) };
    assert.equal(request.toolOutputs.length, 3);
    return { responseId: "two", text: "", toolCalls: [] };
  } } });
  assert.equal(turns, 2);
  assert.deepEqual(denied, ["web_search", "web_extract", "x_search_recent"]);
  assert.equal(effects, 0);
});

test("production HTTPS lookup supplies only the pinned address in both Node callback shapes", async (t) => {
  const pinned = { address: "93.184.216.34", family: 4 as const };
  const observed: unknown[] = [];
  // Intercept at TLS socket creation. Exercise the real https.request options without network I/O.
  t.mock.method(HttpsAgent.prototype, "createConnection", (options: { lookup: LookupFunction }) => {
    for (const all of [true, false]) options.lookup("public.example", { all }, (err, address, family) => {
      assert.ifError(err); observed.push([address, family]);
    });
    throw new Error("fixture intercepted connection");
  });
  await assert.rejects(safeHttpsRequest("https://public.example/", {}, new AbortController().signal, {
    resolveHost: async () => [pinned, { address: "93.184.216.35", family: 4 }],
  }), /fixture intercepted connection/);
  assert.deepEqual(observed, [[[pinned], undefined], [pinned.address, pinned.family]]);
});

test("cancellation during DNS never starts transport after resolution", async () => {
  const cancel = new AbortController();
  let calls = 0;
  const request = safeHttpsRequest("https://public.example/", {}, cancel.signal, {
    resolveHost: async () => { cancel.abort(); return resolveHost(); },
    fetchImpl: async () => { calls++; return new Response("late"); },
  });
  await assert.rejects(request, /cancel/i);
  assert.equal(calls, 0);
});

test("extraction bounds body bytes, visible text and serialized UTF-8 independently", async () => {
  async function extract(body: string) {
    const [tool] = createWebResearchTools({ allowUrlExtraction: true, resolveHost,
      fetchImpl: async () => new Response(body, { headers: { "content-type": "text/plain" } }) });
    return tool.execute({ url: "https://public.example/" });
  }
  const limit = await extract("a".repeat(262_144));
  assert.equal(limit.ok, true);
  assert.deepEqual(JSON.parse(limit.output), { title: "", url: "https://public.example/", content: "a".repeat(18_000), truncated: true });
  for (const body of ["é".repeat(131_073), "界".repeat(9000)]) {
    const refused = await extract(body);
    assert.equal(refused.ok, false);
    assert.ok(Buffer.byteLength(refused.output) < 128);
  }
});

test("live harness skips without consent and fails closed on ambiguous selection or invalid credentials", () => {
  const script = fileURLToPath(new URL("../../scripts/verify-web-research-live.mjs", import.meta.url));
  function attempt(args: string[]) {
    // Deliberately invalid: cannot reach the production credentialed search path.
    return spawnSync(process.execPath, [script, ...args], { env: {}, input: "not a valid token\n", encoding: "utf8", timeout: 3000 });
  }
  const skipped = attempt([]);
  assert.equal(skipped.status, 0);
  assert.equal(skipped.stdout.trim(), "SKIP: live web research not selected");
  for (const mode of [["--live-brave", "--live-x"], ["--unknown"], ["--live-brave"], ["--live-tavily"], ["--live-x"]]) {
    const refused = attempt(mode);
    assert.equal(refused.status, 1);
    assert.equal(refused.stdout, "");
    assert.equal(refused.stderr.trim(), "FAIL: live web research check refused or unsuccessful");
  }
});
