import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { LibraryPanel } from "../../desktop/src/Library.js";
import { presentation } from "../../desktop/src/presentation.js";

const controllerListeners: (() => void)[] = [];
const renderer = readFileSync("desktop/renderer.js", "utf8");
// Execute the real controller functions with a deterministic host and lifecycle.
// No replica parser, preview validation or context insertion logic lives in this fixture.
const controllerSource = [
  renderer.slice(renderer.indexOf("async function previewFile(path)"), renderer.indexOf("$('files-refresh').onclick")),
  renderer.slice(renderer.indexOf("function insertContextReference()"), renderer.indexOf("$('context-file').onclick")),
  renderer.slice(renderer.indexOf("let attachmentSequence = 0;"), renderer.indexOf("function receive(event)")),
].join("\n");
function setupController(request = vi.fn().mockResolvedValue({ path: "notes.md", mimeType: "text/markdown", bytes: 24, preview: "# Local notes" })) {
  const fixture = document.createElement("div"); fixture.dataset.libraryTest = "true";
  for (const [tag, id] of [["pre", "file-preview"], ["img", "image-preview"], ["p", "preview-status"], ["button", "context-file"], ["textarea", "prompt"], ["div", "files-pane"], ["p", "files-status"]]) {
    const node = document.createElement(tag!); node.id = id!; fixture.append(node);
  }
  document.body.append(fixture);
  const navigate = vi.fn();
  const factory = new Function("window", "document", "request", "selectPane", "display", `
    const $ = (id) => document.getElementById(id);
    let session = { id: 'session-one' }, stopped = false, busy = false, refreshing = false;
    let runId = 'run-one', filesVersion = 0, contextPath, contextKind, filesPath = '';
    function controls() { $('context-file').disabled = stopped || busy || !contextPath; }
    function clearContextSelection() { contextPath = undefined; contextKind = undefined; controls(); }
    async function browseFiles(path) { filesVersion++; filesPath = path; $('files-status').textContent = '1 entries'; return true; }
    ${controllerSource}
    return { size: () => attachedFiles.size, attach: renderAttachment, changeSession() { filesVersion++; session = { id: 'session-two' }; }, stop() { stopped = true; filesVersion++; }, setBusy(value) { busy = value; controls(); } };
  `);
  const fixtureWindow = { dragonsPresentation: presentation, addEventListener(type: string, listener: EventListener) {
    window.addEventListener(type, listener);
    controllerListeners.push(() => window.removeEventListener(type, listener));
  } };
  const display = { preview() {}, notice(id: string, _kind: string, text: string) { document.getElementById(id)!.textContent = text; } };
  const controller = factory(fixtureWindow, document, request, (name: string, load: boolean) => { navigate(name, load); presentation.showPane(name); }, display) as { size: () => number; attach: (event: unknown) => void; changeSession: () => void; stop: () => void; setBusy: (value: boolean) => void };
  return { ...controller, request, navigate };
}
function attachment(path = "notes.md", mime = "text/markdown", bytes = 24) {
  return { type: "tool_activity", toolName: "attach_file", operation: "READ", phase: "completed", ok: true, sessionId: "session-one", runId: "run-one", output: `Local attachment: ${path} (${bytes} bytes, ${mime}).` };
}
beforeEach(() => {
  presentation.status({ busy: false, stopped: false });
  presentation.attachSession("session-one"); presentation.reset();
  Object.defineProperty(window, "dragonsPresentation", { configurable: true, value: presentation });
});
afterEach(() => {
  for (const off of controllerListeners.splice(0)) off();
  cleanup(); document.querySelectorAll("[data-library-test]").forEach((node) => node.remove());
  Reflect.deleteProperty(window, "dragonsPresentation");
});

