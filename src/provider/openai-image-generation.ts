import OpenAI from "openai";
import { MAX_GENERATED_PNG_BYTES, type ImageGenerator } from "../image-generation.js";

const MAX_RESPONSE_BYTES = 12 * 1024 * 1024;
type Generate = (params: { model: "gpt-image-1"; prompt: string; n: 1; output_format: "png"; stream: false },
  options: { signal: AbortSignal }) => Promise<{ data?: Array<{ b64_json?: string; url?: string }> }>;
export interface OpenAIImageGeneratorOptions {
  /** Supplied by a trusted host; never included in artifact metadata or errors. */
  apiKey?: string;
  /** Trusted deterministic test injection; bypasses network and SDK construction. */
  generateImpl?: Generate;
}

async function boundedFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const response = await fetch(input, { ...init, redirect: "error" });
  const declared = response.headers.get("content-length");
  if (declared && (!/^\d+$/.test(declared) || Number(declared) > MAX_RESPONSE_BYTES)) {
    await response.body?.cancel();
    throw new Error("Image provider response too large.");
  }
  if (!response.body) return response;
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_RESPONSE_BYTES) throw new Error("Image provider response too large.");
      chunks.push(value);
    }
  } catch {
    await reader.cancel().catch(() => {});
    throw new Error("Image provider request failed.");
  } finally { reader.releaseLock(); }
  return new Response(Buffer.concat(chunks), { status: response.status, statusText: response.statusText, headers: response.headers });
}

/** Explicit opt-in OpenAI Images adapter. Never fetches response URLs or accepts a custom endpoint. */
export function createOpenAIImageGenerator(options: OpenAIImageGeneratorOptions = {}): ImageGenerator {
  const generate: Generate = options.generateImpl ?? (() => {
    const apiKey = options.apiKey ?? process.env.OPENAI_API_KEY?.trim();
    if (!apiKey) throw new Error("OpenAI image generation requires an API key.");
    const client = new OpenAI({ apiKey, baseURL: "https://api.openai.com/v1", maxRetries: 0, fetch: boundedFetch });
    return (params, request) => client.images.generate(params, request);
  })();
  return {
    async generate({ prompt, signal }): Promise<Uint8Array> {
      if (signal.aborted) throw new Error("Image generation cancelled.");
      try {
        const response = await generate({ model: "gpt-image-1", prompt, n: 1, output_format: "png", stream: false }, { signal });
        if (signal.aborted) throw new Error("Image generation cancelled.");
        if (response.data?.length !== 1 || response.data[0]?.url !== undefined) throw new Error("Invalid image response.");
        const encoded = response.data[0]?.b64_json;
        if (typeof encoded !== "string" || !encoded.length || encoded.length > Math.ceil(MAX_GENERATED_PNG_BYTES / 3) * 4 + 4 ||
          !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(encoded)) throw new Error("Invalid image response.");
        const bytes = Buffer.from(encoded, "base64");
        if (bytes.length > MAX_GENERATED_PNG_BYTES) throw new Error("Invalid image response.");
        return bytes;
      } catch {
        // SDK errors may contain Authorization headers or prompt text.
        throw new Error(signal.aborted ? "Image generation cancelled." : "OpenAI image generation failed.");
      }
    },
  };
}
