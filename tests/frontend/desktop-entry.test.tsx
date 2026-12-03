import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { DesktopEntry } from "../../desktop/src/DesktopEntry.js";

vi.mock("../../desktop/src/App.js", () => ({ App: () => <main>Workspace mounted</main> }));
const request = vi.fn();
beforeEach(() => {
  request.mockReset();
  Object.defineProperty(window, "dragons", { configurable: true, value: { request } });
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

it("home makes only a startup request and does not mount workspace or open a picker", async () => {
  request.mockResolvedValue({ ok: true, value: { mode: "home" } });
  render(<DesktopEntry />);
  expect(await screen.findByRole("button", { name: "Open project" })).toBeTruthy();
  expect(request.mock.calls).toEqual([[{ type: "desktop_startup" }]]);
  expect(screen.queryByText("Workspace mounted")).toBeNull();
});

it("only a trusted workspace startup reply mounts the existing app", async () => {
  request.mockResolvedValue({ ok: true, value: { mode: "workspace" } });
  render(<DesktopEntry />);
  expect(await screen.findByText("Workspace mounted")).toBeTruthy();
  expect(request.mock.calls).toEqual([[{ type: "desktop_startup" }]]);
});

it.each([false, true])("explicit selection is single-flight and opened=%s never mounts workspace locally", async (opened) => {
  request.mockResolvedValueOnce({ ok: true, value: { mode: "home" } });
  let resolve!: (value: unknown) => void;
  request.mockImplementationOnce(() => new Promise((done) => { resolve = done; }));
  render(<DesktopEntry />);
  const button = await screen.findByRole("button", { name: "Open project" });
  fireEvent.click(button); fireEvent.click(button);
  expect(request.mock.calls).toEqual([[{ type: "desktop_startup" }], [{ type: "desktop_open_workspace" }]]);
  expect((button as HTMLButtonElement).disabled).toBe(true);
  await act(async () => { resolve({ ok: true, value: { opened } }); });
  expect((button as HTMLButtonElement).disabled).toBe(false);
  expect(screen.queryByText("Workspace mounted")).toBeNull();
  expect(screen.queryByRole("alert")).toBeNull();
});

it.each(["error", "reject"])("picker %s is sanitized and can be retried", async (outcome) => {
  request.mockResolvedValueOnce({ ok: true, value: { mode: "home" } });
  if (outcome === "reject") request.mockRejectedValueOnce(new Error("private-detail"));
  else request.mockResolvedValueOnce({ ok: false, error: { message: "private-detail" } });
  render(<DesktopEntry />);
  fireEvent.click(await screen.findByRole("button", { name: "Open project" }));
  expect((await screen.findByRole("alert")).textContent).toContain("Unable to open the project");
  expect(document.body.textContent).not.toContain("private-detail");
  request.mockResolvedValueOnce({ ok: true, value: { opened: false } });
  fireEvent.click(screen.getByRole("button", { name: "Open project" }));
  await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
});

it("a failed runtime transition returns an actionable home, not a dead workspace", async () => {
  request.mockResolvedValue({ ok: true, value: { mode: "home", failed: true } });
  render(<DesktopEntry />);
  expect((await screen.findByRole("alert")).textContent).toContain("Unable to open the project");
  expect(screen.getByRole("button", { name: "Open project" })).toBeTruthy();
});

it.each([null, { mode: "unknown" }, { opened: true }])("malformed startup %j fails closed and supports retry", async (value) => {
  request.mockResolvedValueOnce({ ok: true, value });
  render(<DesktopEntry />);
  const retry = await screen.findByRole("button", { name: "Retry" });
  expect(screen.queryByText("Workspace mounted")).toBeNull();
  request.mockResolvedValueOnce({ ok: true, value: { mode: "home" } });
  fireEvent.click(retry);
  expect(await screen.findByRole("button", { name: "Open project" })).toBeTruthy();
});

it("unmount invalidates a late startup reply", async () => {
  let resolve!: (value: unknown) => void;
  request.mockImplementationOnce(() => new Promise((done) => { resolve = done; }));
  const view = render(<DesktopEntry />);
  view.unmount();
  await act(async () => { resolve({ ok: true, value: { mode: "workspace" } }); });
  expect(screen.queryByText("Workspace mounted")).toBeNull();
  expect(request).toHaveBeenCalledTimes(1);
});
