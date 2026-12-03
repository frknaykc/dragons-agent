import { constants } from "node:fs";
import { lstat, open, realpath } from "node:fs/promises";
import { extname, isAbsolute, resolve, sep } from "node:path";
import { sensitiveContext } from "./checkpoint.js";
import type { AgentTool, ToolResult } from "./tools.js";

const MAX_ARTIFACT_BYTES = 16 * 1024 * 1024;
const PREVIEW_BYTES = 2_048;
const MIME = new Map([[".png", "image/png"], [".jpg", "image/jpeg"], [".jpeg", "image/jpeg"], [".pdf", "application/pdf"],
  [".txt", "text/plain"], [".md", "text/markdown"], [".json", "application/json"], [".csv", "text/csv"]]);

function rejected(output = "Artifact path must be a regular, non-sensitive workspace file without links or traversal."): ToolResult {
  return { ok: false, output };
}

function mimeType(path: string, prefix: Buffer): string | undefined {
  const mime = MIME.get(extname(path).toLowerCase());
  if (mime === "image/png" && !prefix.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) return undefined;
  if (mime === "image/jpeg" && (prefix[0] !== 0xff || prefix[1] !== 0xd8)) return undefined;
  if (mime === "application/pdf" && prefix.toString("ascii", 0, 5) !== "%PDF-") return undefined;
  return mime ?? "application/octet-stream";
}

/** Exposes only a validated descriptor to the user; content is never stored in session history. */
export function createAttachmentTool(workspace: string): AgentTool {
  return {
    name: "attach_file", operation: "READ",
    description: "Present a regular workspace file to the user as a local attachment with bounded preview. Does not read files outside the workspace.",
    inputSchema: { type: "object", properties: { path: { type: "string" } }, required: ["path"], additionalProperties: false },
    async execute(input, options) {
      if (!input || typeof input !== "object" || Array.isArray(input) || Object.keys(input).length !== 1
        || typeof (input as { path?: unknown }).path !== "string") return rejected();
      const path = (input as { path: string }).path;
      if (!path || path.length > 512 || isAbsolute(path) || path.includes("\\") || path.includes(":") || /[\p{C}]/u.test(path)
        || path.split("/").some((part) => !part || part === "." || part === "..") || sensitiveContext(path, null)) return rejected();
      try {
        options?.signal?.throwIfAborted();
        const root = await realpath(workspace);
        let current = root;
        for (const part of path.split("/")) {
          current += sep + part;
          const info = await lstat(current);
          if (info.isSymbolicLink() || (!info.isFile() && !info.isDirectory()) || (info.isFile() && info.nlink !== 1)) return rejected();
        }
        if (await realpath(current) !== resolve(root, path)) return rejected();
        const handle = await open(current, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
        try {
          const stat = await handle.stat();
          if (!stat.isFile() || stat.nlink !== 1 || stat.size > MAX_ARTIFACT_BYTES) return rejected("Artifact must be a regular file of at most 16 MiB.");
          const prefix = Buffer.alloc(Math.min(PREVIEW_BYTES, stat.size));
          const { bytesRead } = await handle.read(prefix, 0, prefix.length, 0);
          options?.signal?.throwIfAborted();
          const bytes = prefix.subarray(0, bytesRead);
          const mime = mimeType(path, bytes);
          if (!mime) return rejected("Artifact content does not match its declared file type.");
          let preview: string | undefined;
          if (mime.startsWith("text/") || mime === "application/json") {
            try {
              const decoded = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
              if (!sensitiveContext(path, bytes) && !/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(decoded)) preview = decoded;
            } catch { /* Binary or invalid text has no inline preview. */ }
          }
          return { ok: true, output: `Local attachment: ${path} (${stat.size} bytes, ${mime}).`,
            artifact: { path, absolutePath: current, mimeType: mime, bytes: stat.size, ...(preview === undefined ? {} : { preview }) } };
        } finally { await handle.close(); }
      } catch { return rejected("Artifact unavailable or request cancelled."); }
    },
  };
}
