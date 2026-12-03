import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { createCanvas } from "@napi-rs/canvas";
import { runAgent, type AgentModel } from "../../dist/agent.js";
import { main } from "../../dist/cli.js";
import { createCodingTools } from "../../dist/tools.js";

const bytes = createCanvas(1, 1).toBuffer("image/png");

test("CLI registers image generation only for openai-api when environment access is configured", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "dragons-image-cli-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const previous = process.env.OPENAI_API_KEY;
  process.env.OPENAI_API_KEY = "test-not-a-real-credential";
  try {
    const observed: string[][] = [];
    const model: AgentModel = { async respond(request) {
      observed.push(request.tools.map((tool) => tool.name));
      return { responseId: "done", text: "Ready", toolCalls: [] };
    } };
    for (const provider of ["openai-api", "local"] as const) {
      await main(["--provider", provider, "Inspect available tools"], {
        workingDirectory: root, configPath: join(root, "config.json"), model, write: () => {},
      });
    }
    assert.equal(observed[0]?.includes("generate_image"), true);
    assert.equal(observed[1]?.includes("generate_image"), false);
  } finally {
    if (previous === undefined) delete process.env.OPENAI_API_KEY;
    else process.env.OPENAI_API_KEY = previous;
  }
});

test("runtime WRITE approval gates opt-in image generator before provider invocation and presents attachment", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "dragons-image-tool-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  let invoked = 0;
  const tools = await createCodingTools(root, { imageGenerator: { generate: async () => { invoked++; return bytes; } } });
  const imageTool = tools.find((tool) => tool.name === "generate_image");
  assert.equal(imageTool?.operation, "WRITE");
  const makeModel = (): AgentModel => ({
    async respond(request) {
      return request.toolOutputs?.length
        ? { responseId: "done", text: "Ready", toolCalls: [] }
        : { responseId: "first", text: "", toolCalls: [{ callId: "image", name: "generate_image", arguments: JSON.stringify({ prompt: "A tree", filename: "tree.png" }) }] };
    },
  });
  const denied = await runAgent({ task: "Create a tree", model: makeModel(), tools, authorize: async () => false, workingDirectory: root });
  assert.equal(denied.finalText, "Ready");
  assert.equal(invoked, 0);
  await assert.rejects(readFile(join(root, "tree.png")));
  let attached = false;
  await runAgent({ task: "Create a tree", model: makeModel(), tools, authorize: async (request) => {
    assert.equal(request.operation, "WRITE"); assert.equal(request.name, "generate_image"); return true;
  }, workingDirectory: root, onEvent(event) {
    if (event.type === "tool_completed" && event.name === "generate_image") {
      assert.equal(event.result.ok, true);
      assert.equal(event.result.artifact?.path, "tree.png");
      attached = true;
    }
  } });
  assert.equal(invoked, 1);
  assert.equal(attached, true);
  assert.deepEqual(await readFile(join(root, "tree.png")), bytes);
});
