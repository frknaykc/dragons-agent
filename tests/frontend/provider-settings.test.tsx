import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ProviderSettings } from "../../desktop/src/ProviderSettings.js";
import { ProviderConnectionEffects, connectionSnapshot, connectionStatus, invalidateConnections, loadConnections, parseConnections, type ProviderConnections } from "../../desktop/src/provider-connections.js";
import { presentation } from "../../desktop/src/presentation.js";

const request = vi.fn();
const snapshot: ProviderConnections = { revision: "a".repeat(64), localEndpoint: "", providers: [
  { id: "chatgpt", label: "ChatGPT Subscription", kind: "account", connected: false },
  { id: "openai-api", label: "OpenAI API", kind: "api-key", connected: false },
  { id: "local", label: "Local", kind: "local", connected: false },
] };
beforeEach(() => {
  presentation.status({ busy: false, stopped: false });
  invalidateConnections(); connectionSnapshot.set(structuredClone(snapshot)); connectionStatus.set("ready"); request.mockReset();
  request.mockResolvedValue({ ok: true, value: snapshot });
  Object.defineProperty(window, "dragons", { configurable: true, value: { request } });
});
afterEach(() => { cleanup(); invalidateConnections(); vi.restoreAllMocks(); vi.useRealTimers(); });
it("keeps the ChatGPT account discoverable when connection metadata is unavailable without assuming authority", () => {
  connectionSnapshot.set(null); connectionStatus.set("unavailable");
  render(<ProviderSettings page="accounts" />);
  expect(screen.getByRole("heading", { name: "ChatGPT Subscription" })).toBeTruthy();
  expect((screen.getByRole("button", { name: "Connect ChatGPT Subscription" }) as HTMLButtonElement).disabled).toBe(true);
  expect(screen.queryByText("Connected", { exact: true })).toBeNull();
  expect(request).not.toHaveBeenCalled();
});
it("presents the device verification code only in the login modal and clears it after confirmed completion", async () => {
  const pending = { ...snapshot, providers: [{ ...snapshot.providers[0], loginPending: true }] };
  request.mockImplementation(async (input) => input.type === "slash"
    ? { ok: true, value: { text: "Open https://auth.openai.com/codex/device and enter code TEST-ONLY. Run /auth chatgpt to check completion, or /logout chatgpt to cancel." } }
    : { ok: true, value: pending });
  render(<ProviderSettings page="accounts" />);
  fireEvent.click(screen.getByRole("button", { name: "Connect ChatGPT Subscription" }));
  const dialog = await screen.findByRole("dialog");
  expect((await within(dialog).findByLabelText("Verification code")).textContent).toBe("TEST-ONLY");
  expect(screen.getAllByText("TEST-ONLY")).toHaveLength(1);
  act(() => {
    connectionSnapshot.set({ ...snapshot, providers: [{ ...snapshot.providers[0]!, connected: true, loginPending: false }] });
    connectionStatus.set("ready");
  });
  expect(within(dialog).queryByLabelText("Verification code")).toBeNull();
  expect(within(dialog).getByText("Connected. Account model lists will refresh automatically.")).toBeTruthy();
  fireEvent.click(within(dialog).getByRole("button", { name: "Done" }));
  expect(screen.queryByText(/TEST-ONLY/)).toBeNull();
  expect(screen.getByRole("heading", { name: /ChatGPT Subscription.*Connected/ })).toBeTruthy();
});
it("global pending-login polling yields to busy and recovers after a transient metadata failure", async () => {
  vi.useFakeTimers();
  const pending = { ...snapshot, providers: [{ ...snapshot.providers[0], loginPending: true }] };
  request.mockResolvedValue({ ok: true, value: pending });
  render(<ProviderConnectionEffects />);
  await act(async () => {});
  expect(request).toHaveBeenCalledTimes(1);
  act(() => presentation.status({ busy: true, stopped: false }));
  await act(async () => { await vi.advanceTimersByTimeAsync(5000); });
  expect(request).toHaveBeenCalledTimes(1);
  act(() => presentation.status({ busy: false, stopped: false }));
  request.mockResolvedValueOnce({ ok: false });
  await act(async () => { await vi.advanceTimersByTimeAsync(2500); });
  expect(connectionStatus.get()).toBe("unavailable");
  request.mockResolvedValue({ ok: true, value: { ...pending, providers: [{ ...pending.providers[0], connected: true, loginPending: false }] } });
  await act(async () => { await vi.advanceTimersByTimeAsync(2500); });
  expect(connectionSnapshot.get()?.providers[0]?.connected).toBe(true);
  const calls = request.mock.calls.length;
  await act(async () => { await vi.advanceTimersByTimeAsync(10000); });
  expect(request).toHaveBeenCalledTimes(calls);
});
it.each(["success", "error", "rejection"])("defers an in-flight login metadata %s while busy and reloads after admission is released", async (outcome) => {
  vi.useFakeTimers();
  const pending = { ...snapshot, providers: [{ ...snapshot.providers[0], loginPending: true }] };
  const completed = { ...pending, providers: [{ ...pending.providers[0], connected: true, loginPending: false }] };
  request.mockResolvedValue({ ok: true, value: pending });
  render(<ProviderConnectionEffects />);
  await act(async () => {});
  let resolve!: (value: unknown) => void;
  let reject!: (reason: Error) => void;
  request.mockImplementationOnce(() => new Promise((done, fail) => { resolve = done; reject = fail; }));
  await act(async () => { await vi.advanceTimersByTimeAsync(2500); });
  act(() => presentation.status({ busy: true, stopped: false }));
  await act(async () => {
    if (outcome === "rejection") reject(new Error("Unavailable"));
    else resolve(outcome === "success" ? { ok: true, value: completed } : { ok: false });
  });
  expect(connectionStatus.get()).toBe("idle");
  expect(connectionSnapshot.get()?.providers[0]).toMatchObject({ connected: false, loginPending: true });
  request.mockResolvedValue({ ok: true, value: completed });
  await act(async () => { presentation.status({ busy: false, stopped: false }); });
  expect(request).toHaveBeenCalledTimes(3);
  expect(connectionSnapshot.get()?.providers[0]).toMatchObject({ connected: true, loginPending: false });
});
it.each(["disconnect", "unmount"])("global pending-login polling revokes late replies and stops on %s", async (ending) => {
  vi.useFakeTimers();
  request.mockResolvedValue({ ok: true, value: { ...snapshot, providers: [{ ...snapshot.providers[0], loginPending: true }] } });
  const effects = render(<ProviderConnectionEffects />);
  await act(async () => {});
  let resolve!: (value: unknown) => void;
  request.mockImplementationOnce(() => new Promise((done) => { resolve = done; }));
  await act(async () => { await vi.advanceTimersByTimeAsync(2500); });
  await act(async () => { await vi.advanceTimersByTimeAsync(5000); });
  expect(request).toHaveBeenCalledTimes(2);
  act(() => { if (ending === "disconnect") presentation.status({ busy: false, stopped: true }); else effects.unmount(); });
  await act(async () => { resolve({ ok: true, value: snapshot }); await vi.advanceTimersByTimeAsync(10000); });
  expect(connectionSnapshot.get()).toBeNull();
  expect(request).toHaveBeenCalledTimes(2);
});
it("API Keys uses a fixed native-secret command and refreshes verified metadata, never a renderer secret input", async () => {
  render(<ProviderSettings page="api-keys" />);
  expect(screen.queryByRole("textbox")).toBeNull();
  request.mockImplementation(async (command) => command.type === "slash" ? { ok: true, value: { text: "Credential operation completed." } } : { ok: true, value: { ...snapshot, providers: snapshot.providers.map((p) => ({ ...p, connected: p.id === "openai-api" })) } });
  fireEvent.click(screen.getByRole("button", { name: "Connect OpenAI API" }));
  await waitFor(() => expect(connectionSnapshot.get()?.providers.find((p) => p.id === "openai-api")?.connected).toBe(true));
  expect(request.mock.calls.some(([command]) => command.type === "slash" && command.content === "/login openai-api")).toBe(true);
  expect(screen.getByRole("button", { name: "Disconnect OpenAI API" })).toBeTruthy();
});
it("Accounts opens a real sign-in dialog and never assumes a successful connection from text", async () => {
  request.mockImplementation(async (command) => command.type === "slash" ? { ok: true, value: { text: "Complete verification using the trusted host instructions." } } : { ok: true, value: snapshot });
  render(<ProviderSettings page="accounts" />);
  fireEvent.click(screen.getByRole("button", { name: "Connect ChatGPT Subscription" }));
  const dialog = await screen.findByRole("dialog", { name: "Sign in to ChatGPT Subscription" });
  expect(await within(dialog).findByText(/Complete verification/)).toBeTruthy();
  expect(connectionSnapshot.get()?.providers[0]?.connected).toBe(false);
  fireEvent.click(within(dialog).getByRole("button", { name: "Cancel sign-in" }));
  await waitFor(() => expect(request.mock.calls.some(([command]) => command.content === "/logout chatgpt")).toBe(true));
});
it.each(["Close sign-in", "Cancel sign-in", "Escape"])("cancels a pending reconnect with existing credentials through %s", async (close) => {
  const stored = { ...snapshot, providers: snapshot.providers.map((p) => ({ ...p, connected: p.id === "chatgpt", loginPending: p.id === "chatgpt" })) };
  connectionSnapshot.set(stored);
  request.mockImplementation(async (command) => command.type === "slash" ? { ok: true, value: { text: "Complete verification." } } : { ok: true, value: stored });
  render(<ProviderSettings page="accounts" />);
  fireEvent.click(screen.getByRole("button", { name: "Reconnect ChatGPT Subscription" }));
  const dialog = await screen.findByRole("dialog");
  await within(dialog).findByText("Complete verification.");
  expect(within(dialog).queryByRole("button", { name: "Done" })).toBeNull();
  if (close === "Escape") fireEvent.keyDown(dialog, { key: "Escape" });
  else fireEvent.click(within(dialog).getByRole("button", { name: close }));
  await waitFor(() => expect(request).toHaveBeenCalledWith({ type: "slash", content: "/logout chatgpt" }));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
});
it("Done preserves credentials only after the host reports that the login attempt has settled", async () => {
  const stored = { ...snapshot, providers: snapshot.providers.map((p) => ({ ...p, connected: p.id === "chatgpt", loginPending: false })) };
  connectionSnapshot.set(stored);
  request.mockImplementation(async (command) => command.type === "slash" ? { ok: true, value: { text: "Signed in." } } : { ok: true, value: stored });
  render(<ProviderSettings page="accounts" />);
  fireEvent.click(screen.getByRole("button", { name: "Reconnect ChatGPT Subscription" }));
  const done = await screen.findByRole("button", { name: "Done" });
  fireEvent.click(done);
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(request.mock.calls.some(([command]) => command.content === "/logout chatgpt")).toBe(false);
});
it("Local validates loopback and commits the endpoint with the inspected revision", async () => {
  render(<ProviderSettings page="local" />);
  const endpoint = screen.getByRole("textbox", { name: "Endpoint URL" });
  fireEvent.change(endpoint, { target: { value: "http://remote.example/v1" } });
  fireEvent.click(screen.getByRole("button", { name: "Connect endpoint" }));
  expect(request).not.toHaveBeenCalled();
  expect(screen.getByRole("alert").textContent).toContain("loopback");
  fireEvent.change(endpoint, { target: { value: "http://127.0.0.1:11434/v1" } });
  fireEvent.click(screen.getByRole("button", { name: "Connect endpoint" }));
  await waitFor(() => expect(request).toHaveBeenCalledWith({ type: "provider_endpoint_save", revision: snapshot.revision, endpoint: "http://127.0.0.1:11434/v1" }));
});
it("Custom Endpoint disallows authenticated URLs and HTTP; host failure preserves the draft", async () => {
  render(<ProviderSettings page="custom" />);
  const endpoint = screen.getByRole("textbox", { name: "Endpoint URL" });
  for (const value of ["http://example.test/v1", "https://user:pass@example.test/v1", "https://example.test/v1?key=example"]) {
    fireEvent.change(endpoint, { target: { value } }); fireEvent.click(screen.getByRole("button", { name: "Connect endpoint" }));
    expect(request).not.toHaveBeenCalled();
  }
  request.mockResolvedValue({ ok: false });
  fireEvent.change(endpoint, { target: { value: "https://models.example.test/v1" } });
  fireEvent.click(screen.getByRole("button", { name: "Connect endpoint" }));
  await screen.findByText(/Endpoint was not saved/);
  expect((endpoint as HTMLInputElement).value).toBe("https://models.example.test/v1");
});
it("connection parsing rejects duplicate or malformed metadata and drops unknown fields", () => {
  expect(() => parseConnections({ ...snapshot, providers: [snapshot.providers[0], snapshot.providers[0]] })).toThrow();
  expect(() => parseConnections({ ...snapshot, providers: [{ ...snapshot.providers[0], connected: "yes" }] })).toThrow();
  expect(() => parseConnections({ ...snapshot, providers: [{ ...snapshot.providers[0], loginPending: "false" }] })).toThrow();
  expect(parseConnections({ ...snapshot, privateField: "not projected" })).toEqual(snapshot);
});
it("late metadata is discarded after disconnect and failure never restores old connection claims", async () => {
  let resolve!: (value: unknown) => void;
  request.mockImplementationOnce(() => new Promise((done) => { resolve = done; }));
  const loading = loadConnections();
  invalidateConnections();
  await act(async () => { resolve({ ok: true, value: snapshot }); await loading; });
  expect(connectionSnapshot.get()).toBeNull();
  request.mockResolvedValueOnce({ ok: false }); await loadConnections();
  expect(connectionStatus.get()).toBe("unavailable"); expect(connectionSnapshot.get()).toBeNull();
});
it.each([{ busy: true, stopped: false }, { busy: false, stopped: true }])("blocks credential actions when unavailable: %j", (state) => {
  presentation.status(state); render(<ProviderSettings page="api-keys" />);
  const button = screen.queryByRole("button", { name: "Connect OpenAI API" });
  if (button) { expect((button as HTMLButtonElement).disabled).toBe(true); fireEvent.click(button); }
  expect(request).not.toHaveBeenCalled();
});

it("retries a transient startup BUSY reply but does not retry other failures", async () => {
  request.mockResolvedValueOnce({ ok: false, error: { code: "BUSY" } });
  await loadConnections();
  expect(request).toHaveBeenCalledTimes(2);
  expect(connectionStatus.get()).toBe("ready");
  expect(connectionSnapshot.get()).toEqual(snapshot);
});

it("yields a BUSY retry to a run without leaving connection status stuck loading", async () => {
  request.mockResolvedValueOnce({ ok: false, error: { code: "BUSY" } });
  const pending = loadConnections(); await Promise.resolve();
  presentation.status({ busy: true, stopped: false });
  await pending;
  expect(connectionStatus.get()).toBe("idle"); expect(request).toHaveBeenCalledTimes(1);
});
