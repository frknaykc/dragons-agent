import { workspaceView, workspaceRows } from "../../desktop/src/workspace-view.js";
import { Tabs } from "../../desktop/src/components/ui/tabs.js";
import React from "react";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { DiffPreview, FilesInspector, ReviewInspector, SafeFilePreview } from "../../desktop/src/InspectorPanels.js";
import { WorkspaceIdentity } from "../../desktop/src/RightSidebar.js";
import { presentation } from "../../desktop/src/presentation.js";

beforeEach(() => { workspaceView.preview(); workspaceView.diff(); workspaceView.rows("files-list"); presentation.reset(); presentation.status({ busy: false, stopped: false }); });
afterEach(cleanup);
function open(id: string) { document.getElementById(id)!.hidden = false; }
function addFile(name: string, kind: "file" | "directory" = "file", activate = vi.fn()) {
  act(() => workspaceView.rows("files-list", [...(workspaceRows.get()["files-list"] ?? []), { key: name, title: name, text: name, fileKind: kind, activate }]));
  return screen.getByRole("button", { name });
}

it("filters only the bounded controller listing without issuing or replacing actions", async () => {
  render(<Tabs value="files"><FilesInspector /></Tabs>); open("files-pane");
  const click = vi.fn();
  const code = addFile("main.ts"), doc = addFile("README.md", "file", click), directory = addFile("docs", "directory");
  await waitFor(() => expect(screen.getByRole("radio", { name: "All 3" })).toBeTruthy());
  fireEvent.click(screen.getByRole("radio", { name: "Docs 1" }));
  expect(code.isConnected).toBe(false); expect(directory.isConnected).toBe(false); expect(doc.isConnected).toBe(true);
  fireEvent.click(doc); expect(click).toHaveBeenCalledOnce();
  fireEvent.change(screen.getByRole("searchbox", { name: "Search files" }), { target: { value: "missing" } });
  expect(doc.isConnected).toBe(false); expect(screen.getByText("No matching files in this directory.")).toBeTruthy();
  fireEvent.change(screen.getByRole("searchbox"), { target: { value: "readme" } });
  expect(screen.getByRole("button", { name: "README.md" })).toBeTruthy(); expect(click).toHaveBeenCalledOnce();
});

it("retains controller-owned preview/action nodes across modes and clears replaced listings", async () => {
  render(<Tabs value="files"><FilesInspector /></Tabs>); open("files-pane");
  const raw = document.getElementById("file-preview")!;
  const context = document.getElementById("context-file") as HTMLButtonElement;
  const action = vi.fn(); context.onclick = action; context.disabled = false;
  act(() => { workspaceView.preview({ path: "notes.md", text: "# Local notes\n<img src=x onerror=alert(1)>" }); });
  await waitFor(() => expect(document.querySelector(".inspector-text-preview")?.textContent).toContain("<img"));
  expect(document.querySelector(".inspector-text-preview img")).toBeNull();
  fireEvent.click(screen.getByRole("radio", { name: "Raw" }));
  expect(raw.parentElement!.hidden).toBe(false);
  fireEvent.click(screen.getByRole("radio", { name: "Info" }));
  expect(raw.parentElement!.hidden).toBe(true);
  expect(context.disabled).toBe(false); fireEvent.click(context); expect(action).toHaveBeenCalledOnce();
  expect(document.getElementById("file-preview")).toBe(raw);
  addFile("notes.md"); await waitFor(() => expect(screen.getByRole("radio", { name: "All 1" })).toBeTruthy());
  act(() => workspaceView.rows("files-list"));
  await waitFor(() => expect(screen.getByRole("radio", { name: "All 0" })).toBeTruthy());
  expect(context).toBe(document.getElementById("context-file"));
});

it("shows the controller's validated selected path for picker and list previews, and no empty hint over images", async () => {
  render(<Tabs value="files"><FilesInspector /></Tabs>); open("files-pane");
  act(() => {
    workspaceView.preview({ path: "docs/selected.md", image: "data:image/png;base64,AAAA" });
  });
  await waitFor(() => expect(screen.getByText("selected.md")).toBeTruthy());
  expect(screen.queryByText("Select a supported file to preview its content.")).toBeNull();
  act(() => workspaceView.preview());
  await waitFor(() => expect(screen.queryByText("selected.md")).toBeNull());
});

