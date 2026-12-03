import { basename } from "node:path";
import { createAttachmentTool } from "./artifacts.js";
import { createImageArtifact, type ImageGenerator } from "./image-generation.js";
import type { AgentTool } from "./tools.js";

/** The runtime authorizes this WRITE tool before execute is invoked; never call it directly on model input. */
export function createImageGenerationTool(workspace: string, generator: ImageGenerator): AgentTool {
  const attachment = createAttachmentTool(workspace);
  return {
    name: "generate_image", operation: "WRITE", approvalMode: "per_call",
    description: "Generate one PNG using OpenAI Images (may incur API charges), save it as a NEW top-level workspace file, and offer a local attachment. Requires WRITE approval; never overwrites.",
    inputSchema: { type: "object", properties: { prompt: { type: "string" }, filename: { type: "string" } },
      required: ["prompt", "filename"], additionalProperties: false },
    async execute(input, options) {
      if (!input || typeof input !== "object" || Array.isArray(input) || Object.keys(input).length !== 2
        || typeof (input as { filename?: unknown }).filename !== "string"
        || typeof (input as { prompt?: unknown }).prompt !== "string") return { ok: false, output: "Invalid image generation request." };
      const { filename, prompt } = input as { filename: string; prompt: string };
      try {
        const result = await createImageArtifact({ workspace, filename, prompt, generator, signal: options?.signal,
          authorize: async () => true }); // runAgent has already granted this exact WRITE tool call.
        const attached = await attachment.execute({ path: basename(result.path) }, options);
        return { ok: true, output: `Generated ${filename} (${result.bytes} bytes).${attached.ok ? " Local attachment available." : ""}`,
          changedPaths: [filename], ...(attached.artifact ? { artifact: attached.artifact } : {}) };
      } catch (error) {
        return { ok: false, output: error instanceof Error ? error.message : "Image generation failed." };
      }
    },
  };
}
