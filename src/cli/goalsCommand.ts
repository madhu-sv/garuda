import { homedir } from "node:os";
import { loadGoalFiles } from "../goals/goalFile.js";
import { globalProblems, readyCheck } from "../goals/ready.js";
import { loadSkills } from "../skills/load.js";
import type { Renderer } from "./renderer.js";

/**
 * `garuda goals [use-case]` (docs/lld/goals.md, step 1): the goals in `goals/`, each with the
 * readiness check's verdict; with a name, that goal's problems one per line. Reads only.
 */
export async function goalsCommand(
  root: string,
  name: string | undefined,
  renderer: Renderer,
  home: string = homedir(),
): Promise<number> {
  const files = await loadGoalFiles(root);
  if (files.useCases.length === 0) {
    renderer.info(
      files.global === undefined
        ? "No goals in this project. Goals go in goals/: an optional goals.md, and one <use-case>_goals.md per use case."
        : "goals/goals.md has no use cases yet. Add one: goals/<use-case>_goals.md.",
    );
    return 0;
  }
  const skills = await loadSkills({ home, root, builtins: [] }).catch(() => undefined);
  const skillNames = skills?.skills.map((s) => s.name);
  const shared = globalProblems(
    files.global,
    files.useCases.map((u) => u.name),
  );
  const picked =
    name === undefined ? files.useCases : files.useCases.filter((u) => u.name === name);
  if (picked.length === 0) {
    renderer.error(`There is no goal "${name}" (goals/${name}_goals.md).`);
    return 1;
  }
  let allReady = shared.length === 0;
  const lines: string[] = [];
  if (name === undefined) {
    lines.push(`Goals (goals/), ${picked.length} use case(s):`);
    for (const p of shared) lines.push(`  ✗ ${p}`);
  }
  for (const useCase of picked) {
    const { goal, problems } = readyCheck(useCase, files.global, skillNames);
    const all = name === undefined ? problems : [...shared, ...problems];
    if (all.length > 0) allReady = false;
    lines.push(
      `${all.length === 0 ? "✓" : "✗"} ${useCase.name}: ${goal.title} · ${all.length === 0 ? "ready" : `${all.length} problem(s)`}`,
    );
    if (name !== undefined || all.length <= 3) for (const p of all) lines.push(`    ${p}`);
    else lines.push(`    ${all[0]}`, `    … garuda goals ${useCase.name} lists all ${all.length}.`);
  }
  for (const f of files.ignored) {
    lines.push(`  (goals/${f} is not a goal: name use cases <use-case>_goals.md, a-z, 0-9 and -)`);
  }
  renderer.info(lines.join("\n"));
  return allReady ? 0 : 1;
}
