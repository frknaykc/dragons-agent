import { constants } from "node:fs";
import { open, realpath, stat, unlink } from "node:fs/promises";
import { basename, join } from "node:path";
import { inflateSync } from "node:zlib";

/** Optional capability: no provider or credentials are required by the runtime. */
export interface ImageGenerator {
  generate(request: { prompt: string; signal: AbortSignal }): Promise<Uint8Array>;
}
export type ImageWriteApproval = (scope: { operation: "WRITE"; path: string }, signal: AbortSignal) => Promise<boolean>;
export interface ImageArtifactRequest {
  workspace: string;
  /** Single filename in the workspace root; no nested or absolute paths. Must not already exist. */
  filename: string;
  prompt: string;
  generator: ImageGenerator;
  /** Trusted host must route this to the normal WRITE authorization boundary. */
  authorize: ImageWriteApproval;
  signal?: AbortSignal;
  timeoutMs?: number;
}
export const MAX_GENERATED_PNG_BYTES = 8 * 1024 * 1024;
const SIGNATURE = Buffer.from("89504e470d0a1a0a", "hex");
const MAX_PROMPT = 4096;

function invalidPng(): never { throw new Error("Invalid generated PNG image."); }
function crc32(buffer: Uint8Array, start: number, end: number): number {
  let crc = 0xffffffff;
  for (let i = start; i < end; i++) {
    crc ^= buffer[i]!;
    for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
  }
  return (crc ^ 0xffffffff) >>> 0;
}
/** Reject malformed, oversized, or implausibly large images; never trust MIME or a provider URL. */
export function validateGeneratedPng(value: Uint8Array): void {
  if (!(value instanceof Uint8Array) || value.length < 57 || value.length > MAX_GENERATED_PNG_BYTES ||
    !Buffer.from(value.subarray(0, 8)).equals(SIGNATURE)) invalidPng();
  const view = new DataView(value.buffer, value.byteOffset, value.byteLength);
  let offset = 8;
  let header = false;
  let data = false;
  let ended = false;
  let dataClosed = false;
  let rowLength = 0;
  let height = 0;
  let palette = false;
  let colorType = 0;
  const compressed: Uint8Array[] = [];
  while (offset < value.length) {
    if (value.length - offset < 12) invalidPng();
    const length = view.getUint32(offset);
    if (length > value.length - offset - 12) invalidPng();
    const kind = Buffer.from(value.subarray(offset + 4, offset + 8)).toString("ascii");
    const payload = offset + 8;
    const next = payload + length + 4;
    if (!/^[A-Za-z]{4}$/.test(kind) || crc32(value, offset + 4, payload + length) !== view.getUint32(payload + length)) invalidPng();
    if (!header) {
      if (kind !== "IHDR" || length !== 13) invalidPng();
      const width = view.getUint32(payload);
      height = view.getUint32(payload + 4);
      const depth = value[payload + 8];
      const color = value[payload + 9];
      colorType = color!;
      if (!width || !height || width > 4096 || height > 4096 || width * height > 16_777_216 ||
        !({ 0: [1, 2, 4, 8, 16], 2: [8, 16], 3: [1, 2, 4, 8], 4: [8, 16], 6: [8, 16] } as Record<number, number[]>)[color!]?.includes(depth!) ||
        value[payload + 10] !== 0 || value[payload + 11] !== 0 || value[payload + 12] !== 0) invalidPng();
      const channels = ({ 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 } as Record<number, number>)[color!]!;
      rowLength = Math.ceil(width * channels * depth! / 8);
      header = true;
    } else if (kind === "IDAT") {
      if (dataClosed || !length || colorType === 3 && !palette) invalidPng();
      compressed.push(value.subarray(payload, payload + length));
      data = true;
    } else if (kind === "IEND") {
      if (length || !data || next !== value.length) invalidPng();
      ended = true;
    } else {
      if (kind === "PLTE") {
        if (data || palette || !length || length > 768 || length % 3 || [0, 4].includes(colorType)) invalidPng();
        palette = true;
      } else if (kind === "IHDR" || kind[0] === kind[0]?.toUpperCase()) invalidPng();
      if (data) dataClosed = true;
    }
    offset = next;
    if (ended) break;
  }
  if (!ended || offset !== value.length) invalidPng();
  const expected = height * (rowLength + 1);
  if (expected > 128 * 1024 * 1024) invalidPng();
  try {
    const pixels = inflateSync(Buffer.concat(compressed), { maxOutputLength: expected + 1 });
    if (pixels.length !== expected) invalidPng();
    for (let row = 0; row < height; row++) if (pixels[row * (rowLength + 1)]! > 4) invalidPng();
  } catch { invalidPng(); }
}