it("hides derived content and disables local filters on disconnect", async () => {
  render(<Tabs value="files"><FilesInspector /></Tabs>); open("files-pane");
  const row = addFile("main.ts");
  await waitFor(() => expect(screen.getByRole("radio", { name: "All 1" })).toBeTruthy());
  act(() => presentation.status({ busy: false, stopped: true }));
  expect(row.isConnected).toBe(false);
  expect((screen.getByRole("searchbox") as HTMLInputElement).disabled).toBe(true);
  expect((screen.getByRole("radio", { name: "Code 0" }) as HTMLButtonElement).disabled).toBe(true);
  expect(document.querySelector<HTMLElement>(".inspector-preview-body")!.hidden).toBe(true);
});

it("renders escaped diff lines with per-hunk old/new numbers, not executable markup", () => {
  const { container } = render(<DiffPreview text={'--- a/file\n+++ b/file\n@@ -12,2 +19,2 @@\n-old\n+<img src=x>\n same\n\\ No newline at end of file\n@@ -30 +40 @@\n-last\n+next'} />);
  expect(container.querySelectorAll(".diff-added")).toHaveLength(2);
  expect(container.querySelectorAll(".diff-removed")).toHaveLength(2);
  expect(container.querySelector("img")).toBeNull();
  const lines = container.querySelectorAll(".inspector-diff-line");
  expect(lines[3]!.children[0]!.textContent).toBe("12");
  expect(lines[4]!.children[1]!.textContent).toBe("19");
  expect(lines[5]!.children[0]!.textContent).toBe("13");
  expect(lines[5]!.children[1]!.textContent).toBe("20");
  expect(lines[8]!.children[0]!.textContent).toBe("30");
  expect(lines[9]!.children[1]!.textContent).toBe("40");
});

it("keeps Git mutations unavailable and shows counts for displayed diff only", async () => {
  render(<Tabs value="git"><ReviewInspector /></Tabs>); open("git-pane");
  const raw = document.getElementById("git-diff")!;
  act(() => { workspaceView.diff("--- a/file\n+++ b/file\n@@ -1 +1 @@\n-old\n+new"); });
  await waitFor(() => expect(screen.getByText("+1")).toBeTruthy());
  expect(screen.getByText("−1")).toBeTruthy();
  expect(screen.getByText("Workspace changes")).toBeTruthy();
  for (const name of ["Discard", "Commit changes"]) expect((screen.getByRole("button", { name }) as HTMLButtonElement).disabled).toBe(true);
  expect((screen.getByRole("textbox", { name: "Commit message" }) as HTMLTextAreaElement).disabled).toBe(true);
  fireEvent.click(screen.getByRole("radio", { name: "Raw" }));
  expect(raw.parentElement!.hidden).toBe(false); expect(document.getElementById("git-diff")).toBe(raw);
  act(() => { workspaceView.diff(); });
  await waitFor(() => expect(screen.queryByText("+1")).toBeNull());
});

it("does not invent a remote host or online state without an attached session", () => {
  render(<WorkspaceIdentity />);
  expect(screen.getByText("No session")).toBeTruthy();
  act(() => presentation.currentSession.set("local-session"));
  expect(screen.getByText("Session attached")).toBeTruthy();
  act(() => presentation.status({ busy: false, stopped: true }));
  expect(screen.getByText("Disconnected")).toBeTruthy();
});

it("does not interpret Markdown links, HTML or image embeds", () => {
  const { container } = render(<SafeFilePreview text={'# Local\n<script>bad()</script>\n![remote](https://example.invalid/image)\n[open](javascript:alert(1))'} />);
  expect(container.querySelector("script, img, a")).toBeNull();
  expect(container.textContent).toContain("<script>bad()</script>");
});
