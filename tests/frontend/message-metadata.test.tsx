import { expect, it } from "vitest";
import { createPresentation } from "../../desktop/src/presentation.js";

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const binding = { sessionId: uuid(1), sourceId: uuid(1), lifecycle: uuid(2), sourceRevision: "1".repeat(64), boundary: { kind: "message", messageId: uuid(3) } };
const time = { at: "2026-11-01T09:08:07.000Z", provenance: "host_completion" };
const metadata = { time, branch: { state: "available", binding } };

it("retains only verified preview counts with the saved row and clears them on replacement", () => {
  const view = createPresentation(); view.attachSession(uuid(1));
  const preview = { omittedMessages: 1, truncatedMessages: 0, omittedTextBytes: 7, importedHistoryExcluded: false };
  const sink = view.message("assistant", "saved", metadata, preview);
  const [saved] = view.messages.get(); expect(saved?.prefixPreview).toEqual(preview);
  for (const invalid of [{ ...preview, omittedMessages: -1 }, { ...preview, extra: true }, { ...preview, importedHistoryExcluded: 1 }]) {
    sink.present(metadata, invalid); expect(view.messages.get()[0]?.prefixPreview).toBeUndefined();
    expect(view.messages.get()[0]?.presentation?.time).toEqual(time);
  }
  sink.present(metadata, preview); expect(view.messages.get()[0]?.prefixPreview).toEqual(preview);
  sink.textContent = "changed"; expect(view.messages.get()[0]?.prefixPreview).toBeUndefined();
});

it("keeps saved metadata on its exact row without inventing time for legacy or partial messages", () => {
  const view = createPresentation(); view.attachSession(uuid(1));
  const life = view.sessionLifecycle.get();
  view.message("assistant", "same", metadata);
  view.message("assistant", "same");
  const [saved, live] = view.messages.get();
  expect(saved?.presentation).toEqual(metadata); expect(live?.presentation).toBeUndefined();
  expect(view.messageBinding(saved!.id, life)).toEqual(binding);
  expect(view.messageBinding(live!.id, life)).toBeUndefined();
  view.message("user", "mismatched time", metadata);
  view.message("assistant", "foreign", { ...metadata, branch: { state: "available", binding: { ...binding, sourceId: uuid(5), sessionId: uuid(5) } } });
  expect(view.messages.get().slice(-2).every(row => !row.presentation)).toBe(true);
  view.attachSession(uuid(1)); expect(view.messageBinding(saved!.id, life)).toBeUndefined();
});

it("updates only the captured live sink, invalidates metadata on text change and ignores stale sink updates", () => {
  const view = createPresentation(); view.attachSession(uuid(1));
  const sink = view.message("assistant", "final"); const id = view.messages.get()[0]!.id;
  sink.present(metadata); expect(view.messageBinding(id, view.sessionLifecycle.get())).toEqual(binding);
  sink.textContent = "uncommitted delta"; expect(view.messages.get()[0]?.presentation).toBeUndefined();
  view.attachSession(uuid(1)); view.message("assistant", "final"); sink.present(metadata);
  expect(view.messages.get()[0]?.presentation).toBeUndefined();
  const next = view.message("assistant", "final", metadata); view.status({ busy: false, stopped: true });
  next.present(metadata); expect(view.messageBinding(view.messages.get().at(-1)!.id, view.sessionLifecycle.get())).toBeUndefined();
});
