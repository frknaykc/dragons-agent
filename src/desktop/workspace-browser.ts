import { constants } from "node:fs";
import { lstat, open, opendir, realpath } from "node:fs/promises";
import { isAbsolute, join, relative, resolve, sep } from "node:path";
import { createAttachmentTool } from "../artifacts.js";
import { sensitiveContext } from "../checkpoint.js";
import { extractPdfTextPreview } from "../document-extraction.js";

export type WorkspaceEntry = { name: string; path: string; kind: "file" | "directory" };
export type WorkspaceListing = { path: string; entries: WorkspaceEntry[]; truncated: boolean };
export type WorkspacePreview = { path: string; mimeType: string; bytes: number; preview?: string; imageBase64?: string };

const MAX_IMAGE_PREVIEW_BYTES = 256 * 1024;
const PNG_HEADER = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
const PNG_END = Buffer.from([0, 0, 0, 0, 73, 69, 78, 68, 174, 66, 96, 130]);

function parts(path: string): string[] {
  if (typeof path !== "string" || path.length > 512 || isAbsolute(path) || path.includes("\\")
    || path.includes(":") || /[\p{C}]/u.test(path)) throw new Error("Invalid workspace path.");
  if (!path) return [];
  const segments = path.split("/");
  if (segments.some((part) => !part || part.startsWith(".")) || sensitiveContext(path, null)) {
    throw new Error("Invalid workspace path.");
  }
  return segments;
}

/** UI-only READ controls. Paths and preview data never reach model context or an OS opener. */
export function createDesktopWorkspaceBrowser(workspace: string) {
  const attachment = createAttachmentTool(workspace);
  async function locate(path: string): Promise<string> {
    const segments = parts(path);
    const root = await realpath(workspace);
    let current = root;
    for (const part of segments) {
      current = join(current, part);
      const info = await lstat(current);
      if (info.isSymbolicLink() || (!info.isDirectory() && !info.isFile()) || (info.isFile() && info.nlink !== 1)) {
        throw new Error("Workspace entry unavailable.");
      }
    }
    if (await realpath(current) !== resolve(root, ...segments)) {
      throw new Error("Workspace entry unavailable.");
    }
    return current;
  }
  async function readBounded(path: string, bytes: number): Promise<Buffer> {
    if (bytes > MAX_IMAGE_PREVIEW_BYTES) throw new Error("Workspace preview unavailable.");
    const file = await locate(path);
    const before = await lstat(file);
    const handle = await open(file, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
    try {
      const stat = await handle.stat();
      if (!stat.isFile() || stat.nlink !== 1 || stat.size !== bytes
        || stat.dev !== before.dev || stat.ino !== before.ino) throw new Error("Workspace preview unavailable.");
      const data = Buffer.alloc(stat.size);
      let offset = 0;
      while (offset < data.length) {
        const { bytesRead } = await handle.read(data, offset, data.length - offset, offset);
        if (bytesRead === 0) throw new Error("Workspace preview unavailable.");
        offset += bytesRead;
      }
      const after = await lstat(file);
      if (await realpath(file) !== file || after.dev !== stat.dev || after.ino !== stat.ino
        || after.nlink !== 1 || after.size !== stat.size) throw new Error("Workspace preview unavailable.");
      return data;
    } finally { await handle.close(); }
  }
  return {
    /** A native picker may return any absolute path; accept only a fresh workspace preview. */
    async pick(selected: string): Promise<WorkspacePreview> {
      if (typeof selected !== "string" || !isAbsolute(selected)) throw new Error("Workspace file unavailable.");
      const path = relative(resolve(workspace), selected).split(sep).join("/");
      if (!parts(path).length) throw new Error("Workspace file unavailable.");
      return this.preview(path);
    },
    async list(path: string): Promise<WorkspaceListing> {
      const directory = await locate(path);
      if (!(await lstat(directory)).isDirectory()) throw new Error("Workspace directory unavailable.");
      const entries: WorkspaceEntry[] = [];
      let truncated = false;
      let scanned = 0;
      for await (const entry of await opendir(directory)) {
        if (++scanned > 1_024) { truncated = true; break; }
        const name = entry.name;
        const child = path ? `${path}/${name}` : name;
        if (name.startsWith(".") || name.length > 256 || child.length > 512 || /[\p{C}]/u.test(name) || sensitiveContext(child, null)) continue;
        const info = await lstat(join(directory, name)).catch(() => undefined);
        if (!info || info.isSymbolicLink() || (!info.isDirectory() && (!info.isFile() || info.nlink !== 1))) continue;
        if (entries.length === 100) { truncated = true; break; }
        entries.push({ name, path: child, kind: info.isDirectory() ? "directory" : "file" });
      }
      await locate(path);
      entries.sort((a, b) => a.name.localeCompare(b.name));
      return { path, entries, truncated };
    },
    async preview(path: string): Promise<WorkspacePreview> {
      if (!parts(path).length) throw new Error("Workspace file unavailable.");
      await locate(path);
      const result = await attachment.execute({ path });
      if (!result.ok || !result.artifact) throw new Error("Workspace file unavailable.");
      const { mimeType, bytes, preview } = result.artifact;
      if ((mimeType.startsWith("text/") || mimeType === "application/json") && preview === undefined) {
        throw new Error("Workspace file unavailable.");
      }
      if (mimeType === "application/pdf") {
        const text = await extractPdfTextPreview(await readBounded(path, bytes));
        if (text.length > 2_048 || /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(text)
          || sensitiveContext(path, Buffer.from(text))) throw new Error("Workspace PDF preview unavailable.");
        return { path, mimeType, bytes, preview: text };
      }
      if (mimeType === "image/png" || mimeType === "image/jpeg") {
        const data = await readBounded(path, bytes);
        const valid = mimeType === "image/png"
          ? data.length >= 32 && data.subarray(0, 8).equals(PNG_HEADER) && data.subarray(-12).equals(PNG_END)
          : data.length >= 4 && data[0] === 0xff && data[1] === 0xd8 && data.at(-2) === 0xff && data.at(-1) === 0xd9;
        if (!valid) throw new Error("Workspace image unavailable.");
        return { path, mimeType, bytes, imageBase64: data.toString("base64") };
      }
      // Never return the absolute host path to the sandboxed page.
      return { path, mimeType, bytes, ...(preview === undefined ? {} : { preview }) };
    },
  };
}
