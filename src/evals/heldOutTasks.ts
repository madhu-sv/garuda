import { HELD_OUT_V3_TASKS } from "./heldOutTasks3.js";
import { HELD_OUT_V3B_TASKS } from "./heldOutTasks3b.js";
import type { EvalTask } from "./types.js";

/**
 * The held-out set (0.17, T11c; docs/lld/eval-evidence.md): tasks that are never in the default
 * run (`--split heldout` or `all` selects them). The tuning loop (T11d) never shows the proposer
 * anything from them.
 *
 * This is the third held-out set (2026-11-30), 10 tasks. The second set reached its ceiling
 * (Haiku 5.5: 30 of 30) and is now the `advanced` dev suite (advancedTasks.ts). The third set
 * takes its difficulty from where the pilots showed Haiku 5.5 fails: a bug report names one
 * instance, the same fault is in places it does not name, and the README decides the edge cases.
 * In its last pilot, Haiku 5.5 passed 25 of 50 runs.
 *
 * Changing a task changes its hash (report.ts): HELD_OUT_HASHES in the tests must change with it,
 * on purpose, and a tuning result seen before the change is invalid.
 */
export const HELD_OUT_TASKS: readonly EvalTask[] = [...HELD_OUT_V3_TASKS, ...HELD_OUT_V3B_TASKS];
