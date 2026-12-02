import {
  MAX_TRANSCRIPT_CHARS, MAX_VOICE_TEXT_CHARS, VoiceError, validateVoiceAudio, validateVoiceText,
  type VoiceAudio, type VoiceMicrophone, type VoiceService,
} from "./voice.js";

export interface VoiceLoopOptions {
  /** Explicit foreground invocation; never starts listening merely on import or construction. */
  enabled?: boolean;
  service: VoiceService;
  microphone: VoiceMicrophone;
  /** Called for each capture; the host owns OS microphone permission as well. */
  requestConsent: (signal?: AbortSignal) => boolean | Promise<boolean>;
  /** Trusted host must route this through its normal interactive agent authorization. */
  respond: (transcript: string, signal: AbortSignal) => Promise<string>;
  /** Optional, trusted audio output adapter; no automatic playback. */
  play?: (audio: VoiceAudio, signal: AbortSignal) => Promise<void>;
  signal?: AbortSignal;
  /** Maximum microphone captures (including wake-word misses); defaults to 1, max 32. */
  maxTurns?: number;
  /** Total wall-clock bound, including provider calls; defaults to 60 seconds, max 5 minutes. */
  maxDurationMs?: number;
  /** Optional, explicit transcript prefix gate. Detection is local, AFTER remote STT if configured. */
  wakeWord?: string;
}

/** Returns the speech after a distinct initial phrase; null means no match. */
export function matchesWakeWord(transcript: string, wakeWord: string): string | null {
  if (typeof transcript !== "string" || typeof wakeWord !== "string" ||
    !/^[\p{L}\p{N}]+(?: [\p{L}\p{N}]+){0,3}$/u.test(wakeWord) || wakeWord.length > 64) {
    throw new VoiceError("invalid_input");
  }
  const normalized = transcript.trimStart();
  if (!normalized.toLocaleLowerCase("en-US").startsWith(wakeWord.toLocaleLowerCase("en-US"))) return null;
  const remainder = normalized.slice(wakeWord.length);
  if (remainder && !/^[\s,.!?;:]/u.test(remainder)) return null;
  // Do not accept line breaks or control characters in a spoken command.
  if (/[\r\n\x00-\x1f\x7f]/u.test(remainder)) return null;
  return remainder.replace(/^[\s,.!?;:]+/u, "").trim();
}

function cancelled(signal: AbortSignal): void {
  if (signal.aborted) throw new VoiceError("cancelled");
}

/** Race callbacks against the loop signal even if an adapter ignores abort. Observe late rejections. */
async function awaitStep<T>(start: () => T | Promise<T>, signal: AbortSignal): Promise<T> {
  cancelled(signal);
  let onAbort: (() => void) | undefined;
  const abort = new Promise<never>((_, reject) => {
    onAbort = () => reject(new VoiceError("cancelled"));
    signal.addEventListener("abort", onAbort, { once: true });
  });
  try {
    const operation = Promise.resolve().then(() => { cancelled(signal); return start(); });
    const value = await Promise.race([operation, abort]);
    cancelled(signal);
    return value;
  } finally {
    if (onAbort) signal.removeEventListener("abort", onAbort);
  }
}

/** Sequential, finite interactive voice turns; no background daemon or persistent microphone. */
export async function runVoiceLoop(options: VoiceLoopOptions): Promise<{ capturedTurns: number; respondedTurns: number }> {
  if (options?.enabled !== true) throw new VoiceError("permission_denied");
  const turns = options.maxTurns ?? 1;
  const duration = options.maxDurationMs ?? 60_000;
  if (!Number.isInteger(turns) || turns < 1 || turns > 32 || !Number.isInteger(duration) || duration < 1 || duration > 300_000 ||
    !options.service || !options.microphone || typeof options.requestConsent !== "function" || typeof options.respond !== "function" ||
    (options.play !== undefined && typeof options.play !== "function")) throw new VoiceError("invalid_input");
  if (options.wakeWord !== undefined) matchesWakeWord("", options.wakeWord);
  const controller = new AbortController();
  const externalCancel = () => controller.abort();
  options.signal?.addEventListener("abort", externalCancel, { once: true });
  if (options.signal?.aborted) controller.abort();
  let expired = false;
  const timer = setTimeout(() => { expired = true; controller.abort(); }, duration);
  let capturedTurns = 0;
  let respondedTurns = 0;
  try {
    for (let turn = 0; turn < turns; turn++) {
      cancelled(controller.signal);
      let transcript: string;
      try {
        transcript = await awaitStep(() => options.service.captureAndTranscribe({
          microphone: options.microphone, requestConsent: () => options.requestConsent(controller.signal), signal: controller.signal,
        }), controller.signal);
      } catch (error) {
        if (controller.signal.aborted) throw new VoiceError(expired ? "limit_exceeded" : "cancelled");
        throw error instanceof VoiceError ? error : new VoiceError("provider_failure");
      }
      capturedTurns++;
      if (typeof transcript !== "string" || !transcript.trim() || transcript.length > MAX_TRANSCRIPT_CHARS) throw new VoiceError("malformed_response");
      const command = options.wakeWord === undefined ? transcript : matchesWakeWord(transcript, options.wakeWord);
      if (command === null || !command) continue;
      try {
        const reply = await awaitStep(() => options.respond(command, controller.signal), controller.signal);
        validateVoiceText(reply, MAX_VOICE_TEXT_CHARS);
        const audio = validateVoiceAudio(await awaitStep(() => options.service.speak(reply, controller.signal), controller.signal));
        if (options.play) await awaitStep(() => options.play!(audio, controller.signal), controller.signal);
        respondedTurns++;
      } catch (error) {
        if (controller.signal.aborted) throw new VoiceError(expired ? "limit_exceeded" : "cancelled");
        throw error instanceof VoiceError ? error : new VoiceError("provider_failure");
      }
    }
    return { capturedTurns, respondedTurns };
  } finally {
    clearTimeout(timer);
    options.signal?.removeEventListener("abort", externalCancel);
    controller.abort();
  }
}
