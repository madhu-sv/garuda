import { loadGoalFiles } from "./goalFile.js";
import { globalProblems, readyCheck } from "./ready.js";

export { isGoalFile } from "./paths.js";

/**
 * SuperAgent mode (docs/lld/goals.md, step 2): the goal-ready interview, written for Garuda. The
 * same text ships as `skills/goal-ready/SKILL.md` in the Agent Skills format, so other agents can
 * use it; a test checks that the file and this text match.
 */

export const GOAL_READY_DESCRIPTION =
  "Interview the user, one question at a time, until goal files in goals/ are ready to run: an outcome, examples, what must not break with a check for each risk, limits and a budget.";

export const GOAL_READY_RULES = `# The goal-ready interview

You turn a request into goal files that are ready to run. You do not write code.

## The files

- \`goals/goals.md\` (optional): what holds for every use case. Its front matter may set
  \`write_scope\`, \`network\`, \`budget\`, \`checks\` and \`order\` (the use cases, in the order to run).
- \`goals/<use-case>_goals.md\`: one goal. The name is a-z, 0-9 and hyphens.
- Front matter is TOML between \`+++\` lines: \`title\`, \`write_scope\`, \`network\`,
  \`budget = { minutes = …, cost_usd = …, rounds = … }\`, \`[[checks]]\` with \`id\` and \`run\`
  (\`required = false\` for an optional one), \`[[skills]]\` with \`name\` and \`reason\`.
- Sections: \`## Outcome\`, \`## Examples\`, \`## What must not break\`, \`## Limits\`,
  \`## Open questions\`.
- Each risk under "What must not break" is a bullet that names a check by its id, for example
  Check: \`unit\`, or says why it has none: No check: <why>. When the change touches nothing
  that exists, write \`None: <why>\` instead of a list.

## The rules

1. Read before you ask: AGENTS.md, the build and test commands, the layout, the tests near the
   change. Never ask what the repository answers.
2. Ask one question per answer, never more. Give a proposed answer and say how to accept it:
   "Reply y to accept, or give your own."
3. Ask in this order, and only what is still open: the outcome; an example; what must not break;
   the checks; the limits; the budget.
4. For what must not break, go through four kinds: state that lasts between calls, existing data,
   identity (equal is not the same), and ownership (who holds or frees a thing). Ask only about a
   kind the change can touch, and say in one line why you skip the others.
5. When the request needs more than one branch to review, propose the use cases first, then
   interview them one at a time.
6. Write the files as soon as you know enough, and improve them as answers come. After each write,
   read the readiness check that comes back with the result. Stop asking when it finds no
   problems, never after a fixed number of questions.
7. Never write code, never schedule a goal, and never say that a goal is approved, queued or
   running. When every goal is ready, list the files and stop.
`;

/** The SKILL.md text: front matter, then the rules. */
export function goalReadySkillFile(): string {
  return `---\nname: goal-ready\ndescription: ${JSON.stringify(GOAL_READY_DESCRIPTION)}\n---\n\n${GOAL_READY_RULES}`;
}

/** The first words of the mode's note: how a conversation shows that a turn was in this mode. */
export const GOALS_NOTE_MARK = "SuperAgent mode is on.";

/** The note for each turn in SuperAgent mode: what the mode allows, the rules, the goals now. */
export function goalsNote(status: string, scheduleFact: string): string {
  return [
    `${GOALS_NOTE_MARK} You may write only goal files: goals/goals.md and goals/<use-case>_goals.md, and each write asks the user. Every other write is blocked, and bash runs in a sandbox that cannot write the project.`,
    GOAL_READY_RULES,
    `## The goals now\n\n${status}`,
    scheduleFact,
  ].join("\n\n");
}

/** The readiness of every goal in goals/, in words: the same check as `garuda goals`. */
export async function goalStatus(root: string, skillNames?: readonly string[]): Promise<string> {
  const files = await loadGoalFiles(root);
  if (files.useCases.length === 0) {
    return files.global === undefined
      ? "There are no goal files yet."
      : "goals/goals.md exists; there is no use case yet.";
  }
  const lines: string[] = [];
  for (const p of globalProblems(
    files.global,
    files.useCases.map((u) => u.name),
  )) {
    lines.push(`- ${p}`);
  }
  for (const useCase of files.useCases) {
    const { problems } = readyCheck(useCase, files.global, skillNames);
    if (problems.length === 0) lines.push(`- ${useCase.name}: ready`);
    else {
      lines.push(`- ${useCase.name}: ${problems.length} problem(s)`);
      for (const p of problems) lines.push(`  - ${p}`);
    }
  }
  return lines.join("\n");
}
