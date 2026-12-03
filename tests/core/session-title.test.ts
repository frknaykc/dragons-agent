import assert from "node:assert/strict";
import test from "node:test";
import { deriveSessionTitle, isSafeSessionTitle, sessionDisplayTitle, withCommittedSessionTitle } from "../../dist/session-title.js";
import type { DragonsSession, SessionMessage } from "../../dist/session-store.js";

const exchange = (content: string, answer = "A committed answer."): SessionMessage[] => [
  { role: "user", content, createdAt: "2026-11-26T00:00:00.000Z" },
  { role: "assistant", content: answer, createdAt: "2026-11-26T00:00:01.000Z" },
];
const session = (): DragonsSession => ({ version: 1, id: "abcdefab-cdef-4abc-8def-abcdefabcdef", createdAt: "2026-11-26T00:00:00.000Z",
  updatedAt: "2026-11-26T00:00:00.000Z", workingDirectory: "/fixture", provider: "local", model: "fixture", messages: [] });

test("titles extract deterministic Turkish and English topic phrases, not prompt prefixes", () => {
  for (const [input, expected] of [
    ["Please can you explain **TypeScript generic types**?", "TypeScript generic types"],
    ["Merhaba, lütfen React bileşen testleri hakkında bilgi ver.", "React bileşen testleri"],
    ["Lütfen İstanbul ulaşım seçenekleri açıkla.", "İstanbul ulaşım seçenekleri"],
    ["DNS?", "DNS"], ["Önbellek", "Önbellek"],
    ["# Explain `Promise.all` behavior", "Promise.all behavior"],
    ["Please explain class inheritance", "class inheritance"],
    ["React rendering\n```ts\nconst value = 1;\n```", "React rendering"],
  ]) {
    assert.equal(deriveSessionTitle(exchange(input!)), expected);
    assert.equal(deriveSessionTitle(exchange(input!)), deriveSessionTitle(exchange(input!)));
  }
});

test("greetings, generic replies and code-only input never borrow an assistant-invented topic", () => {
  for (const input of ["", "Hello!", "HI", "Hi, how are you?", "Merhaba", "Günaydın!", "İyi akşamlar", "GOOD MORNING", "Thanks", "Continue", "Help!", "Could you help me?", "Lütfen yardım eder misin?",
    "```ts\nconst x = 1;\n```", "~~~python\nprint('hello')", "    example code", 'console.log("hello")', "const x = 1;", "pnpm install", "SELECT * FROM users", "<div>hello</div>"]) {
    assert.equal(deriveSessionTitle(exchange(input, "Here is a detailed invented database topic.")), undefined, input);
  }
  assert.equal(deriveSessionTitle(exchange("React rendering").slice(0, 1)), undefined, "uncommitted user row");
  assert.equal(deriveSessionTitle(exchange("React rendering", "")), undefined, "empty answer");
});

test("complete source admission rejects secrets and controls before title clipping", () => {
  const secrets = ["sk-" + "fixture".repeat(3), "ghp_" + "fixture".repeat(2), "AIza" + "fixture".repeat(2),
    "github_pat_" + "fixture".repeat(2), "eyJ" + "fixture".repeat(2) + "." + "fixture".repeat(2) + "." + "fixture".repeat(2),
    "password: fixture-only-value", "Authorization: Bearer fixture-only-value", "Cookie: a=fixture; b=fixture",
    "-----BEGIN PRIVATE KEY-----\nfixture-only\n-----END PRIVATE KEY-----", "https://example.invalid/?token=fixture-only", "person@example.invalid"];
  for (const secret of secrets) {
    assert.equal(deriveSessionTitle(exchange("Please explain React rendering " + "more details ".repeat(30) + secret)), undefined);
    assert.equal(isSafeSessionTitle(secret), false);
  }
  for (const control of ["\u0000", "\u001b", "\u0085", "\u202e", "\u2066", "\u200b", "\ud800"]) {
    assert.equal(deriveSessionTitle(exchange(`React${control}rendering`)), undefined);
  }
});

test("sampling and output bounds retain whole words and never inspect a fifth row", () => {
  assert.equal(deriveSessionTitle([...exchange("Hello"), ...exchange("Thanks"), ...exchange("React rendering")]), undefined);
  assert.equal(deriveSessionTitle(exchange("React rendering " + "word ".repeat(1_600))), undefined);
  assert.equal(deriveSessionTitle(exchange("x".repeat(8_001))), undefined);
  const long = deriveSessionTitle(exchange("internationalization accessibility interoperability synchronization optimization documentation configuration integration"));
  assert.ok(long && long.length <= 100 && long.split(" ").length <= 8);
  assert.equal(isSafeSessionTitle("a".repeat(101)), false);
  assert.equal(deriveSessionTitle(exchange("React rendering", "x".repeat(8_001))), undefined);
  const bounded = [...exchange("Hi", "x".repeat(7_950)), ...exchange("React rendering", "done")];
  assert.equal(deriveSessionTitle(bounded), "React rendering");
});

test("first meaningful committed exchange fixes title, while empty/manual/unknown provenance stay explicit", () => {
  const current = session();
  current.messages = exchange("Hello");
  const named = withCommittedSessionTitle(current, exchange("React rendering"));
  assert.equal(named.desktop?.title, "React rendering");
  assert.deepEqual(named.desktop?.titleProvenance, { kind: "auto", generatorVersion: 1 });
  assert.equal(withCommittedSessionTitle(named, exchange("Different subject")), named);
  assert.equal(current.desktop, undefined);
  for (const desktop of [
    { title: "My name", tags: ["saved"] },
    { title: "Manual", tags: [], titleProvenance: { kind: "manual" as const } },
    { title: "", tags: [], titleProvenance: { kind: "manual" as const } },
  ]) {
    const protectedSession = { ...current, desktop };
    assert.equal(withCommittedSessionTitle(protectedSession, exchange("React rendering")), protectedSession);
  }
});

test("latest metadata is merged without mutating tags, organization, continuation or other fields", () => {
  const current = { ...session(), desktop: { title: "", tags: ["recent"], organization: { pinned: true, color: "blue" as const } },
    continuation: { responseId: "fixture" }, skills: [] };
  const before = structuredClone(current);
  const named = withCommittedSessionTitle(current, exchange("React rendering"));
  assert.deepEqual(current, before);
  assert.deepEqual(named, { ...before, desktop: { ...before.desktop, title: "React rendering", titleProvenance: { kind: "auto", generatorVersion: 1 } } });
});

test("read fallback is pure, excludes incomplete turns and never replaces a nonempty manual name", () => {
  const current = { ...session(), messages: exchange("Please explain React rendering") };
  const before = structuredClone(current);
  assert.equal(sessionDisplayTitle(current), "React rendering");
  assert.deepEqual(current, before);
  assert.equal(sessionDisplayTitle({ ...current, messages: exchange("Hello") }), "Session abcdefab");
  assert.equal(sessionDisplayTitle({ ...current, desktop: { title: "Saved name", tags: [] } }), "Saved name");
  assert.equal(sessionDisplayTitle({ ...current, desktop: { title: "", tags: [], titleProvenance: { kind: "manual" } } }), "Session abcdefab");
  assert.equal(sessionDisplayTitle({ ...current, desktop: { title: "password: fixture-only-value", tags: [] } }), "Session abcdefab");
});
