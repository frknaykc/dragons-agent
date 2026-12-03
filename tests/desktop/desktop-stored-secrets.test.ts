import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { validDesktopBotInput } from "../../dist/desktop/bot-service.js";
import { createDesktopCronService } from "../../dist/desktop/cron-service.js";
import { cronWorkspaceDirectory } from "../../dist/cron-store.js";

// Synthetic format probes only, never functional credentials.
const samples = ["ghp_" + "x".repeat(36), "github_pat_" + "x".repeat(70),
  "-----BEGIN PRIVATE KEY-----\nsynthetic-private-material\n-----END PRIVATE KEY-----",
  "-----BEGIN RSA PRIVATE KEY-----\nsynthetic-unclosed-material"];
const definition = { name: "Reviewer", description: "Review changes", category: "Coding" as const,
  provider: "fixture", model: "fixture", instructions: "Inspect changes.", skills: [] };

test("bot validation rejects credential formats in every persisted text field", () => {
  for (const sample of samples) {
    for (const field of ["name", "description", "provider", "model", "instructions"] as const) {
      assert.equal(validDesktopBotInput({ ...definition, [field]: sample }), false, field);
    }
  }
  assert.equal(validDesktopBotInput(definition), true);
});

test("cron redacts report and failure formats before history persistence and IPC, including restart", async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), "dragons-history-secrets-")));
  const workspace = join(root, "workspace");
  await mkdir(workspace);
  const options = { profileCronRoot: join(root, "cron"), workingDirectory: workspace, skillsDirectory: join(root, "skills"),
    now: () => new Date("2027-01-01T00:00:00.000Z") };
  let failure = false;
  const content = samples.join("\n");
  const createModel = () => ({ async respond() {
    if (failure) throw new Error(content);
    return { responseId: "fixture", text: content, toolCalls: [] };
  } });
  let service = await createDesktopCronService({ ...options, createModel });
  try {
    await service.command({ action: "add", expression: "0 * * * *", prompt: "Read status" });
    const id = (await service.list())[0]!.id;
    await service.command({ action: "trigger", id });
    failure = true;
    await service.command({ action: "trigger", id }).catch(() => undefined);
    const check = (text: string): void => {
      assert.doesNotMatch(text, /ghp_|github_pat_|synthetic-private-material|synthetic-unclosed-material|BEGIN.*PRIVATE KEY/);
      assert.match(text, /REDACTED/);
    };
    const detail = await service.detail(id);
    assert.deepEqual(detail?.recentRuns?.map((run) => run.status), ["failed", "succeeded"]);
    check(JSON.stringify(detail));
    check(JSON.stringify(await service.list({ includeHistory: true })));
    check(await readFile(join(cronWorkspaceDirectory(options.profileCronRoot, workspace), "desktop-history.json"), "utf8"));
    await service.close();
    service = await createDesktopCronService({ ...options, createModel });
    check(JSON.stringify(await service.detail(id)));
  } finally { await service.close(); await rm(root, { recursive: true, force: true }); }
});
