import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { selectedTextEditor } from "../fixtures/selected-text-editor.mjs";
import { ComposerShortcuts } from "../../desktop/src/ConversationChrome.js";
import { presentation } from "../../desktop/src/presentation.js";

const request = vi.fn(), submit = vi.fn();
beforeEach(() => {
  presentation.status({ busy: false, stopped: false }); presentation.attachSession("inbound-fixture");
  request.mockReset().mockResolvedValue({ ok: false }); submit.mockReset();
  Object.defineProperty(window, "dragons", { configurable: true, value: { request } });
});
afterEach(cleanup);
function open(initial = "") {
  render(<form onSubmit={e => { e.preventDefault(); submit(); }}><textarea id="prompt" defaultValue={initial} /><ComposerShortcuts /></form>);
  fireEvent.click(screen.getByLabelText("Add context and options"));
  fireEvent.click(screen.getByRole("button", { name: "Import selected text" }));
  return { input: screen.getByLabelText("Selection document"), prompt: document.getElementById("prompt") as HTMLTextAreaElement };
}
const wire = (text: string) => JSON.stringify({ version: 1, text });
function choose(input: HTMLElement, bytes: Uint8Array, name = "selection.dragonsrequest", read = vi.fn(async () => bytes.buffer)) {
  const file = new File([new Uint8Array(bytes)], name);
  Object.defineProperty(file, "arrayBuffer", { value: read });
  fireEvent.change(input, { target: { files: [file] } });
  return read;
}
it("previews the exact selection from the VS Code command, adds only on a separate click, and never submits", async () => {
  const { input, prompt } = open(); const text = "Review this loop:\n\tfor (const x of xs) sum += x;";
  const dir = await mkdtemp(join(tmpdir(), "dragons-inbound-ui-"));
  try {
    const destination = join(dir, "selection.dragonsrequest");
    const fixture = selectedTextEditor(text, destination); await fixture.command();
    choose(input, new Uint8Array(await readFile(destination)));
  } finally { await rm(dir, { recursive: true, force: true }); }
  expect((await screen.findByLabelText("Selection preview") as HTMLTextAreaElement).value).toBe(text);
  expect(prompt.value).toBe(""); fireEvent.click(screen.getByRole("button", { name: "Add to empty draft" }));
  expect(prompt.value).toBe(text); await waitFor(() => expect(document.activeElement === prompt).toBe(true));
  expect(submit).not.toHaveBeenCalled();
  expect(request.mock.calls.every(([r]) => r.type === "voice_status")).toBe(true);
});
it("requires an attached session before opening an import", () => {
  presentation.currentSession.set(null); render(<ComposerShortcuts />);
  fireEvent.click(screen.getByLabelText("Add context and options"));
  const action = screen.getByRole("button", { name: "Import selected text" }) as HTMLButtonElement;
  expect(action.disabled).toBe(true); fireEvent.click(action); expect(screen.queryByLabelText("Selection document")).toBeNull();
});
it.each(["draft", "  ", "new draft"])("never replaces an existing or newer draft, including whitespace", async existing => {
  const { input, prompt } = open(existing === "new draft" ? "" : existing); choose(input, new TextEncoder().encode(wire("Selection")));
  await screen.findByLabelText("Selection preview");
  if (existing === "new draft") fireEvent.input(prompt, { target: { value: existing } });
  fireEvent.click(screen.getByRole("button", { name: "Add to empty draft" }));
  expect(prompt.value).toBe(existing); expect((await screen.findByRole("alert")).textContent).toMatch(/existing draft/i);
  fireEvent.click(screen.getByRole("button", { name: "Cancel" })); expect(submit).not.toHaveBeenCalled();
});
it.each([
  wire("\n /profile select another"), wire("look at @file(secret)"), wire("@url(https://example.com/)"), wire("@diff"),
  wire("<script>alert(1)</script>"), wire("a\u202eb"), wire("é".repeat(4097)), '{"version":1,"text":"hi","submit":true}', "not a selection document"
])("rejects unsupported documents without changing the composer", async contents => {
  const { input, prompt } = open(); choose(input, new TextEncoder().encode(contents));
  expect(await screen.findByRole("alert")).toBeTruthy(); expect(prompt.value).toBe("");
  expect(screen.queryByLabelText("Selection preview")).toBeNull(); expect(submit).not.toHaveBeenCalled();
});
it("refuses other file types and oversized files before reading bytes", async () => {
  const { input } = open();
  expect(choose(input, new Uint8Array(10), "other.txt")).not.toHaveBeenCalled();
  expect(choose(input, new Uint8Array(20000))).not.toHaveBeenCalled();
  expect(await screen.findByRole("alert")).toBeTruthy();
});
it.each(["cancel", "session", "busy", "disconnect"])("discards a pending read on %s", async reason => {
  const { input, prompt } = open(); let finish!: (b: ArrayBuffer) => void;
  const bytes = new TextEncoder().encode(wire("private fixture selection"));
  choose(input, bytes, undefined, vi.fn(() => new Promise<ArrayBuffer>(done => { finish = done; })));
  if (reason === "cancel") fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Cancel" }));
  else if (reason === "session") act(() => presentation.attachSession("different-fixture"));
  else act(() => presentation.status({ busy: reason === "busy", stopped: reason === "disconnect" }));
  await act(async () => finish(bytes.buffer)); expect(screen.queryByRole("dialog")).toBeNull();
  expect(prompt.value).toBe(""); expect(submit).not.toHaveBeenCalled();
});