function checkCancelled(signal: AbortSignal): void {
  if (signal.aborted) throw new Error("Image generation cancelled or timed out.");
}
function awaitSignal<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const abort = (): void => { cleanup(); reject(new Error("Image generation cancelled or timed out.")); };
    const cleanup = (): void => signal.removeEventListener("abort", abort);
    signal.addEventListener("abort", abort, { once: true });
    if (signal.aborted) { abort(); return; }
    promise.then((value) => { cleanup(); resolve(value); }, (error: unknown) => { cleanup(); reject(error); });
  });
}

/** Delivers only a validated PNG to a fresh top-level workspace filename after explicit WRITE approval.
 * The caller supplies the same authoritative approval hook used for other workspace writes.
 */
export async function createImageArtifact(request: ImageArtifactRequest): Promise<{ path: string; bytes: number }> {
  const { filename, prompt } = request;
  if (typeof filename !== "string" || !/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,127}\.png$/.test(filename) ||
    filename === basename("..") || filename.includes("..") || filename.startsWith("-")) throw new Error("Invalid image filename.");
  if (typeof prompt !== "string" || !prompt.trim() || prompt.length > MAX_PROMPT || /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(prompt)) throw new Error("Invalid image prompt.");
  if (!Number.isInteger(request.timeoutMs ?? 30_000) || (request.timeoutMs ?? 30_000) < 1 || (request.timeoutMs ?? 30_000) > 60_000) throw new Error("Invalid image timeout.");
  const controller = new AbortController();
  const cancel = (): void => controller.abort();
  request.signal?.addEventListener("abort", cancel, { once: true });
  try {
    if (request.signal?.aborted) cancel();
    checkCancelled(controller.signal);
    const allowed = await awaitSignal(Promise.resolve().then(() => request.authorize({ operation: "WRITE", path: filename }, controller.signal)), controller.signal);
    checkCancelled(controller.signal);
    if (allowed !== true) throw new Error("Image WRITE approval denied.");
    const workspace = await realpath(request.workspace);
    if (!(await stat(workspace)).isDirectory()) throw new Error("Invalid workspace directory.");
    checkCancelled(controller.signal);
    const timer = setTimeout(cancel, request.timeoutMs ?? 30_000);
    let bytes: Uint8Array;
    try {
      bytes = await awaitSignal(Promise.resolve().then(() => request.generator.generate({ prompt, signal: controller.signal })), controller.signal);
    } catch (error: unknown) {
      if (controller.signal.aborted) checkCancelled(controller.signal);
      // Provider errors may include credentials, headers, or request bodies.
      throw new Error("Image generation failed.");
    } finally { clearTimeout(timer); }
    checkCancelled(controller.signal);
    if (!(bytes instanceof Uint8Array) || bytes.byteLength > MAX_GENERATED_PNG_BYTES) invalidPng();
    const verified = Buffer.from(bytes);
    validateGeneratedPng(verified);
    const destination = join(workspace, filename);
    // Top-level only: no untrusted parent path or directory creation. O_EXCL prevents
    // overwrite and symlink following (including dangling links); mode 0600 limits exposure.
    const handle = await open(destination, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o600)
      .catch(() => { throw new Error("Image destination exists or is unavailable."); });
    try {
      checkCancelled(controller.signal);
      await handle.writeFile(verified);
      checkCancelled(controller.signal);
    } catch {
      await handle.close();
      await unlink(destination).catch(() => {});
      throw new Error(controller.signal.aborted ? "Image generation cancelled or timed out." : "Image artifact write failed.");
    }
    await handle.close();
    return { path: destination, bytes: bytes.length };
  } finally {
    request.signal?.removeEventListener("abort", cancel);
    controller.abort();
  }
}
