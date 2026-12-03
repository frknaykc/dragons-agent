// Voice is an explicit, one-shot service. No device is opened by this module.
export const MAX_VOICE_AUDIO_BYTES = 10 * 1024 * 1024;
export const MAX_VOICE_TEXT_CHARS = 4_000;
export const MAX_TRANSCRIPT_CHARS = 8_000;
export const MAX_MICROPHONE_DURATION_MS = 30_000;

export type VoiceMimeType = "audio/wav" | "audio/mpeg" | "audio/mp4" | "audio/webm" | "audio/ogg";
export type VoiceAudio = Readonly<{ bytes: Uint8Array; mimeType: VoiceMimeType }>;
export type VoiceErrorCode = "cancelled" | "invalid_input" | "permission_denied" | "limit_exceeded" | "provider_failure" | "malformed_response";

const messages: Record<VoiceErrorCode, string> = {
  cancelled: "Voice operation cancelled.",
  invalid_input: "Invalid voice input.",
  permission_denied: "Microphone consent was not granted.",
  limit_exceeded: "Voice size or duration limit exceeded.",
  provider_failure: "Voice provider request failed.",
  malformed_response: "Voice provider returned an invalid response.",
};

/** Fixed messages only: never attach raw audio, transcript, provider body, or error cause. */
export class VoiceError extends Error {
  constructor(readonly code: VoiceErrorCode) {
    super(messages[code]);
    this.name = "VoiceError";
  }
}

const mimeTypes: readonly string[] = ["audio/wav", "audio/mpeg", "audio/mp4", "audio/webm", "audio/ogg"];
export function validateVoiceAudio(value: VoiceAudio): VoiceAudio {
  if (!value || !mimeTypes.includes(value.mimeType) || !(value.bytes instanceof Uint8Array) || value.bytes.byteLength === 0) {
    throw new VoiceError("invalid_input");
  }
  if (value.bytes.byteLength > MAX_VOICE_AUDIO_BYTES) throw new VoiceError("limit_exceeded");
  // Detach from caller-owned mutable buffers, including subarray views.
  return { mimeType: value.mimeType, bytes: Uint8Array.from(value.bytes) };
}

export function validateVoiceText(value: string, maxChars = MAX_VOICE_TEXT_CHARS): string {
  if (typeof value !== "string" || value.trim().length === 0) throw new VoiceError("invalid_input");
  if (value.length > maxChars) throw new VoiceError("limit_exceeded");
  return value;
}

/** Provider implementations receive validated, bounded inputs and must respect cancellation. */
export interface VoiceProvider {
  transcribe(audio: VoiceAudio, signal?: AbortSignal): Promise<string>;
  synthesize(text: string, signal?: AbortSignal): Promise<VoiceAudio>;
}

/** A host-supplied, permission-aware, one-shot capture adapter; never a persistent listener. */
export interface VoiceMicrophone {
  captureOnce(options: Readonly<{ signal: AbortSignal; maxBytes: number; maxDurationMs: number }>): Promise<VoiceAudio>;
}

export interface VoiceService {
  transcribe(audio: VoiceAudio, signal?: AbortSignal): Promise<string>;
  speak(text: string, signal?: AbortSignal): Promise<VoiceAudio>;
  captureAndTranscribe(options: Readonly<{
    microphone: VoiceMicrophone;
    /** Must obtain fresh user opt-in (and any OS permission) for this operation. */
    requestConsent: () => boolean | Promise<boolean>;
    signal?: AbortSignal;
  }>): Promise<string>;
}

function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) throw new VoiceError("cancelled");
}

/** Discard late results from adapters that do not settle promptly on abort. */
async function awaitAbortable<T>(operation: Promise<T>, signal?: AbortSignal): Promise<T> {
  // The adapter may have settled and aborted synchronously before this helper runs.
  // Observe its rejection even if abort wins before Promise.race is established.
  void operation.catch(() => {});
  throwIfAborted(signal);
  if (!signal) return operation;
  let onAbort: (() => void) | undefined;
  const aborted = new Promise<never>((_, reject) => {
    onAbort = () => reject(new VoiceError("cancelled"));
    signal.addEventListener("abort", onAbort, { once: true });
  });
  try {
    const result = await Promise.race([operation, aborted]);
    throwIfAborted(signal);
    return result;
  } finally {
    if (onAbort) signal.removeEventListener("abort", onAbort);
  }
}

function safeFailure(error: unknown, signal?: AbortSignal): VoiceError {
  if (signal?.aborted) return new VoiceError("cancelled");
  return error instanceof VoiceError ? error : new VoiceError("provider_failure");
}

export function createVoiceService(provider: VoiceProvider): VoiceService {
  async function transcribe(audio: VoiceAudio, signal?: AbortSignal): Promise<string> {
    throwIfAborted(signal);
    const input = validateVoiceAudio(audio);
    let text: string;
    try {
      text = await awaitAbortable(provider.transcribe(input, signal), signal);
    } catch (error) {
      throw safeFailure(error, signal);
    }
    if (typeof text !== "string" || !text.trim()) throw new VoiceError("malformed_response");
    if (text.length > MAX_TRANSCRIPT_CHARS) throw new VoiceError("limit_exceeded");
    return text;
  }

  async function speak(text: string, signal?: AbortSignal): Promise<VoiceAudio> {
    throwIfAborted(signal);
    const input = validateVoiceText(text);
    let audio: VoiceAudio;
    try {
      audio = await awaitAbortable(provider.synthesize(input, signal), signal);
    } catch (error) {
      throw safeFailure(error, signal);
    }
    try {
      return validateVoiceAudio(audio);
    } catch (error) {
      if (error instanceof VoiceError && error.code === "limit_exceeded") throw error;
      throw new VoiceError("malformed_response");
    }
  }

  return {
    transcribe,
    speak,
    async captureAndTranscribe({ microphone, requestConsent, signal }): Promise<string> {
      throwIfAborted(signal);
      // Consent must be explicitly obtained before any capture callback is invoked.
      let granted: boolean;
      try {
        granted = await awaitAbortable(Promise.resolve().then(requestConsent), signal);
      } catch (error) {
        throw safeFailure(error, signal);
      }
      throwIfAborted(signal);
      if (granted !== true) throw new VoiceError("permission_denied");
      const controller = new AbortController();
      let timedOut = false;
      const timeout = setTimeout(() => { timedOut = true; controller.abort(); }, MAX_MICROPHONE_DURATION_MS);
      const cancel = () => controller.abort();
      signal?.addEventListener("abort", cancel, { once: true });
      try {
        throwIfAborted(signal);
        const audio = await awaitAbortable(microphone.captureOnce({
          signal: controller.signal,
          maxBytes: MAX_VOICE_AUDIO_BYTES,
          maxDurationMs: MAX_MICROPHONE_DURATION_MS,
        }), controller.signal);
        if (timedOut) throw new VoiceError("limit_exceeded");
        throwIfAborted(signal);
        return await transcribe(audio, signal);
      } catch (error) {
        if (signal?.aborted) throw new VoiceError("cancelled");
        if (timedOut) throw new VoiceError("limit_exceeded");
        throw safeFailure(error);
      } finally {
        clearTimeout(timeout);
        signal?.removeEventListener("abort", cancel);
        controller.abort();
      }
    },
  };
}
