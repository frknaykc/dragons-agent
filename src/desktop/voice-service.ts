import { createOpenAIVoiceProvider } from "../provider/openai-voice.js";
import { createFfmpegMicrophone, runVoiceCaptureCommand, type VoiceCaptureRunner } from "../voice-microphone.js";
import { createTimedVoiceService } from "../voice-operations.js";
import { MAX_TRANSCRIPT_CHARS, VoiceError, type VoiceErrorCode, type VoiceMicrophone, type VoiceProvider } from "../voice.js";

/** Fixed one-shot recording, leaving time inside the existing 30s capture budget for device startup/WAV closure. */
export const DESKTOP_VOICE_RECORDING_MS = 10_000;
export type DesktopVoiceState = "idle" | "consent" | "capturing" | "transcribing" | "cancelling" | "error" | "closed";
export type DesktopVoiceUnavailableReason = "disabled" | "unsupported_platform" | "not_configured" | "permission_unavailable" | "closed";
export interface DesktopVoiceStatus {
  available: boolean;
  state: DesktopVoiceState;
  reason?: DesktopVoiceUnavailableReason;
  errorCode?: VoiceErrorCode;
  recordingMs: number;
  /** captureOnce has no graceful early-finish primitive. Stop MUST NOT promise a partial transcript. */
  stopBehavior: "cancel-and-discard";
}
export interface DesktopVoiceDraft { transcript: string }
export interface DesktopVoiceOptions {
  /** Trusted host opt-in only, never inferred from renderer/model/workspace data. */
  enabled?: boolean;
  /** Same explicit OpenAI Platform key convention as the foreground voice commands. No OAuth fallback. */
  apiKey?: string;
  /** Absolute trusted ffmpeg installation path, resolved by the host (not renderer input). */
  executable?: string;
  /** Fresh user opt-in AND OS microphone permission, before every capture; false/missing fails closed.
   * Explain that captured audio goes to OpenAI and only an editable draft comes back.
   * Callback must respect abort and must not start a late native permission prompt after cancellation.
   */
  requestConsent?: (signal: AbortSignal) => boolean | Promise<boolean>;
  /** Trusted host/test injection. No network/device access is performed by construction. */
  provider?: VoiceProvider;
  microphone?: VoiceMicrophone;
  captureRunner?: VoiceCaptureRunner;
  platform?: NodeJS.Platform;
  /** Entire operation, including consent, capture and provider; 1..60000 ms. */
  timeoutMs?: number;
}
/** Native-host permission gate: a fresh confirmation never substitutes for OS permission. */
export function createDesktopVoiceConsent(host: {
  available(): boolean;
  confirm(): Promise<boolean>;
  permissionStatus(): string;
  requestPermission(): Promise<boolean>;
}): (signal: AbortSignal) => Promise<boolean> {
  return async (signal) => {
    const valid = () => !signal.aborted && host.available();
    try {
      if (!valid() || !await host.confirm() || !valid()) return false;
      const status = host.permissionStatus();
      if (status === "granted") return valid();
      if (status !== "not-determined" || !await host.requestPermission()) return false;
      return valid() && host.permissionStatus() === "granted";
    } catch { return false; }
  };
}

export interface DesktopVoiceService {
  status(): DesktopVoiceStatus;
  /** Explicit foreground gesture only. Returns a bounded literal draft, never runs/sends an agent turn. */
  start(): Promise<DesktopVoiceDraft>;
  /** Alias for cancel, because the established microphone API cannot flush a partial recording. */
  stop(): DesktopVoiceStatus;
  cancel(): DesktopVoiceStatus;
  /** Host must call on renderer disconnect/reload, session replacement and shutdown. Idempotent. */
  close(): Promise<void>;
}

/** One instance per owning desktop connection. No persistence, audio IPC, transcript history, or background listening.
 * The host must invalidate an in-flight renderer draft insertion on session/composer changes even when a
 * successful response was already in transit before close. status() deliberately never exposes a transcript.
 */
