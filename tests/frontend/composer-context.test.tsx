import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { ComposerContext } from "../../desktop/src/ComposerContext.js";
import { presentation } from "../../desktop/src/presentation.js";

const request = vi.fn();
beforeEach(() => {
  presentation.status({ busy: false, stopped: false }); presentation.attachSession("context-session");
  request.mockReset().mockResolvedValue({ ok: true, value: { skills: [{ id: "review", scope: "PROJECT" }] } });
  Object.defineProperty(window, "dragons", { configurable: true, value: { request } });
});
afterEach(cleanup);
it("leaves an empty context row out instead of duplicating the composer workspace badge", async () => {
  request.mockResolvedValue({ ok: true, value: { skills: [] } });
  await act(async () => { render(<><ComposerContext /><textarea id="prompt" /></>); });
  expect(screen.queryByLabelText("Selected context")).toBeNull();
  expect(screen.queryByText("Launch workspace")).toBeNull();
});
it("decorates bounded references without reading files or sending, and removes only the current draft token", async () => {
  const send = vi.fn();
  render(<><ComposerContext /><form onSubmit={send}><textarea id="prompt" defaultValue="Review @file(src/main.ts) and @folder(src) `@file(ignore.ts)`" /></form></>);
  await screen.findByText("PROJECT skill · review");
  expect(request).toHaveBeenCalledWith({ type: "session_transcript", sessionId: "context-session" });
  expect(request).toHaveBeenCalledTimes(1);
  expect(screen.queryByRole("button", { name: /ignore.ts/ })).toBeNull();
  const prompt = screen.getByRole("textbox") as HTMLTextAreaElement;
  fireEvent.click(screen.getByRole("button", { name: "Remove file reference src/main.ts" }));
  expect(prompt.value).toBe("Review  and @folder(src) `@file(ignore.ts)`");
  const remove = screen.getByRole("button", { name: "Remove folder reference src" });
  prompt.value = "keep a newly changed draft";
  fireEvent.click(remove); expect(prompt.value).toBe("keep a newly changed draft");
  expect(send).not.toHaveBeenCalled(); expect(request).toHaveBeenCalledTimes(1);
});
it("drops stale skill metadata when the active session changes and clears context on disconnect", async () => {
  let resolve!: (value: unknown) => void;
  request.mockImplementationOnce(() => new Promise((done) => { resolve = done; }));
  request.mockResolvedValue({ ok: true, value: { skills: [] } });
  render(<><ComposerContext /><textarea id="prompt" /></>);
  act(() => presentation.attachSession("other-session"));
  await act(async () => resolve({ ok: true, value: { skills: [{ id: "old-skill", scope: "USER" }] } }));
  expect(screen.queryByText(/old-skill/)).toBeNull();
  act(() => presentation.status({ busy: false, stopped: true }));
  expect(screen.queryByLabelText("Selected context")).toBeNull();
});
