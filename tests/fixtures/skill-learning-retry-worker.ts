import { join } from "node:path";
import { createSessionStore } from "../../dist/session-store.js";
import { createSkillLearningService } from "../../dist/skill-learning.js";

const [root, sessionId, time] = process.argv.slice(2);
if (!root || !sessionId || !time) throw new Error("Missing isolated fixture arguments.");
const service = createSkillLearningService({ profileDirectory: join(root, "profile"), workspaceDirectory: root,
  inventory: async () => [], clock: () => Number(time) });
try {
  const result = await service.retrySession(createSessionStore(join(root, "sessions"), { providerIds: ["fixture"] }), sessionId);
  process.stdout.write(JSON.stringify(result));
} finally { await service.close(); }
