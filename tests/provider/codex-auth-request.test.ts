import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";

import { createBuiltInProviderRegistry } from "../../dist/provider/builtins.js";
import { createChatGPTAuthService, CODEX_OAUTH_TOKEN_URL } from "../../dist/provider/codex-auth.js";
import { getProviderRequestFailure, ProviderCompatibilityError } from "../../dist/provider/compatibility.js";
import type { CodexCredentials, CodexCredentialStore } from "../../dist/provider/credential-store.js";

// Entirely synthetic: no real credential store, browser, socket, or provider call.
const now = Date.parse("2026-01-01T00:00:00Z");
const privateBody = "synthetic-private-response-body";
const responsesUrl = "https://chatgpt.com/backend-api/codex/responses";
const fixture: CodexCredentials = {
  accessToken: "fixture-access",
  refreshToken: "fixture-refresh",
  accountId: "fixture-account",
  tokenType: "Bearer",
  expiresAt: new Date(now + 120_001).toISOString(),
};

function memory(initial?: CodexCredentials) {
  let value = initial;
  let saves = 0;
  let removals = 0;
  const store: CodexCredentialStore = {
    async load() { return value; },
    async save(next) { value = next; saves++; },
    async remove() { value = undefined; removals++; },
    async storageDescription() { return "fixture-memory"; },
  };
  return { store, current: () => value, counts: () => ({ saves, removals }) };
}

function harness(t: TestContext, initial: CodexCredentials | undefined, oauth?: typeof fetch) {
  const state = memory(initial);
  let oauthCalls = 0;
  let responseCalls = 0;
  let lastHeaders: Headers | undefined;
  let browserCalls = 0;
  t.mock.method(globalThis, "fetch", async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    assert.equal(String(input), responsesUrl, "unexpected transport destination");
    assert.equal(init?.method, "POST");
    assert.equal(JSON.parse(String(init?.body)).model, "gpt-6-astra");
    lastHeaders = new Headers(init?.headers);
    assert.equal(lastHeaders.get("originator"), "dragons-agent");
    assert.match(lastHeaders.get("user-agent") ?? "", /^DragonsAgent\//);
    responseCalls++;
    return new Response(privateBody, { status: 401 });
  });
  const auth = createChatGPTAuthService({
    credentialStore: state.store,
    nativeCredentialStore: state.store,
    legacyCredentialStore: state.store,
    now: () => new Date(now),
    fetchImpl: async (...args) => {
      oauthCalls++;
      assert.ok(oauth, "unexpected OAuth exchange or refresh");
      return oauth(...args);
    },
    sleep: async () => {},
    openBrowser: () => { browserCalls++; return false; },
    write: () => {},
  });
  const model = createBuiltInProviderRegistry({ apiKeyAuth: false, chatgptAuth: auth })
    .get("chatgpt").createModel({ model: "gpt-6-astra" });
  const diagnostics: string[] = [];
  const respond = () => model.respond({
    task: "Synthetic authentication rejection check", tools: [], toolOutputs: [],
    onProviderDiagnostic: (kind) => diagnostics.push(kind),
  });
  return { state, auth, respond, diagnostics, headers: () => lastHeaders,
    counts: () => ({ oauthCalls, responseCalls, browserCalls }) };
}

async function rejectsAuthentication(operation: Promise<unknown>): Promise<void> {
  await assert.rejects(operation, (error: unknown) => {
    assert.ok(error instanceof ProviderCompatibilityError);
    assert.equal(error.status, 401);
    assert.equal(error.compatibilityKind, "authentication");
    assert.match(error.message, /\/login chatgpt/);
    assert.match(error.message, /dragons auth login --provider chatgpt/);
    assert.doesNotMatch(error.message, /API key/i);
    assert.deepEqual(getProviderRequestFailure(error), {
      phase: "pre-stream", source: "http", httpRetryable: false, status: 401,
    });
    assert.doesNotMatch(error.message, /synthetic-private|fixture-access|fixture-refresh|fixture-account/);
    return true;
  });
}

for (const accountId of ["fixture-account", undefined]) {
  test(`locally ready credentials can receive 401 without retry, refresh or deletion (account ${accountId ? "present" : "absent"})`, async (t) => {
    const h = harness(t, { ...fixture, accountId });
    const before = await h.auth.status();
    assert.equal(before.authenticated, true);
    assert.ok(Date.parse(before.expiresAt!) > now);
    await rejectsAuthentication(h.respond());
    assert.equal(h.headers()?.get("authorization"), `Bearer ${fixture.accessToken}`);
    assert.equal(h.headers()?.get("chatgpt-account-id"), accountId ?? null);
    assert.deepEqual(h.counts(), { oauthCalls: 0, responseCalls: 1, browserCalls: 0 });
    assert.deepEqual(h.state.counts(), { saves: 0, removals: 0 });
    assert.deepEqual(h.diagnostics, ["authentication"]);
    // Status reports stored credentials and their expiry, not server validation.
    const after = await h.auth.status();
    assert.equal(after.authenticated, true);
    assert.ok(Date.parse(after.expiresAt!) > now);
  });
}

