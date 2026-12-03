import {
  MAX_TRANSCRIPT_CHARS,
  MAX_VOICE_AUDIO_BYTES,
  VoiceError,
  type VoiceAudio,
  type VoiceProvider,
} from "../voice.js";

const MAX_TRANSCRIPTION_RESPONSE_BYTES = 32 * 1024;
const fileExtensions: Record<VoiceAudio["mimeType"], string> = {
  "audio/wav": "wav",
  "audio/mpeg": "mp3",
  "audio/mp4": "m4a",
  "audio/webm": "webm",
  "audio/ogg": "ogg",
};

export interface OpenAIVoiceOptions {
  /** Explicit API credential; never persisted, logged, or included in thrown errors. */
  apiKey: string;
  /** HTTPS only; no credentials, query, or fragment. Defaults to the OpenAI Platform API. */
  baseURL?: string;
  /** Injectable fetch transport for deterministic tests. */
  transport?: typeof fetch;
  transcriptionModel?: string;
  speechModel?: string;
  voice?: "alloy" | "ash" | "ballad" | "coral" | "echo" | "fable" | "nova" | "onyx" | "sage" | "shimmer";
}

function validatedModel(value: string): string {
  if (!/^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,99}$/.test(value)) throw new VoiceError("invalid_input");
  return value;
}

function endpoint(baseURL?: string): string {
  let url: URL;
  try {
    url = new URL(baseURL ?? "https://api.openai.com/v1");
  } catch {
    throw new VoiceError("invalid_input");
  }
  if (url.protocol !== "https:" || url.username || url.password || url.search || url.hash || !url.hostname) {
    throw new VoiceError("invalid_input");
  }
  return url.href.replace(/\/$/, "");
}

function contentType(response: Response): string {
  return (response.headers.get("content-type") ?? "").split(";", 1)[0]!.trim().toLowerCase();
}

/** Stream and cap bodies; Content-Length is advisory, never the only bound. */
async function readBounded(response: Response, maxBytes: number, signal?: AbortSignal): Promise<Uint8Array> {
  const advertised = response.headers.get("content-length");
  if (advertised && /^\d+$/.test(advertised) && Number(advertised) > maxBytes) {
    void response.body?.cancel().catch(() => {});
    throw new VoiceError("limit_exceeded");
  }
  if (!response.body) throw new VoiceError("malformed_response");
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let length = 0;
  const cancel = () => { void reader.cancel().catch(() => {}); };
  signal?.addEventListener("abort", cancel, { once: true });
  try {
    while (true) {
      if (signal?.aborted) throw new VoiceError("cancelled");
      const { done, value } = await reader.read();
      if (signal?.aborted) throw new VoiceError("cancelled");
      if (done) break;
      length += value.byteLength;
      if (length > maxBytes) throw new VoiceError("limit_exceeded");
      chunks.push(value);
    }
    if (length === 0) throw new VoiceError("malformed_response");
    const result = new Uint8Array(length);
    let offset = 0;
    for (const chunk of chunks) { result.set(chunk, offset); offset += chunk.byteLength; }
    return result;
  } catch (error) {
    if (signal?.aborted) throw new VoiceError("cancelled");
    if (error instanceof VoiceError) throw error;
    throw new VoiceError("provider_failure");
  } finally {
    signal?.removeEventListener("abort", cancel);
    if (length > maxBytes || signal?.aborted) cancel();
    reader.releaseLock();
  }
}

/** OpenAI Platform audio endpoints only; no automatic retries, redirects or live I/O at construction. */
export function createOpenAIVoiceProvider(options: OpenAIVoiceOptions): VoiceProvider {
  if (typeof options?.apiKey !== "string" || !options.apiKey.trim() || /[\r\n]/.test(options.apiKey)) throw new VoiceError("invalid_input");
  const base = endpoint(options.baseURL);
  const transcriptionModel = validatedModel(options.transcriptionModel ?? "gpt-4o-mini-transcribe");
  const speechModel = validatedModel(options.speechModel ?? "tts-1");
  const voice = options.voice ?? "alloy";
  if (!["alloy", "ash", "ballad", "coral", "echo", "fable", "nova", "onyx", "sage", "shimmer"].includes(voice)) {
    throw new VoiceError("invalid_input");
  }
  const transport = options.transport ?? globalThis.fetch;
  const apiKey = options.apiKey;
  if (typeof transport !== "function") throw new VoiceError("invalid_input");

  async function post(path: string, body: BodyInit, signal?: AbortSignal, json = false): Promise<Response> {
    if (signal?.aborted) throw new VoiceError("cancelled");
    try {
      const response = await transport(`${base}/${path}`, {
        method: "POST",
        headers: {
          authorization: `Bearer ${apiKey}`,
          ...(json ? { "content-type": "application/json" } : {}),
        },
        body,
        signal,
        redirect: "error",
        credentials: "omit",
      });
      if (signal?.aborted) throw new VoiceError("cancelled");
      if (!response.ok || response.redirected) {
        // Do not parse, include or log an error body (it can contain user content).
        void response.body?.cancel().catch(() => {});
        throw new VoiceError("provider_failure");
      }
      return response;
    } catch (error) {
      if (signal?.aborted) throw new VoiceError("cancelled");
      if (error instanceof VoiceError) throw error;
      throw new VoiceError("provider_failure");
    }
  }

  return {
    async transcribe(audio, signal): Promise<string> {
      // The service validates and copies before calling us; enforce again if used directly.
      const ext = Object.hasOwn(fileExtensions, audio?.mimeType) ? fileExtensions[audio.mimeType] : undefined;
      if (!ext || !(audio.bytes instanceof Uint8Array) || !audio.bytes.byteLength) throw new VoiceError("invalid_input");
      if (audio.bytes.byteLength > MAX_VOICE_AUDIO_BYTES) throw new VoiceError("limit_exceeded");
      const form = new FormData();
      form.set("model", transcriptionModel);
      form.set("file", new Blob([Uint8Array.from(audio.bytes)], { type: audio.mimeType }), `recording.${ext}`);
      const response = await post("audio/transcriptions", form, signal);
      if (contentType(response) !== "application/json") {
        void response.body?.cancel().catch(() => {});
        throw new VoiceError("malformed_response");
      }
      const raw = await readBounded(response, MAX_TRANSCRIPTION_RESPONSE_BYTES, signal);
      let parsed: unknown;
      try { parsed = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(raw)); }
      catch { throw new VoiceError("malformed_response"); }
      const text = parsed !== null && typeof parsed === "object" && !Array.isArray(parsed)
        ? (parsed as { text?: unknown }).text : undefined;
      if (typeof text !== "string" || !text.trim()) throw new VoiceError("malformed_response");
      if (text.length > MAX_TRANSCRIPT_CHARS) throw new VoiceError("limit_exceeded");
      return text;
    },
    async synthesize(text, signal): Promise<VoiceAudio> {
      if (typeof text !== "string" || !text.trim()) throw new VoiceError("invalid_input");
      if (text.length > 4_000) throw new VoiceError("limit_exceeded");
      const response = await post("audio/speech", JSON.stringify({ model: speechModel, voice, input: text, response_format: "mp3" }), signal, true);
      if (contentType(response) !== "audio/mpeg") {
        void response.body?.cancel().catch(() => {});
        throw new VoiceError("malformed_response");
      }
      return { bytes: await readBounded(response, MAX_VOICE_AUDIO_BYTES, signal), mimeType: "audio/mpeg" };
    },
  };
}
