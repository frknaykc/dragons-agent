import assert from "node:assert/strict";
import test from "node:test";
import { validateDesktopSnapshotDisplay, DESKTOP_SNAPSHOT_DISPLAY_MAX_BYTES, DESKTOP_TRANSCRIPT_MAX_RESULT_BYTES } from "../../dist/session-snapshot-display-contracts.js";

const targetId = "11111111-1111-1111-1111-111111111111";
const sourceId = "22222222-2222-2222-2222-222222222222";
const present = () => ({ version: 1, targetId, history: { state: "present", sourceId,
  capturedAt: "2026-11-25T12:00:00.000Z", sourceUpdatedAt: null,
  text: "<snapshot-history>historical data</snapshot-history>", displayAdjusted: false,
  sourceOmissions: { omittedMessages: 2, truncatedMessages: 1, omittedTextBytes: 30 },
  formatOmissions: { omittedMessages: 0, truncatedMessages: 0, omittedTextChars: 0 },
} });
const validate = (value: unknown) => validateDesktopSnapshotDisplay(value, targetId);

test("explicit absence is distinct from absent extension, null, and unavailable", () => {
  const absent = { version: 1, targetId, history: { state: "absent" } };
  assert.deepEqual(validate(absent), absent);
  for (const value of [undefined, null, {}, { ...absent, history: { state: "unavailable" } },
    { ...absent, history: { state: "absent", text: "" } }]) assert.throws(() => validate(value));
});
test("present display is detached and omission domains remain distinct", () => {
  const value = present(); const result = validate(value);
  assert.deepEqual(result, value);
  value.history.sourceOmissions.omittedMessages = 99;
  assert.equal(result.history.state, "present");
  if (result.history.state === "present") assert.equal(result.history.sourceOmissions.omittedMessages, 2);
});
test("exact target matching and canonical identifiers are required, not source matching", () => {
  assert.throws(() => validateDesktopSnapshotDisplay(present(), sourceId));
  for (const target of ["", "session", targetId.toUpperCase() + "A", null]) assert.throws(() => validate({ ...present(), targetId: target }));
  assert.throws(() => validateDesktopSnapshotDisplay(present(), "not-an-id"));
});
test("rejects authority fields, unknown keys, unsupported versions and malformed variants", () => {
  for (const key of ["messages", "continuation", "pin", "sourceDigest", "approval", "path", "toJSON"]) {
    assert.throws(() => validate({ ...present(), [key]: "forbidden" }));
    assert.throws(() => validate({ ...present(), history: { ...present().history, [key]: "forbidden" } }));
  }
  for (const history of [[], null, "present", { state: "present" }]) assert.throws(() => validate({ ...present(), history }));
  assert.throws(() => validate({ ...present(), version: 2 }));
});
test("rejects prototypes, symbols, hidden properties and accessors without invoking getters", () => {
  let calls = 0;
  for (const atHistory of [false, true]) {
    const value = present(); const object = atHistory ? value.history : value;
    Object.defineProperty(object, atHistory ? "text" : "history", { enumerable: true, get() { calls++; throw new Error("getter"); } });
    assert.throws(() => validate(value));
  }
  assert.equal(calls, 0);
  assert.throws(() => validate(Object.assign(Object.create({ inherited: true }), present())));
  assert.throws(() => validate({ ...present(), [Symbol("extra")]: true }));
  const hidden = present(); Object.defineProperty(hidden, "extra", { value: true }); assert.throws(() => validate(hidden));
  assert.deepEqual(validate(Object.assign(Object.create(null), present())), present());
});
test("text bound counts UTF-16, accepts complete Unicode, rejects controls and lone surrogates", () => {
  for (const text of ["a".repeat(16000), "😀".repeat(8000), "界".repeat(16000), "line\n\tdata"]) {
    const value = present(); value.history.text = text; assert.deepEqual(validate(value), value);
  }
  for (const text of ["", "a".repeat(16001), "😀".repeat(8000) + "x", "\ud800", "\udfff", "\u0000", "\u202e", "\u2066"]) {
    const value = present(); value.history.text = text; assert.throws(() => validate(value));
  }
});
test("timestamps, adjustment boolean, and finite bounded loss counts are strict", () => {
  for (const capturedAt of ["yesterday", "2026-02-30T00:00:00.000Z", "2026-11-25T12:00:00Z"]) {
    assert.throws(() => validate({ ...present(), history: { ...present().history, capturedAt } }));
  }
  for (const count of [-1, NaN, Infinity, 0.5, "1", 1048577]) {
    const value = present(); (value.history.sourceOmissions as Record<string, unknown>).omittedTextBytes = count;
    assert.throws(() => validate(value));
  }
  assert.throws(() => validate({ ...present(), history: { ...present().history, displayAdjusted: "true" } }));
  const value = present(); value.history.formatOmissions.omittedMessages = 41; assert.throws(() => validate(value));
  value.history.formatOmissions.omittedMessages = 0; value.history.formatOmissions.omittedTextChars = 12001; assert.throws(() => validate(value));
});
test("rejects contradictory age and omission metadata", () => {
  const value = present();
  assert.throws(() => validate({ ...value, history: { ...value.history, sourceUpdatedAt: "2026-11-26T12:00:00.000Z" } }));
  value.history.sourceOmissions.omittedTextBytes = 0; assert.throws(() => validate(value));
  value.history.sourceOmissions.omittedTextBytes = 30;
  value.history.formatOmissions.truncatedMessages = 1; assert.throws(() => validate(value));
  value.history.formatOmissions.omittedTextChars = 1; value.history.formatOmissions.omittedMessages = 40;
  assert.throws(() => validate(value));
});
test("bounded serialized display fits independent transcript cap; not the command byte cap", () => {
  const value = present(); value.history.text = "界".repeat(16000);
  const result = validate(value);
  assert.ok(new TextEncoder().encode(JSON.stringify(result)).length <= DESKTOP_SNAPSHOT_DISPLAY_MAX_BYTES);
  assert.equal(DESKTOP_SNAPSHOT_DISPLAY_MAX_BYTES, 65536);
  assert.equal(DESKTOP_TRANSCRIPT_MAX_RESULT_BYTES, 524288);
});
test("validator is structural only: literal references are not expanded or interpreted", () => {
  const value = present(); value.history.text = "@file(/private/example) <script>literal</script> https://example.invalid";
  assert.deepEqual(validate(value), value);
});