describe("Current-session Library", () => {
  it("starts honestly empty and delegates workspace browsing without inventing records", () => {
    const navigate = vi.fn(); render(<LibraryPanel onNavigate={navigate} />);
    expect(screen.getByText("No attachments in this session yet.")).toBeTruthy();
    expect(within(screen.getByRole("radiogroup", { name: "Attachment categories" })).getByRole("radio", { name: "All 0" })).toBeTruthy();
    expect(screen.queryByRole("radio", { name: /Select notes/ })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Browse workspace files" })); expect(navigate).toHaveBeenCalledWith("files");
  });
  it("uses real controller publications for counted categories, search, sorting and list/grid views", () => {
    render(<LibraryPanel onNavigate={vi.fn()} />); const controller = setupController();
    act(() => {
      controller.attach(attachment()); controller.attach(attachment("src/app.ts", "text/plain", 1024));
      controller.attach(attachment("images/shot.png", "image/png", 2048)); controller.attach(attachment("archive.zip", "application/zip", 4096));
    });
    const categories = screen.getByRole("radiogroup", { name: "Attachment categories" });
    for (const name of ["All 4", "Images 1", "Documents 1", "Code 1", "Other 1"]) expect(within(categories).getByRole("radio", { name })).toBeTruthy();
    const items = screen.getByRole("radiogroup", { name: "Session attachments" });
    expect(within(items).getAllByRole("radio")[0]!.getAttribute("aria-label")).toBe("Select archive.zip");
    expect(within(items).getAllByRole("radio")[2]!.getAttribute("aria-label")).toBe("Select src/app.ts");
    fireEvent.change(screen.getByLabelText("Sort attachments"), { target: { value: "name" } });
    expect(within(items).getAllByRole("radio")[2]!.getAttribute("aria-label")).toBe("Select notes.md");
    fireEvent.click(within(categories).getByRole("radio", { name: "Images 1" }));
    expect(within(items).getAllByRole("radio")).toHaveLength(1);
    fireEvent.click(screen.getByRole("radio", { name: "Grid view" }));
    expect(items.className).toContain("library-items-grid");
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "missing" } });
    expect(screen.getByText("No matching attachments")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Clear filters" }));
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "SRC/" } });
    expect(within(items).getAllByRole("radio")).toHaveLength(1);
    expect(screen.getByRole("radio", { name: "Select src/app.ts" })).toBeTruthy();
    expect(controller.request).not.toHaveBeenCalled();
  });
  it("preserves session-scoped actions across hiding and switching the view", async () => {
    const navigate = vi.fn(); const view = render(<LibraryPanel onNavigate={navigate} />); const controller = setupController();
    act(() => controller.attach(attachment()));
    view.rerender(<LibraryPanel onNavigate={navigate} active={false} />);
    expect(screen.queryByRole("radio", { name: "Select notes.md" })).toBeNull();
    view.rerender(<LibraryPanel onNavigate={navigate} active />);
    fireEvent.click(screen.getByRole("radio", { name: "Grid view" }));
    fireEvent.click(screen.getByRole("radio", { name: "Select notes.md" }));
    await waitFor(() => expect(presentation.libraryPreview.get()?.text).toBe("# Local notes"));
    expect(controller.request).toHaveBeenCalledWith({ type: "workspace_preview", path: "notes.md" });
  });
  it("previews through the existing bounded reader, renders text inertly, and only prepares context", async () => {
    render(<LibraryPanel onNavigate={vi.fn()} />);
    const controller = setupController(vi.fn().mockResolvedValue({ path: "notes.md", mimeType: "text/markdown", bytes: 24, preview: "<img src=x onerror=alert(1)>" }));
    act(() => controller.attach(attachment()));
    fireEvent.click(screen.getByRole("radio", { name: "Select notes.md" }));
    const panel = screen.getByRole("complementary", { name: "Attachment preview" });
    await waitFor(() => expect(within(panel).getByText("<img src=x onerror=alert(1)>")).toBeTruthy());
    expect(panel.querySelector("img")).toBeNull(); expect(controller.request).toHaveBeenCalledWith({ type: "workspace_preview", path: "notes.md" });
    const draft = document.getElementById("prompt") as HTMLTextAreaElement; draft.value = "Keep this draft";
    fireEvent.click(screen.getByRole("button", { name: "Use as context" }));
    await waitFor(() => expect(draft.value).toBe("@file(notes.md) Keep this draft"));
    expect(screen.getByText("Context reference added to your draft. Nothing was sent.")).toBeTruthy();
    expect(controller.request.mock.calls.every(([message]) => message.type === "workspace_preview")).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Open in Files" }));
    await waitFor(() => expect(controller.navigate).toHaveBeenCalledWith("files", false));
  });
  it("rejects malformed attachments and oversized or unsafe previews at the real controller boundary", async () => {
    render(<LibraryPanel onNavigate={vi.fn()} />); const controller = setupController(vi.fn().mockResolvedValue({ path: "notes.md", mimeType: "text/markdown", bytes: 3000, preview: "x".repeat(2049) }));
    act(() => {
      controller.attach(attachment("../secret.md")); controller.attach({ ...attachment(), runId: "stale-run" });
      controller.attach({ ...attachment(), operation: "WRITE" }); controller.attach({ ...attachment(), ok: false }); controller.attach(attachment());
    });
    expect(presentation.attachments.get()).toHaveLength(1);
    fireEvent.click(screen.getByRole("radio", { name: "Select notes.md" }));
    await waitFor(() => expect(presentation.libraryPreview.get()?.status).toBe("unavailable"));
    expect((screen.getByRole("button", { name: "Use as context" }) as HTMLButtonElement).disabled).toBe(true);
    act(() => presentation.attachmentPreview("attachment-1", { status: "ready", image: "https://example.invalid/tracker.png" }));
    expect(presentation.libraryPreview.get()?.status).toBe("unavailable");
  });
  it("clears data and ignores a pending preview after the session changes or disconnects", async () => {
    render(<LibraryPanel onNavigate={vi.fn()} />);
    let resolve!: (value: unknown) => void; const pending = new Promise((done) => { resolve = done; });
    const controller = setupController(vi.fn().mockReturnValue(pending));
    act(() => controller.attach(attachment())); fireEvent.click(screen.getByRole("radio", { name: "Select notes.md" }));
    act(() => { controller.changeSession(); presentation.attachSession("session-two"); });
    await act(async () => { resolve({ path: "notes.md", mimeType: "text/markdown", bytes: 4, preview: "old" }); await pending; });
    expect(presentation.attachments.get()).toHaveLength(0); expect(presentation.libraryPreview.get()).toBeNull();
    expect(screen.getByText("No attachments in this session yet.")).toBeTruthy();
    act(() => { controller.attach(attachment("new.md")); presentation.status({ busy: false, stopped: true }); controller.stop(); });
    expect(presentation.attachments.get()).toHaveLength(0);
    expect((screen.getByRole("button", { name: "Browse workspace files" }) as HTMLButtonElement).disabled).toBe(true);
  });
  it("does not let a late preview replace the newer selection", async () => {
    render(<LibraryPanel onNavigate={vi.fn()} />);
    let resolve!: (value: unknown) => void; const pending = new Promise((done) => { resolve = done; });
    const request = vi.fn().mockReturnValueOnce(pending).mockResolvedValue({ path: "new.md", mimeType: "text/markdown", bytes: 8, preview: "New view" });
    const controller = setupController(request);
    act(() => { controller.attach(attachment()); controller.attach(attachment("new.md")); });
    fireEvent.click(screen.getByRole("radio", { name: "Select notes.md" }));
    fireEvent.click(screen.getByRole("radio", { name: "Select new.md" }));
    await waitFor(() => expect(presentation.libraryPreview.get()?.text).toBe("New view"));
    await act(async () => { resolve({ path: "notes.md", mimeType: "text/markdown", bytes: 4, preview: "Old view" }); await pending; });
    expect(presentation.libraryPreview.get()?.text).toBe("New view");
    expect(screen.queryByText("Old view")).toBeNull();
  });
  it("renders only validated local image data and preserves slash/busy context guards", async () => {
    render(<LibraryPanel onNavigate={vi.fn()} />);
    const controller = setupController(vi.fn().mockResolvedValue({ path: "shot.png", mimeType: "image/png", bytes: 4, imageBase64: "AAAAAA==" }));
    act(() => controller.attach(attachment("shot.png", "image/png", 4)));
    fireEvent.click(screen.getByRole("radio", { name: "Select shot.png" }));
    const image = await screen.findByRole("img", { name: "Preview of shot.png" });
    expect(image.getAttribute("src")).toBe("data:image/png;base64,AAAAAA==");
    const draft = document.getElementById("prompt") as HTMLTextAreaElement; draft.value = "/help";
    fireEvent.click(screen.getByRole("button", { name: "Use as context" }));
    await waitFor(() => expect(presentation.libraryPreview.get()?.status).toBe("ready"));
    expect(draft.value).toBe("/help");
    act(() => { presentation.status({ busy: true, stopped: false }); controller.setBusy(true); });
    expect((screen.getByRole("button", { name: "Use as context" }) as HTMLButtonElement).disabled).toBe(true);
    const callCount = controller.request.mock.calls.length;
    window.dispatchEvent(new CustomEvent("dragons:attachment-action", { detail: { id: "attachment-1", action: "context" } }));
    expect(controller.request.mock.calls.length).toBe(callCount);
  });
  it("does not restore an evicted selection or detached card's authority", async () => {
    render(<LibraryPanel onNavigate={vi.fn()} />); const controller = setupController();
    act(() => controller.attach(attachment()));
    const previousId = presentation.attachments.get()[0]!.id;
    fireEvent.click(screen.getByRole("radio", { name: "Select notes.md" }));
    await waitFor(() => expect(presentation.libraryPreview.get()?.status).toBe("ready"));
    act(() => { for (let index = 0; index < 20; index++) controller.attach(attachment(`next-${index}.md`)); });
    expect(screen.getByText("Select an attachment")).toBeTruthy(); expect(presentation.libraryPreview.get()).toBeNull();
    const callCount = controller.request.mock.calls.length; window.dispatchEvent(new CustomEvent("dragons:attachment-action", { detail: { id: previousId, action: "preview" } }));
    expect(controller.request.mock.calls.length).toBe(callCount);
  });
  it("caps both the controller island and Library at the last 20 attachments", () => {
    render(<LibraryPanel onNavigate={vi.fn()} />); const controller = setupController();
    act(() => { for (let index = 0; index < 23; index++) controller.attach(attachment(`note-${index}.md`)); });
    expect(presentation.attachments.get()).toHaveLength(20); expect(controller.size()).toBe(20);
    expect(screen.queryByRole("radio", { name: "Select note-0.md" })).toBeNull(); expect(screen.getByRole("radio", { name: "Select note-22.md" })).toBeTruthy();
    act(() => presentation.reset()); expect(presentation.attachments.get()).toHaveLength(0);
  });
});