for (const rotateAccount of [true, false]) {
  test(`expiry refresh supplies the new access token and ${rotateAccount ? "rotated" : "retained"} account before a single Responses request`, async (t) => {
    const accessToken = rotateAccount
      ? `fixture.${Buffer.from(JSON.stringify({ "https://api.openai.com/auth": { chatgpt_account_id: "fixture-rotated-account" } })).toString("base64url")}.fixture`
      : "fixture-refreshed-opaque-access";
    const h = harness(t, { ...fixture, expiresAt: new Date(now + 120_000).toISOString() }, async (input, init) => {
      assert.equal(String(input), CODEX_OAUTH_TOKEN_URL);
      assert.equal(init?.method, "POST");
      assert.equal(init?.redirect, "error");
      const body = new URLSearchParams(String(init?.body));
      assert.equal(body.get("grant_type"), "refresh_token");
      assert.equal(body.get("refresh_token"), fixture.refreshToken);
      return Response.json({ access_token: accessToken, id_token: "fixture-id-token-not-for-responses", expires_in: 3600 });
    });
    await rejectsAuthentication(h.respond());
    assert.equal(h.headers()?.get("authorization"), `Bearer ${accessToken}`);
    assert.equal(h.headers()?.get("chatgpt-account-id"), rotateAccount ? "fixture-rotated-account" : fixture.accountId);
    assert.equal(h.state.current()?.refreshToken, fixture.refreshToken);
    assert.equal(h.state.current()?.tokenType, "Bearer");
    assert.equal(h.state.current()?.expiresAt, new Date(now + 3_600_000).toISOString());
    assert.deepEqual(h.state.counts(), { saves: 1, removals: 0 });
    // A Responses 401 does not start a second refresh or silently replay inference.
    assert.deepEqual(h.counts(), { oauthCalls: 1, responseCalls: 1, browserCalls: 0 });
  });
}

for (const status of [400, 401, 403]) {
  test(`refresh HTTP ${status} stops before Responses and invalidates only the synthetic store`, async (t) => {
    const h = harness(t, { ...fixture, expiresAt: new Date(now - 1).toISOString() }, async (input) => {
      assert.equal(String(input), CODEX_OAUTH_TOKEN_URL);
      return new Response(privateBody, { status });
    });
    const before = await h.auth.status();
    assert.equal(before.authenticated, true);
    assert.ok(Date.parse(before.expiresAt!) < now);
    await assert.rejects(h.respond(), (error: unknown) => {
      assert.ok(error instanceof Error);
      assert.match(error.message, /login is required/);
      assert.doesNotMatch(error.message, /synthetic-private|fixture-access|fixture-refresh/);
      return true;
    });
    assert.deepEqual(h.counts(), { oauthCalls: 1, responseCalls: 0, browserCalls: 0 });
    assert.deepEqual(h.state.counts(), { saves: 0, removals: 1 });
    assert.equal(h.state.current(), undefined);
    assert.equal((await h.auth.status()).authenticated, false);
  });
}

test("synthetic device login stores and sends access_token, never id_token or refresh_token", async (t) => {
  const accessToken = `fixture.${Buffer.from(JSON.stringify({ "https://api.openai.com/auth": { chatgpt_account_id: "fixture-login-account" } })).toString("base64url")}.fixture`;
  const h = harness(t, undefined, async (input, init) => {
    assert.equal(init?.redirect, "error");
    if (String(input) === "https://auth.openai.com/api/accounts/deviceauth/usercode") {
      return Response.json({ device_auth_id: "fixture-device", user_code: "fixture-code", interval: 1 });
    }
    if (String(input) === "https://auth.openai.com/api/accounts/deviceauth/token") {
      return Response.json({ authorization_code: "fixture-code", code_verifier: "fixture-verifier" });
    }
    assert.equal(String(input), CODEX_OAUTH_TOKEN_URL);
    const body = new URLSearchParams(String(init?.body));
    assert.equal(body.get("grant_type"), "authorization_code");
    return Response.json({ access_token: accessToken, refresh_token: "fixture-login-refresh",
      id_token: "fixture-id-token-not-for-responses", token_type: "Bearer", expires_in: 3600 });
  });
  await h.auth.login();
  await rejectsAuthentication(h.respond());
  assert.equal(h.headers()?.get("authorization"), `Bearer ${accessToken}`);
  assert.equal(h.headers()?.get("chatgpt-account-id"), "fixture-login-account");
  assert.equal(h.state.current()?.accessToken, accessToken);
  assert.equal(h.state.current()?.refreshToken, "fixture-login-refresh");
  assert.deepEqual(h.counts(), { oauthCalls: 3, responseCalls: 1, browserCalls: 1 });
  assert.deepEqual(h.state.counts(), { saves: 1, removals: 0 });
});
