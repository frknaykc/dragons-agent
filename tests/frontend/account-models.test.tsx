import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ChatGPTAccount, parseAccountModels, useAccountModels } from "../../desktop/src/AccountModels.js";
import { presentation } from "../../desktop/src/presentation.js";

const request = vi.fn();
const catalogue = { provider: "chatgpt", source: "live", models: [{ id: "account-only", label: "Account only", reasoningLevels: ["low", "high"] }] };
function Models({ provider = "chatgpt" }: { provider?: string }) {
  const state = useAccountModels(provider);
  return <><button onClick={() => void state.refresh()}>Refresh</button><span>{state.catalogue?.models.map((model) => model.id).join(",")}</span>{state.error && <p role="alert">{state.error}</p>}</>;
}
beforeEach(() => {
  presentation.status({ busy: false, stopped: false }); request.mockReset();
  Object.defineProperty(window, "dragons", { configurable: true, value: { request } });
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });
it("account controls issue only explicit fixed local commands and clear metadata on account changes", async () => {
  const changed = vi.fn(); window.addEventListener("dragons:account-changed", changed);
  try {
    render(<ChatGPTAccount />);
    expect(request).not.toHaveBeenCalled();
    for (const [button, command] of [["Sign in to ChatGPT", "/login chatgpt"], ["Check sign-in status", "/auth chatgpt"], ["Sign out / cancel sign-in", "/logout chatgpt"]]) {
      request.mockResolvedValueOnce({ ok: true, value: { kind: "text", text: `Host result: ${command}` } });
      fireEvent.click(screen.getByRole("button", { name: button }));
      await screen.findByText(`Host result: ${command}`);
      expect(request).toHaveBeenLastCalledWith({ type: "slash", content: command });
    }
    expect(changed).toHaveBeenCalledTimes(6);
    expect(screen.queryByRole("textbox")).toBeNull();
  } finally { window.removeEventListener("dragons:account-changed", changed); }
});
it("account controls reject busy/disconnected gestures and ignore late replies", async () => {
  let resolve!: (value: unknown) => void;
  request.mockImplementationOnce(() => new Promise((done) => { resolve = done; }));
  render(<ChatGPTAccount />);
  act(() => presentation.status({ busy: true, stopped: false }));
  fireEvent.click(screen.getByRole("button", { name: "Sign in to ChatGPT" })); expect(request).not.toHaveBeenCalled();
  act(() => presentation.status({ busy: false, stopped: false }));
  fireEvent.click(screen.getByRole("button", { name: "Sign in to ChatGPT" }));
  act(() => presentation.status({ busy: false, stopped: true }));
  await act(async () => { resolve({ ok: true, value: { kind: "text", text: "late challenge" } }); });
  expect(screen.queryByText("late challenge")).toBeNull();
});
it.each(["success", "failure"])("account controls invalidate late %s across a batched disconnect/reconnect", async (outcome) => {
  let resolveOld!: (value: unknown) => void;
  let rejectOld!: (error: Error) => void;
  let resolveCurrent!: (value: unknown) => void;
  request.mockImplementationOnce(() => new Promise((resolve, reject) => { resolveOld = resolve; rejectOld = reject; }));
  render(<ChatGPTAccount />);
  const status = screen.getByRole("button", { name: "Check sign-in status" });
  fireEvent.click(status);
  act(() => {
    presentation.status({ busy: false, stopped: true });
    presentation.status({ busy: false, stopped: false });
  });
  expect(screen.queryByText("Contacting account service…")).toBeNull();
  expect((status as HTMLButtonElement).disabled).toBe(false);
  request.mockImplementationOnce(() => new Promise((resolve) => { resolveCurrent = resolve; }));
  fireEvent.click(status);
  expect(request).toHaveBeenCalledTimes(2);
  await act(async () => {
    if (outcome === "success") resolveOld({ ok: true, value: { kind: "text", text: "Obsolete sign-in status" } });
    else rejectOld(new Error("Obsolete transport failure"));
  });
  expect(screen.queryByText("Obsolete sign-in status")).toBeNull();
  expect(screen.queryByText(/Account operation unavailable/)).toBeNull();
  expect(screen.queryByText("Contacting account service…")).not.toBeNull();
  expect((status as HTMLButtonElement).disabled).toBe(true);
  await act(async () => { resolveCurrent({ ok: true, value: { kind: "text", text: "Not signed in." } }); });
  expect(screen.queryByText("Not signed in.")).not.toBeNull();
  expect((status as HTMLButtonElement).disabled).toBe(false);
});
it("account controls clear previously displayed status across a batched disconnect/reconnect", async () => {
  request.mockResolvedValueOnce({ ok: true, value: { kind: "text", text: "Stored sign-in from old connection" } });
  render(<ChatGPTAccount />);
  fireEvent.click(screen.getByRole("button", { name: "Check sign-in status" }));
  await screen.findByText("Stored sign-in from old connection");
  act(() => {
    presentation.status({ busy: false, stopped: true });
    presentation.status({ busy: false, stopped: false });
  });
  expect(screen.queryByText("Stored sign-in from old connection")).toBeNull();
  expect(request).toHaveBeenCalledTimes(1);
});
it("model refresh is explicit and rejects late account/provider/disconnect results", async () => {
  request.mockResolvedValueOnce({ ok: true, value: catalogue });
  const view = render(<Models />); expect(request).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
  await screen.findByText("account-only");
  expect(request).toHaveBeenLastCalledWith({ type: "settings_models", provider: "chatgpt", refresh: "true" });
  act(() => window.dispatchEvent(new Event("dragons:account-changed")));
  expect(screen.queryByText("account-only")).toBeNull();
  let resolve!: (value: unknown) => void;
  request.mockImplementationOnce(() => new Promise((done) => { resolve = done; }));
  fireEvent.click(screen.getByRole("button", { name: "Refresh" })); view.rerender(<Models provider="local" />);
  await act(async () => { resolve({ ok: true, value: catalogue }); });
  expect(screen.queryByText("account-only")).toBeNull();
  request.mockResolvedValueOnce({ ok: false }); fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
  await waitFor(() => expect(screen.getByRole("alert").textContent).toContain("Models unavailable"));
});
it.each([false, true])("invalidates pending model refresh across busy transitions (already idle again: %s)", async (idleAgain) => {
  let resolve!: (value: unknown) => void;
  request.mockImplementationOnce(() => new Promise((done) => { resolve = done; }));
  render(<Models />);
  fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
  act(() => {
    presentation.status({ busy: true, stopped: false });
    if (idleAgain) presentation.status({ busy: false, stopped: false });
  });
  await act(async () => { resolve({ ok: true, value: catalogue }); });
  expect(screen.queryByText("account-only")).toBeNull();
  act(() => presentation.status({ busy: false, stopped: false }));
  request.mockResolvedValueOnce({ ok: true, value: catalogue });
  fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
  await screen.findByText("account-only");
});

it("catalogue parser rejects malformed IDs, duplicates, foreign scope and oversized data; stale effort is removed", () => {
  for (const value of [{ ...catalogue, provider: "foreign" }, { ...catalogue, models: Array(513).fill(catalogue.models[0]) }, { ...catalogue, models: [catalogue.models[0], catalogue.models[0]] }, { ...catalogue, models: [{ ...catalogue.models[0], id: "bad\nmodel" }] }]) expect(() => parseAccountModels(value, "chatgpt")).toThrow();
  expect(parseAccountModels({ ...catalogue, source: "stale" }, "chatgpt").models[0]?.reasoningLevels).toEqual([]);
});
