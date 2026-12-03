import { SKILL_LEARNING_MAX_ENTRIES, SkillLearningContractError } from "./skill-learning-contracts.js";
import type { SkillLearningInventoryItem } from "./skill-learning.js";
import { listProjectSkills, listSkills, SkillDirectoryLimitError } from "./skills.js";

/** Trusted local inventory; learning receives revision identifiers, never document bodies or paths. */
export async function listSkillLearningInventory(skillsDirectory: string, workspace: string): Promise<SkillLearningInventoryItem[]> {
  try {
    const [user, project] = await Promise.all([
      listSkills(skillsDirectory, { maximumSkills: SKILL_LEARNING_MAX_ENTRIES, maximumEntries: 1024 }),
      listProjectSkills(workspace),
    ]);
    if (user.length + project.length > SKILL_LEARNING_MAX_ENTRIES) throw new SkillLearningContractError("CAPACITY");
    return [...user, ...project].map(({ scope, id, digest }) => ({ scope, id, digest }));
  } catch (error) {
    if (error instanceof SkillDirectoryLimitError) throw new SkillLearningContractError("CAPACITY");
    throw error;
  }
}
