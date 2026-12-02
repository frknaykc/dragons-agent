import assert from "node:assert/strict";
import test from "node:test";
import { RuntimeTextRedactor, redactStoredText, redactStoredTextWithAccounting } from "../../dist/runtime-redaction.js";

const samples = [
  ...["cookie", "set-cookie", "set_cookie", "setCookie", "id_token", "id-token", "idToken"].flatMap(key => [
    `Before {"${key}":"fixtureCredential with spaces"} after.`,
    `Before '${key}' = 'fixtureCredential' after.`,
  ]),
  "Before Cookie: session=fixtureCredential; other=fixtureCredential\nafter.",
  "Before Set-Cookie: session=fixtureCredential; Path=/; HttpOnly\nafter.",
  "Before Authorization: Basic fixtureCredential after.",
  'Before {"authorization":"Basic fixtureCredential"} after.',
  "Before Bearer fixtureCredential after.",
  "Before api_key = fixtureCredential after.",
  'Before {"password": "fixtureCredential with spaces"} after.',
  "Before https://fixture.invalid/?token=fixtureCredential&next=ok after.",
  "Before sk-fixtureCredential after.",
];

test("M71 streaming redaction is independent of chunk boundaries", () => {
  for (const text of samples) {
    for (let split = 0; split <= text.length; split += 1) {
      const redactor = new RuntimeTextRedactor();
      const output = redactor.push(text.slice(0, split)) + redactor.push(text.slice(split)) + redactor.finish();
      assert.doesNotMatch(output, /fixtureCredential/);
      assert.match(output, /\[REDACTED\]/);
      assert.match(output, /Before /);
      assert.match(output, /after\./);
    }
    const redactor = new RuntimeTextRedactor();
    const output = [...text].map((char) => redactor.push(char)).join("") + redactor.finish();
    assert.doesNotMatch(output, /fixtureCredential/);
  }
});

test("M71 redaction preserves ordinary text and streams completed words", () => {
  const text = 'Normal response. Unicode: Türkçe 😀\nA quoted "word" remains. password policy';
  for (let split = 0; split <= text.length; split += 1) {
    const redactor = new RuntimeTextRedactor();
    assert.equal(redactor.push(text.slice(0, split)) + redactor.push(text.slice(split)) + redactor.finish(), text);
  }
  const redactor = new RuntimeTextRedactor();
  assert.equal(redactor.push("Useful streamed words "), "Useful streamed words ");
});

test("M71 redaction bounds unfinished tokens and resets per response", () => {
  const redactor = new RuntimeTextRedactor();
  const output = redactor.push("x".repeat(32_000)) + redactor.finish();
  assert.ok(output.length < 100);
  assert.equal(redactor.push("next response ") + redactor.finish(), "next response ");
  const secret = new RuntimeTextRedactor();
  assert.doesNotMatch(secret.push('password="fixtureCredential') + secret.finish(), /fixtureCredential/);
});

test("complete redaction accounts original removed bytes without marker expansion or overlapping passes", () => {
  const github = "ghp_" + "a".repeat(20);
  const pem = "-----BEGIN PRIVATE KEY-----\nfixture\n-----END PRIVATE KEY-----";
  for (const [input, expected] of [
    ["normal 😀 password policy", 0], ["token=x", 1], ['token="é😀"', 8],
    ["Bearer x", 1], ["Cookie: a=b; c=d\n", 8], ["sk-test", 7],
    [github, Buffer.byteLength(github)], [pem, Buffer.byteLength(pem)],
    [`token=${pem}`, Buffer.byteLength(pem)],
    [`${github} é ${pem} 😀 ${github}`, 2 * Buffer.byteLength(github) + Buffer.byteLength(pem)],
    ["x".repeat(9000), 9000], ["password" + " ".repeat(9000), Buffer.byteLength("password" + " ".repeat(9000)) - 8192],
  ] as const) {
    const result = redactStoredTextWithAccounting(input);
    assert.equal(result.text, redactStoredText(input)); assert.equal(result.removedBytes, expected);
  }
  for (const input of samples) {
    const result = redactStoredTextWithAccounting(input);
    assert.equal(result.text, redactStoredText(input)); assert.ok(result.removedBytes > 0);
    assert.ok(result.removedBytes <= Buffer.byteLength(input));
  }
});
