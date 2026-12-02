import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { ComposerShortcuts } from "../../desktop/src/ConversationChrome.js";
import { ComposerContext } from "../../desktop/src/ComposerContext.js";
import { presentation } from "../../desktop/src/presentation.js";

const request = vi.fn();
beforeEach(() => {
  presentation.status({ busy: false, stopped: false }); presentation.attachSession("attachments-session");
  request.mockReset().mockResolvedValue({ ok: true, value: { path: "", entries: [
    { name: "src", path: "src", kind: "directory" }, { name: "photo.png", path: "photo.png", kind: "file" },
    { name: "readme.txt", path: "readme.txt", kind: "file" },
  ], truncated: false } });
  Object.defineProperty(window, "dragons", { configurable: true, value: { request } });
});
afterEach(cleanup);
function open(kind: string) {
  render(<><ComposerShortcuts /><ComposerContext /><textarea id="prompt" defaultValue="Existing draft" /></>);
  fireEvent.click(screen.getByLabelText("Add context and options"));
  fireEvent.click(screen.getByRole("button", { name: kind }));
  return screen.getByRole("dialog", { name: `Add ${kind}` });
}
it.each([["Image", "photo.png", "image"], ["Folder", "src", "folder"], ["File", "readme.txt", "file"], ["URL", "https://example.com/docs", "url"]])("adds %s as explicit draft context without sending or fetching content", async (label, value, kind) => {
  const dialog = open(label);
  fireEvent.change(within(dialog).getByRole("textbox"), { target: { value } });
  fireEvent.click(within(dialog).getByRole("button", { name: "Add to message" }));
  const prompt = document.getElementById("prompt") as HTMLTextAreaElement;
  expect(prompt.value).toBe(`Existing draft @${kind}(${value}) `);
  expect(screen.queryByRole("dialog")).toBeNull();
  await act(async () => {});
  expect(screen.getByRole("button", { name: `Remove ${kind} reference ${value}` })).toBeTruthy();
  expect(request.mock.calls.every(([input]) => ["workspace_list", "voice_status", "session_transcript"].includes(input.type))).toBe(true);
  if (kind === "url") expect(request.mock.calls.some(([input]) => input.type === "workspace_list")).toBe(false);
});
it("browses bounded workspace metadata and selects a file", async () => {
  const dialog = open("File");
  fireEvent.click(await within(dialog).findByRole("button", { name: "readme.txt" }));
  expect((within(dialog).getByRole("textbox") as HTMLInputElement).value).toBe("readme.txt");
  expect(request).toHaveBeenCalledWith({ type: "workspace_list", path: "" });
});
it("distinguishes a filtered image listing from an empty folder", async () => {
  request.mockResolvedValue({ ok: true, value: { path: "", truncated: false,
    entries: [{ kind: "file", name: "notes.txt", path: "notes.txt" }] } });
  const dialog = open("Image");
  expect(await within(dialog).findByText("No matching entries in this listing.")).toBeTruthy();
  expect(within(dialog).queryByText("No entries in this folder.")).toBeNull();
});
it.each(["../outside", "/absolute/file", "bad) @file(other", "folder\\file"])("rejects an unsupported path %s without touching the draft", async (value) => {
  const dialog = open("File");
  fireEvent.change(within(dialog).getByRole("textbox"), { target: { value } });
  fireEvent.click(within(dialog).getByRole("button", { name: "Add to message" }));
  expect(within(dialog).getByRole("alert")).toBeTruthy();
  expect((document.getElementById("prompt") as HTMLTextAreaElement).value).toBe("Existing draft");
  await act(async () => {});
});
it("does not add a URL with credentials or fetch it while editing", () => {
  const dialog = open("URL");
  fireEvent.change(within(dialog).getByRole("textbox"), { target: { value: "https://user:fake@example.com/private" } });
  fireEvent.click(within(dialog).getByRole("button", { name: "Add to message" }));
  expect(within(dialog).getByRole("alert")).toBeTruthy();
  expect(request.mock.calls.every(([input]) => ["voice_status", "session_transcript"].includes(input.type))).toBe(true);
});
it("closes on admission changes and rejects late listing responses", async () => {
  let resolve!: (value: unknown) => void;
  request.mockImplementation((input) => input.type === "workspace_list" ? new Promise((done) => { resolve = done; }) : Promise.resolve({ ok: false }));
  open("Image");
  act(() => presentation.status({ busy: true, stopped: false }));
  await act(async () => resolve({ ok: true, value: { path: "", entries: [{ name: "late.png", path: "late.png", kind: "file" }], truncated: false } }));
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(screen.queryByText("late.png")).toBeNull();
  expect((document.getElementById("prompt") as HTMLTextAreaElement).value).toBe("Existing draft");
});
