import { createVoiceService, VoiceError, type VoiceProvider, type VoiceService } from "./voice.js";

export interface TimedVoiceOptions {
  /** Per-operation wall-clock deadline, including consent/capture for captureAndTranscribe. 1..60000 ms. */
  timeoutMs?: number;
}

/** Optional provider contract with a hard per-call deadline; no network or microphone is started on construction. */
export function createTimedVoiceService(provider: VoiceProvider, options: TimedVoiceOptions = {}): VoiceService {
  const timeoutMs = options.timeoutMs ?? 30_000;
  if (!provider || typeof provider.transcribe !== "function" || typeof provider.synthesize !== "function" ||
    !Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 60_000) throw new VoiceError("invalid_input");
  const service = createVoiceService(provider);
  async function bounded<T>(operation: (signal: AbortSignal) => Promise<T>, external?: AbortSignal): Promise<T> {
    if (external?.aborted) throw new VoiceError("cancelled");
    const controller = new AbortController();
    let expired = false;
    const cancel = () => controller.abort();
    external?.addEventListener("abort", cancel, { once: true });
    const timer = setTimeout(() => { expired = true; controller.abort(); }, timeoutMs);
    let onAbort: (() => void) | undefined;
    try {
      if (external?.aborted) controller.abort();
      if (controller.signal.aborted) throw new VoiceError("cancelled");
      const abort = new Promise<never>((_, reject) => {
        onAbort = () => reject(new VoiceError("cancelled"));
        controller.signal.addEventListener("abort", onAbort, { once: true });
      });
      const work = Promise.resolve().then(() => {
        if (controller.signal.aborted) throw new VoiceError("cancelled");
        return operation(controller.signal);
      });
      const result = await Promise.race([work, abort]);
      if (controller.signal.aborted) throw new VoiceError("cancelled");
      return result;
    } catch (error) {
      if (external?.aborted) throw new VoiceError("cancelled");
      if (expired) throw new VoiceError("limit_exceeded");
      throw error instanceof VoiceError ? error : new VoiceError("provider_failure");
    } finally {
      clearTimeout(timer);
      if (onAbort) controller.signal.removeEventListener("abort", onAbort);
      external?.removeEventListener("abort", cancel);
      controller.abort();
    }
  }
  return {
    transcribe: (audio, signal) => bounded((active) => service.transcribe(audio, active), signal),
    speak: (text, signal) => bounded((active) => service.speak(text, active), signal),
    captureAndTranscribe: ({ microphone, requestConsent, signal }) => bounded((active) =>
      service.captureAndTranscribe({ microphone, requestConsent, signal: active }), signal),
  };
}
