import { spawn } from "node:child_process";
import { isAbsolute } from "node:path";
import { MAX_MICROPHONE_DURATION_MS, MAX_VOICE_AUDIO_BYTES, VoiceError, type VoiceMicrophone, type VoiceAudio } from "./voice.js";

/** A trusted, absolute ffmpeg binary; fixed arguments, no shell or PATH lookup. macOS AVFoundation audio device 0. */
export interface VoiceCaptureCommand {
  executable: string;
  args: readonly string[];
  signal: AbortSignal;
  maxBytes: number;
  maxDurationMs: number;
}
export type VoiceCaptureRunner = (command: VoiceCaptureCommand) => Promise<Uint8Array>;

/** Streaming stdout cap; stderr is discarded (device names and diagnostics may be sensitive). */
export async function runVoiceCaptureCommand(command: VoiceCaptureCommand, spawnImpl: typeof spawn = spawn): Promise<Uint8Array> {
  if (command.signal.aborted) throw new VoiceError("cancelled");
  return new Promise<Uint8Array>((resolve, reject) => {
    let settled = false;
    let size = 0;
    const chunks: Buffer[] = [];
    const finish = (error?: VoiceError) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      command.signal.removeEventListener("abort", cancel);
      if (error) reject(error);
      else resolve(Buffer.concat(chunks, size));
    };
    const child = spawnImpl(command.executable, [...command.args], {
      shell: false, stdio: ["ignore", "pipe", "ignore"], env: { PATH: "/usr/bin:/bin" }, windowsHide: true,
    });
    const cancel = () => { child.kill("SIGKILL"); finish(new VoiceError("cancelled")); };
    const timer = setTimeout(() => { child.kill("SIGKILL"); finish(new VoiceError("limit_exceeded")); }, command.maxDurationMs);
    command.signal.addEventListener("abort", cancel, { once: true });
    if (command.signal.aborted) cancel();
    child.stdout.on("data", (chunk: Buffer) => {
      if (settled) return;
      size += chunk.byteLength;
      if (size > command.maxBytes) { child.kill("SIGKILL"); finish(new VoiceError("limit_exceeded")); return; }
      chunks.push(chunk);
    });
    child.on("error", () => finish(new VoiceError("provider_failure")));
    child.on("close", (code) => finish(code === 0 ? undefined : new VoiceError("provider_failure")));
  });
}

export interface FfmpegMicrophoneOptions {
  /** Must be explicitly set by the trusted foreground host. */
  enabled?: boolean;
  /** Absolute path to a trusted installed ffmpeg binary; caller must not take this from model/workspace content. */
  executable: string;
  /** Injectable runner for offline deterministic tests. */
  run?: VoiceCaptureRunner;
}

/** The host must call this only after an explicit opt-in; captureOnce is gated again by VoiceService consent. */
export function createFfmpegMicrophone(options: FfmpegMicrophoneOptions): VoiceMicrophone {
  if (options?.enabled !== true) throw new VoiceError("permission_denied");
  if (process.platform !== "darwin" || typeof options.executable !== "string" || !isAbsolute(options.executable) ||
    /[\x00-\x1f\x7f]/.test(options.executable) || !options.executable.trim() || options.executable.length > 1024 ||
    (options.run !== undefined && typeof options.run !== "function")) throw new VoiceError("invalid_input");
  const run = options.run ?? runVoiceCaptureCommand;
  return {
    async captureOnce({ signal, maxBytes, maxDurationMs }): Promise<VoiceAudio> {
      if (!signal || typeof signal.aborted !== "boolean" || !Number.isInteger(maxBytes) || maxBytes < 12 ||
        maxBytes > MAX_VOICE_AUDIO_BYTES || !Number.isInteger(maxDurationMs) || maxDurationMs < 1 ||
        maxDurationMs > MAX_MICROPHONE_DURATION_MS) throw new VoiceError("invalid_input");
      if (signal.aborted) throw new VoiceError("cancelled");
      const controller = new AbortController();
      const abort = () => controller.abort();
      signal.addEventListener("abort", abort, { once: true });
      const timer = setTimeout(abort, maxDurationMs);
      try {
        const args = ["-nostdin", "-hide_banner", "-loglevel", "error", "-f", "avfoundation", "-i", ":0",
          "-t", `${maxDurationMs / 1000}`, "-ar", "16000", "-ac", "1", "-f", "wav", "pipe:1"];
        const output = Promise.resolve().then(() => {
          if (controller.signal.aborted) throw new VoiceError("cancelled");
          return run({ executable: options.executable, args, signal: controller.signal, maxBytes, maxDurationMs });
        });
        const bytes = await new Promise<Uint8Array>((resolve, reject) => {
          const cancelled = () => reject(new VoiceError(signal.aborted ? "cancelled" : "limit_exceeded"));
          controller.signal.addEventListener("abort", cancelled, { once: true });
          void output.then(resolve, reject).finally(() => controller.signal.removeEventListener("abort", cancelled));
          if (controller.signal.aborted) cancelled();
        });
        if (signal.aborted) throw new VoiceError("cancelled");
        if (controller.signal.aborted) throw new VoiceError("limit_exceeded");
        if (!(bytes instanceof Uint8Array) || bytes.byteLength < 12 ||
          bytes[0] !== 82 || bytes[1] !== 73 || bytes[2] !== 70 || bytes[3] !== 70 ||
          bytes[8] !== 87 || bytes[9] !== 65 || bytes[10] !== 86 || bytes[11] !== 69) throw new VoiceError("malformed_response");
        if (bytes.byteLength > maxBytes) throw new VoiceError("limit_exceeded");
        return { mimeType: "audio/wav", bytes: Uint8Array.from(bytes) };
      } catch (error) {
        if (signal.aborted) throw new VoiceError("cancelled");
        if (controller.signal.aborted) throw new VoiceError("limit_exceeded");
        throw error instanceof VoiceError ? error : new VoiceError("provider_failure");
      } finally {
        clearTimeout(timer);
        signal.removeEventListener("abort", abort);
        controller.abort();
      }
    },
  };
}
