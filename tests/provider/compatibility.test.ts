import assert from "node:assert/strict";
import test from "node:test";

import {
  classifyProviderHttpFailure,
  providerCompatibilityError,
} from "../../dist/provider/compatibility.js";

for (const status of [401, 403]) {
  test(`ChatGPT HTTP ${status} authentication guidance uses OAuth login, not an API key`, () => {
    const kind = classifyProviderHttpFailure(status);
    const error = providerCompatibilityError("chatgpt", kind, status);
    assert.equal(error.compatibilityKind, "authentication");
    assert.equal(error.status, status);
    assert.match(error.message, /\/login chatgpt/);
    assert.match(error.message, /dragons auth login --provider chatgpt/);
    assert.ok(error.message.includes(`HTTP ${status}`));
    assert.doesNotMatch(error.message, /API key|expired|revoked/i);
  });
}

test("API-key providers retain key-specific authentication guidance", () => {
  for (const provider of ["openai", "anthropic", "gemini", "openrouter"]) {
    const error = providerCompatibilityError(provider, "authentication", 401);
    assert.match(error.message, /Verify the configured API key/);
    assert.doesNotMatch(error.message, /chatgpt|\/login/);
  }
});

test("ChatGPT entitlement failures retain account and model guidance, not login advice", () => {
  const kind = classifyProviderHttpFailure(403, "workspace entitlement synthetic-private-body");
  const error = providerCompatibilityError("chatgpt", kind, 403);
  assert.equal(error.compatibilityKind, "entitlement");
  assert.match(error.message, /Review the selected account and model/);
  assert.doesNotMatch(error.message, /\/login|API key|synthetic-private-body/);
});
