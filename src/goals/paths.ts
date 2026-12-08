import { relative, resolve } from "node:path";

/** Goal file names (goals step 2): goals/goals.md and goals/<use-case>_goals.md. No other imports. */
const GOAL_FILE = /^goals\/(goals|[a-z0-9][a-z0-9-]{0,63}_goals)\.md$/;

/** True for goals/goals.md and goals/<use-case>_goals.md, as a path in the project. */
export function isGoalFile(root: string, path: string): boolean {
  const rel = relative(root, resolve(root, path)).split("\\").join("/");
  return GOAL_FILE.test(rel);
}
