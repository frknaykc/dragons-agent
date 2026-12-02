import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { disposeConfiguredBrowserTools } from "../../dist/configured-browser-tools.js";
import { createCodingTools } from "../../dist/tools.js";

const browser = {
  image: `dragons-browser@sha256:${"a".repeat(64)}`,
  allowedOrigins: ["https://example.com"],
};

test("configured browser tools are opt-in, per-call EXECUTE, and disposed across copied tool lists", async () => {
  const workspace = await mkdtemp(join(tmpdir(), "dragons-browser-tools-"));
  try {
    const defaultTools = await createCodingTools(workspace);
    assert.equal(defaultTools.some((tool) => tool.name === "browser_navigate"), false);
    const tools = await createCodingTools(workspace, { browser });
    const names = ["browser_navigate", "browser_read", "browser_click", "browser_fill", "browser_screenshot"];
    for (const name of names) {
      const tool = tools.find((entry) => entry.name === name);
      assert.ok(tool, name);
      assert.equal(tool.operation, "EXECUTE");
      assert.equal(tool.approvalMode, "per_call");
    }
    const navigate = tools.find((tool) => tool.name === "browser_navigate")!;
    const cancelled = new AbortController();
    cancelled.abort();
    assert.equal((await navigate.execute({ url: "https://example.com" }, { signal: cancelled.signal })).ok, false);
    await disposeConfiguredBrowserTools([...tools]);
    assert.deepEqual(await navigate.execute({ url: "https://example.com" }), { ok: false, output: "Browser session unavailable." });
    await disposeConfiguredBrowserTools(tools);
  } finally {
    await rm(workspace, { recursive: true, force: true });
  }
});
