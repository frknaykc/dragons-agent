import assert from "node:assert/strict";
import test from "node:test";
import { createSpecializedSearchTools } from "../../dist/specialized-search.js";

const resolveHost = async () => [{ address: "93.184.216.34", family: 4 as const }];

test("X recent search uses official API and trusted bearer callback; outputs citations without credentials", async () => {
  const secret = "test-private-bearer";
  let calls = 0;
  const [tool] = createSpecializedSearchTools({ allowRemoteSearch: true, x: { bearerToken: async () => secret }, resolveHost,
    fetchImpl: async (url, init) => {
      calls++;
      assert.equal(new URL(String(url)).origin, "https://api.x.com");
      assert.equal(new URL(String(url)).pathname, "/2/tweets/search/recent");
      assert.equal((init?.headers as Record<string, string>).authorization, `Bearer ${secret}`);
      assert.equal(init?.redirect, "manual");
      return new Response(JSON.stringify({ data: [
        { id: "123456", text: `Hello ${secret}`, created_at: "2026-01-01T00:00:00Z" },
        { id: "not-an-id", text: "invalid" },
      ] }), { headers: { "content-type": "application/json" } });
    },
  });
  assert.equal(tool.operation, "READ");
  const result = await tool.execute({ query: "a test" });
  assert.equal(result.ok, true);
  assert.doesNotMatch(result.output, /test-private-bearer/);
  const parsed = JSON.parse(result.output);
  assert.deepEqual(parsed.results.map((item: {url: string}) => item.url), ["https://x.com/i/web/status/123456"]);
  assert.equal(calls, 1);
  assert.equal((await tool.execute({ query: "", limit: 10 })).ok, false);
  assert.equal((await tool.execute({ query: "test", limit: 9 })).ok, false);
  assert.equal((await tool.execute({ query: "test", token: secret })).ok, false);
  assert.equal(calls, 1);
});

test("X adapter requires explicit opt-in, refuses redirect and cancels before transport", async () => {
  assert.throws(() => createSpecializedSearchTools({ allowRemoteSearch: false, x: { bearerToken: async () => "never" } } as never), /opt-in/);
  let calls = 0;
  const [tool] = createSpecializedSearchTools({ allowRemoteSearch: true, x: { bearerToken: async () => "test-private-bearer" }, resolveHost,
    fetchImpl: async () => { calls++; return new Response(null, { status: 302, headers: { location: "https://other.example" } }); },
  });
  const stopped = new AbortController();
  stopped.abort();
  assert.equal((await tool.execute({ query: "hello" }, { signal: stopped.signal })).ok, false);
  assert.equal(calls, 0);
  const result = await tool.execute({ query: "hello" });
  assert.equal(result.ok, false);
  assert.doesNotMatch(result.output, /test-private-bearer/);
  assert.equal(calls, 1);
});

test("X cancels in-flight credential acquisition without waiting for it or starting DNS", async () => {
  const cancel = new AbortController();
  let finish!: (value: string) => void;
  let started!: () => void;
  const ready = new Promise<void>((resolve) => { started = resolve; });
  let observed: AbortSignal | undefined;
  let resolutions = 0;
  const [tool] = createSpecializedSearchTools({ allowRemoteSearch: true, x: { bearerToken: async (signal) => {
    observed = signal; started(); return new Promise<string>((resolve) => { finish = resolve; });
  } }, resolveHost: async () => { resolutions++; return []; } });
  const result = tool.execute({ query: "fixture" }, { signal: cancel.signal });
  await ready; cancel.abort();
  assert.equal((await result).ok, false);
  assert.equal(observed?.aborted, true);
  finish("fixture-only");
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.equal(resolutions, 0);
});

test("X caps result count and post length, then refuses oversized serialized UTF-8", async () => {
  let text = "a".repeat(1200);
  const [tool] = createSpecializedSearchTools({ allowRemoteSearch: true, x: { bearerToken: async () => "fixture-only" }, resolveHost,
    fetchImpl: async () => new Response(JSON.stringify({ data: Array.from({ length: 11 }, (_, i) => ({ id: String(i), text })) }),
      { headers: { "content-type": "application/json" } }) });
  const result = await tool.execute({ query: "fixture", limit: 10 });
  assert.equal(result.ok, true);
  const rows = JSON.parse(result.output).results;
  assert.equal(rows.length, 10);
  assert.ok(rows.every((row: {text: string}) => row.text === "a".repeat(1000)));
  text = "界".repeat(1000);
  const tooLarge = await tool.execute({ query: "fixture", limit: 10 });
  assert.equal(tooLarge.ok, false);
  assert.ok(Buffer.byteLength(tooLarge.output) < 128);
});

test("X redacts before JSON escaping and applies byte limits after replacement", async () => {
  let token = 'test"key';
  const [tool] = createSpecializedSearchTools({ allowRemoteSearch: true, x: { bearerToken: async () => token }, resolveHost,
    fetchImpl: async () => new Response(JSON.stringify({ data: Array.from({ length: 21 }, (_, i) => ({ id: String(i), text: token.repeat(125) })) }),
      { headers: { "content-type": "application/json" } }) });
  const small = await tool.execute({ query: "fixture", limit: 10 });
  assert.equal(small.ok, true);
  assert.ok(JSON.parse(small.output).results.every((row: { text: string }) => row.text === "[redacted]".repeat(100)));
  token = "test-key";
  const big = await tool.execute({ query: "fixture", limit: 21 });
  assert.equal(big.ok, true);
  assert.ok(Buffer.byteLength(big.output) <= 24_000);
});
