import { mkdtemp, readFile, readdir, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { SnapshotFork } from "../../desktop/src/SnapshotFork.js";
import { presentation } from "../../desktop/src/presentation.js";
import { DesktopBridge } from "../../dist/desktop/bridge.js";
import { createDesktopSnapshotHost } from "../../dist/desktop/session-snapshot.js";
import { createDragonsRuntime } from "../../dist/runtime.js";
import { createProviderRegistry } from "../../dist/provider/registry.js";
import { createSessionStore } from "../../dist/session-store.js";

it("real component → bridge → snapshot service publishes a fresh target without touching locked source, attachment or model", async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), "snapshot-frontend-bridge-")));
  const respond = vi.fn(async () => ({ responseId: "unused", text: "not called", toolCalls: [] }));
  const registry = createProviderRegistry([{ id: "fixture", label: "Fixture", defaultModel: "current", credentialRequirement: "none",
    capabilities: { streaming: false, toolCalls: true, toolResultContinuation: true, usageMetadata: false }, createModel: () => ({ respond }) }]);
  const store = createSessionStore(join(root, "sessions"), { providerIds: registry.ids() });
  const runtime = await createDragonsRuntime({ workingDirectory: root, providerRegistry: registry, sessionStore: store, tools: [] });
  const source = await store.create({ workingDirectory: root, provider: "fixture", model: "old-source-model" });
  source.messages = [{ role: "user", content: "inert @file(example) history", createdAt: source.createdAt }];
  await store.save(source);
  const release = await store.acquireExecution!(source.id);
  const sourceFile = join(root, "sessions", `${source.id}.json`);
  const before = await readFile(sourceFile);
  const lockNames = (await readdir(join(root, "sessions"))).filter(name => name.includes("lock"));
  const locks = await Promise.all(lockNames.map(name => readFile(join(root, "sessions", name))));
  const host = createDesktopSnapshotHost({ store, workspace: root, profileDirectory: root,
    readPolicy: async () => ({ defaults: { provider: "fixture", model: "current" }, allowed: [{ provider: "fixture", model: "current" }] }) });
  const bridge = new DesktopBridge(runtime, () => {}, { sessionSnapshots: host, sessions: async () => "", auth: async () => "", login: async () => "", logout: async () => "",
    profiles: async () => "", createProfile: async () => "", selectProfile: async () => {}, close: async () => host.close() });
  try {
    const attached = await bridge.request({ type: "create", provider: "fixture", model: "current" });
    expect(attached.ok).toBe(true); if (!attached.ok) throw new Error("Fixture attachment failed.");
    const id = (attached.value as { id: string }).id;
    presentation.status({ busy: false, stopped: false }); presentation.reset(); presentation.attachSession(id);
    presentation.profiles.set({ current: "fixture", names: ["fixture"] });
    presentation.sessionList([{ id: source.id, provider: "fixture", updatedAt: source.updatedAt, title: "Locked source" }]);
    const request = vi.fn((message: unknown) => bridge.request(message));
    Object.defineProperty(window, "dragons", { configurable: true, value: { request } });
    render(<SnapshotFork routeKey="real-bridge" visible />);
    act(() => window.dispatchEvent(new Event("dragons:snapshot-import")));
    fireEvent.change(screen.getByLabelText("Snapshot source"), { target: { value: source.id } });
    fireEvent.click(screen.getByRole("button", { name: "Preview snapshot" }));
    await screen.findByText("fixture / current");
    expect(request).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("checkbox")); fireEvent.click(screen.getByRole("button", { name: "Create snapshot session" }));
    await screen.findByText(/Snapshot session created/);
    const targetId = document.querySelector('.snapshot-dialog code')!.textContent!;
    const target = await store.load(targetId);
    expect(target?.snapshotHistory?.sourceId).toBe(source.id); expect(target?.messages).toEqual([]);
    expect(target?.model).toBe("current"); expect(targetId).not.toBe(source.id);
    const status = await bridge.request({ type: "status" });
    expect(status.ok && (status.value as { session: { id: string } }).session.id).toBe(id);
    expect(await readFile(sourceFile)).toEqual(before);
    expect(await Promise.all(lockNames.map(name => readFile(join(root, "sessions", name))))).toEqual(locks);
    expect(respond).not.toHaveBeenCalled(); expect(request).toHaveBeenCalledTimes(2);
  } finally { cleanup(); await bridge.close(); await release(); await rm(root, { recursive: true, force: true }); }
});
