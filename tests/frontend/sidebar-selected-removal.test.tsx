import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { SidebarSessions } from "../../desktop/src/SidebarSessions.js";
import { presentation, type SavedSession } from "../../desktop/src/presentation.js";

const ordinary: SavedSession = { id: "00000000-0000-0000-0000-000000000001", title: "Customer demo notes",
  provider: "local", model: "fixture", updatedAt: "2026-01-02T00:00:00.000Z" };
const selected = { ...ordinary, id: "00000000-0000-0000-0000-000000000002" };
const request = vi.fn();
const refreshed = vi.fn();

beforeEach(() => {
  vi.stubGlobal("dragons", { request: request.mockReset(), events: vi.fn() });
  const refresh = document.createElement("button");
  refresh.id = "sessions-refresh"; refresh.onclick = refreshed.mockReset(); document.body.append(refresh);
  presentation.status({ busy: false, stopped: false });
  presentation.sessionList([ordinary, selected]);
});
afterEach(() => {
  cleanup();
  document.getElementById("sessions-refresh")?.remove();
  presentation.status({ busy: false, stopped: true });
  vi.unstubAllGlobals();
});
function openDelete(id: string) {
  fireEvent.keyDown(screen.getByRole("button", { name: `Session actions ${id}` }), { key: "Enter" });
  fireEvent.click(screen.getByRole("menuitem", { name: "Delete session" }));
  return within(screen.getByRole("dialog"));
}
function deferredReply() {
  let finish!: (reply: unknown) => void;
  const reply = new Promise<unknown>((resolve) => { finish = resolve; });
  return { reply, finish };
}

it("shows the title and full selected ID before confirmation, and the exact confirmed removal afterward", async () => {
  request.mockResolvedValue({ ok: true, value: true });
  render(<SidebarSessions />);
  const dialog = openDelete(selected.id);
  expect(dialog.getByText(ordinary.title!)).toBeTruthy();
  expect(dialog.getByText(selected.id)).toBeTruthy();
  expect(dialog.queryByText(ordinary.id)).toBeNull();
  expect(request).not.toHaveBeenCalled();
  fireEvent.click(dialog.getByRole("button", { name: "Delete permanently" }));
  expect((await screen.findByRole("status")).textContent).toBe(`Deleted session ${selected.id}.`);
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(request.mock.calls).toEqual([[{ type: "session_remove", sessionId: selected.id }]]);
  expect(refreshed).toHaveBeenCalledTimes(1);
});

it.each([
  ["busy refusal", { ok: false, error: { code: "BUSY" } }, "Deletion blocked"],
  ["closed host", { ok: false, error: { code: "CLOSED" } }, "Could not confirm deletion"],
  ["unclassified host failure", { ok: false, error: { code: "RUNTIME_ERROR" } }, "Could not confirm deletion"],
  ["unexpected success payload", { ok: true, value: false }, "Could not confirm deletion"],
  ["lost reply", undefined, "Could not confirm deletion"],
] as const)("reports the exact selected ID without claiming deletion on %s", async (_label, reply, outcome) => {
  if (reply) request.mockResolvedValue(reply); else request.mockRejectedValue(new Error("disconnected"));
  render(<SidebarSessions />);
  const dialog = openDelete(selected.id);
  fireEvent.click(dialog.getByRole("button", { name: "Delete permanently" }));
  const notice = (await dialog.findByRole("status")).textContent;
  expect(notice).toContain(outcome);
  expect(notice).toContain(selected.id);
  expect(notice).not.toContain(ordinary.id);
  expect(refreshed).not.toHaveBeenCalled();
  expect(request.mock.calls).toEqual([[{ type: "session_remove", sessionId: selected.id }]]);
});

it("identifies an attached session as blocked without contacting the host", () => {
  presentation.attachSession(selected.id);
  render(<SidebarSessions />);
  const dialog = openDelete(selected.id);
  expect(dialog.getByRole("status").textContent).toContain(selected.id);
  expect(dialog.getByRole("button", { name: "Delete permanently" }).hasAttribute("disabled")).toBe(true);
  expect(request).not.toHaveBeenCalled();
});

it("rejects an old confirmation even before the lifecycle change has repainted the dialog", () => {
  render(<SidebarSessions />);
  const form = (openDelete(selected.id).getByRole("button", { name: "Delete permanently" }) as HTMLButtonElement).form!;
  act(() => { presentation.attachSession(ordinary.id); fireEvent.submit(form); });
  expect(request).not.toHaveBeenCalled();
  expect(screen.queryByRole("dialog")).toBeNull();
});

it.each(["restart", "reattach"])("isolates duplicate confirmations and pending results across %s", async (transition) => {
  const old = deferredReply(), next = deferredReply();
  request.mockReturnValueOnce(old.reply).mockReturnValueOnce(next.reply);
  render(<SidebarSessions />);
  const form = (openDelete(selected.id).getByRole("button", { name: "Delete permanently" }) as HTMLButtonElement).form!;
  act(() => { fireEvent.submit(form); fireEvent.submit(form); });
  expect(request.mock.calls).toEqual([[{ type: "session_remove", sessionId: selected.id }]]);
  act(() => {
    if (transition === "restart") {
      presentation.status({ busy: false, stopped: true });
      presentation.status({ busy: false, stopped: false });
      presentation.sessionList([ordinary, selected]);
    }
    presentation.attachSession(selected.id);
  });
  expect(screen.queryByRole("dialog")).toBeNull();
  const dialog = openDelete(ordinary.id);
  const confirm = dialog.getByRole("button", { name: "Delete permanently" });
  fireEvent.click(confirm);
  await act(async () => { old.finish({ ok: true, value: true }); await old.reply; });
  expect(refreshed).not.toHaveBeenCalled();
  expect(dialog.queryByRole("status")).toBeNull();
  expect(confirm.hasAttribute("disabled")).toBe(true);
  expect(screen.getByRole("dialog")).toBeTruthy();
  await act(async () => { next.finish({ ok: true, value: true }); await next.reply; });
  expect(screen.getByRole("status").textContent).toBe(`Deleted session ${ordinary.id}.`);
  expect(request.mock.calls).toEqual([[{ type: "session_remove", sessionId: selected.id }], [{ type: "session_remove", sessionId: ordinary.id }]]);
  expect(refreshed).toHaveBeenCalledTimes(1);
});