export function createDesktopVoiceService(options: DesktopVoiceOptions = {}): DesktopVoiceService {
  const timeoutMs = options.timeoutMs ?? 45_000;
  if (!Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 60_000) throw new VoiceError("invalid_input");
  const reason: DesktopVoiceUnavailableReason | undefined = options.enabled !== true ? "disabled"
    : (options.platform ?? process.platform) !== "darwin" ? "unsupported_platform"
    : !(options.provider || options.apiKey?.trim()) || !(options.microphone || options.executable) ? "not_configured"
    : typeof options.requestConsent !== "function" ? "permission_unavailable" : undefined;
  const provider = reason ? undefined : options.provider ?? createOpenAIVoiceProvider({ apiKey: options.apiKey! });
  const microphone = reason ? undefined : options.microphone ?? createFfmpegMicrophone({
    enabled: true,
    executable: options.executable!,
    run: (command) => {
      // The existing adapter's maxDurationMs is a wall-clock safety deadline as well as its default -t.
      // Keep that deadline/byte cap intact, but stop recording at 10s so ffmpeg can finalize before 30s.
      const durationIndex = command.args.indexOf("-t");
      if (durationIndex < 0 || durationIndex + 1 >= command.args.length) throw new VoiceError("invalid_input");
      const args = [...command.args];
      args[durationIndex + 1] = String(DESKTOP_VOICE_RECORDING_MS / 1000);
      return (options.captureRunner ?? runVoiceCaptureCommand)({ ...command, args });
    },
  });
  let state: DesktopVoiceState = "idle";
  let errorCode: VoiceErrorCode | undefined;
  let closed = false;
  let active: { controller: AbortController; result: Promise<DesktopVoiceDraft> } | undefined;
  const status = (): DesktopVoiceStatus => ({
    available: !closed && !reason,
    state,
    ...(closed ? { reason: "closed" as const } : reason ? { reason } : {}),
    ...(errorCode ? { errorCode } : {}),
    recordingMs: DESKTOP_VOICE_RECORDING_MS,
    stopBehavior: "cancel-and-discard",
  });
  const cancel = (): DesktopVoiceStatus => {
    if (active) {
      if (!closed) state = "cancelling";
      active.controller.abort();
    } else if (!closed) {
      state = "idle";
      errorCode = undefined;
    }
    return status();
  };
  return {
    status,
    start() {
      if (closed) return Promise.reject(new VoiceError("cancelled"));
      if (reason) return Promise.reject(new VoiceError("permission_denied"));
      if (active) return Promise.reject(new VoiceError("invalid_input"));
      const controller = new AbortController();
      state = "consent";
      errorCode = undefined;
      const guard = () => { if (closed || controller.signal.aborted) throw new VoiceError("cancelled"); };
      // Reserve ownership synchronously, before either consent or capture can await/re-enter.
      const result = Promise.resolve().then(async (): Promise<DesktopVoiceDraft> => {
        guard();
        const service = createTimedVoiceService({
          transcribe(audio, signal) {
            guard();
            state = "transcribing";
            return provider!.transcribe(audio, signal);
          },
          synthesize: (text, signal) => provider!.synthesize(text, signal),
        }, { timeoutMs });
        const transcript = await service.captureAndTranscribe({
          signal: controller.signal,
          requestConsent: () => { guard(); return options.requestConsent!(controller.signal); },
          microphone: { captureOnce(captureOptions) {
            guard();
            state = "capturing";
            return microphone!.captureOnce(captureOptions);
          } },
        });
        guard();
        // Core service already bounds text; enforce at the IPC/draft boundary too. No HTML/command parsing.
        if (typeof transcript !== "string" || !transcript.trim() ||
            /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/u.test(transcript)) {
          throw new VoiceError("malformed_response");
        }
        if (transcript.length > MAX_TRANSCRIPT_CHARS) throw new VoiceError("limit_exceeded");
        state = "idle";
        return { transcript };
      }).catch((error: unknown) => {
        const safe = new VoiceError(controller.signal.aborted || closed ? "cancelled"
          : error instanceof VoiceError ? error.code : "provider_failure");
        if (!closed) {
          state = safe.code === "cancelled" ? "idle" : "error";
          errorCode = safe.code === "cancelled" ? undefined : safe.code;
        }
        throw safe;
      }).finally(() => {
        controller.abort();
        if (active?.controller === controller) active = undefined;
      });
      active = { controller, result };
      return result;
    },
    stop: cancel,
    cancel,
    async close() {
      closed = true;
      state = "closed";
      errorCode = undefined;
      cancel();
      await active?.result.catch(() => {});
    },
  };
}
