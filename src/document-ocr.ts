import { spawn } from "node:child_process";

const MAX_OCR_OUTPUT_BYTES = 1024 * 1024;
const OCR_TIMEOUT_MS = 20_000;

/** Tesseract reads PNG on stdin and writes plain text on stdout; no document path is passed to the process. */
export async function recognizePage(png: Buffer, signal?: AbortSignal): Promise<string> {
  if (signal?.aborted) throw new Error("Document extraction cancelled.");
  return new Promise<string>((resolve, reject) => {
    const child = spawn("tesseract", ["stdin", "stdout", "-l", "eng", "--psm", "3"], {
      stdio: ["pipe", "pipe", "pipe"],
      signal,
      windowsHide: true,
    });
    let settled = false;
    let timedOut = false;
    const chunks: Buffer[] = [];
    let size = 0;
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill();
      setTimeout(() => child.kill("SIGKILL"), 1_000).unref();
    }, OCR_TIMEOUT_MS);
    child.stdout.on("data", (chunk: Buffer) => {
      size += chunk.length;
      if (size > MAX_OCR_OUTPUT_BYTES) { child.kill(); return; }
      chunks.push(chunk);
    });
    // Drain diagnostics without forwarding untrusted input or local paths to the model.
    child.stderr.resume();
    child.stdin.on("error", () => {});
    child.on("error", (error: NodeJS.ErrnoException) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(new Error(error.code === "ENOENT" ? "OCR unavailable: install Tesseract with English language data." : "OCR failed or was cancelled."));
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      if (settled) return;
      settled = true;
      if (signal?.aborted) reject(new Error("Document extraction cancelled."));
      else if (timedOut) reject(new Error("OCR exceeded the 20-second page limit."));
      else if (size > MAX_OCR_OUTPUT_BYTES) reject(new Error("OCR output exceeds the extraction limit."));
      else if (code !== 0) reject(new Error("OCR failed; check that Tesseract and English language data are available."));
      else resolve(Buffer.concat(chunks).toString("utf8").trim());
    });
    child.stdin.end(png);
  });
}
