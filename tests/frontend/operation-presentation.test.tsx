import { expect, it } from "vitest";
import { createPresentation } from "../../desktop/src/presentation.js";
import { CHAT_OPERATION_MAX_RETAINED_BYTES } from "../../src/chat-presentation-contracts.js";

const uuid = (n: number) => `00000000-0000-4000-8000-${n.toString(16).padStart(12, "0")}`;
const scope = { sessionId: uuid(1), runId: uuid(2) };
const lifecycle = uuid(3);
const start = { ...scope, type: "run_started", operationLifecycle: lifecycle };
const activity = (n: number) => ({ ...scope, type: "tool_activity", toolName: "edit_file", operation: "WRITE", phase: "completed", ok: true, operationId: uuid(n) });
function projection(n: number, text = "historical text") {
  return { version: 1, ...scope, lifecycle, operationId: uuid(n), completion: "success", changes: { state: "available", receiptId: uuid(n + 200), omittedFiles: 0, uncertainPaths: false,
    files: [{ path: "file.txt", change: "modified", patch: { state: "available", truncated: false, omittedRows: 0, hunks: [{ oldStart: 1, newStart: 1, rows: [{ kind: "added", text }] }] } }] } };
}
const event = (p: unknown) => ({ ...scope, type: "operation_patch", projection: p });

it("attaches validated historical evidence just once to an observed row of the current run and lifecycle", () => {
  const view = createPresentation(); view.attachSession(scope.sessionId); view.event(start);
  view.event(activity(10)); const expected = projection(10);
  for (const invalid of [{ ...expected, lifecycle: uuid(4) }, { ...expected, runId: uuid(5) }, { ...expected, sessionId: uuid(6) }, { ...expected, operationId: uuid(11) }, { ...expected, extra: true }]) view.event(event(invalid));
  expect(view.tools.get()[0]?.patch).toBeUndefined();
  view.event(event(expected)); view.event(event(projection(10, "late replacement")));
  expect(view.tools.get()[0]?.patch).toEqual(expected);
  view.attachSession(scope.sessionId); view.event(event(expected)); view.event(start); view.event(activity(10));
  expect(view.tools.get()).toEqual([]);
});

it("evicts oldest patch bytes without deleting their activity rows or restoring an evicted receipt", () => {
  const view = createPresentation(); view.attachSession(scope.sessionId); view.event(start);
  for (let n = 10; n < 45; n++) { view.event(activity(n)); view.event(event(projection(n, "ç".repeat(3350)))); }
  const rows = view.tools.get(); expect(rows).toHaveLength(35);
  const retained = rows.flatMap(row => row.patch ? [row.patch] : []);
  expect(retained.length).toBeGreaterThan(0); expect(retained.length).toBeLessThan(35);
  expect(new TextEncoder().encode(JSON.stringify(retained)).length).toBeLessThanOrEqual(CHAT_OPERATION_MAX_RETAINED_BYTES);
  expect(rows.at(-1)?.patch?.operationId).toBe(uuid(44)); expect(rows[0]?.patch).toBeUndefined();
  view.event(event(projection(10))); expect(view.tools.get()[0]?.patch).toBeUndefined();
  for (let n = 50; n < 115; n++) view.event(activity(n));
  view.event(event(projection(44))); expect(view.tools.get()).toHaveLength(60);
  expect(view.tools.get().some(row => row.operationId === uuid(44))).toBe(false);
});
