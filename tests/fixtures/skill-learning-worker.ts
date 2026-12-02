import { createSkillLearningService } from "../../dist/skill-learning.js";

const [profileDirectory, workspaceDirectory, action] = process.argv.slice(2);
if (!profileDirectory || !workspaceDirectory) throw new Error("Missing isolated test fixture directories.");
const item = { scope: "USER" as const, id: "notes", digest: "a".repeat(64) };
const service = createSkillLearningService({ profileDirectory, workspaceDirectory, inventory: async () => [item] });
try {
  if (action === "record") {
    const admitted = await service.admitRun();
    process.send?.(admitted ? await service.recordCommitted(admitted.issueCommitted([item])) : { status: "off" });
  } else {
    const read = await service.request({ action: "status" });
    process.send?.(read.ok ? await service.request({ action, expected: read.status.pin, confirmed: true }) : read);
  }
} finally { await service.close(); }
