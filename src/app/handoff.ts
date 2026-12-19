import type { AgentMode } from "../permissions/types.js";
import type { Asker, Offer } from "./offer.js";

/** The prompt that starts the build after the user accepts a plan (0.4). */
export const BUILD_PROMPT = "Carry out the plan above.";

export type PlanNext = "now" | "later" | "stay";

/**
 * After a plan-mode turn: build the plan? (0.4; in the core since goals step 2a, so every front end
 * asks it, ACP too.)
 *   now   → build mode, and the front end runs BUILD_PROMPT at once
 *   later → build mode; the user types the next task
 *   stay  → plan mode stays on (also the answer to a stop or to no answer)
 */
export const PLAN_BUILD_OFFER: Offer<PlanNext> = {
  id: "plan.build",
  title: "The plan is ready.",
  question: "Build this plan?",
  preview:
    "Build mode can change files and run commands, with the usual approvals and sandbox. To build it later, unattended, choose No and type /schedule.",
  choices: [
    { id: "now", label: "Yes, build it now" },
    { id: "later", label: "Switch to build mode; I will type the task" },
    { id: "stay", label: "No, keep planning" },
  ],
};

/** Ask PLAN_BUILD_OFFER, and switch to build mode for "now" and "later". */
export async function planHandoff(
  runtime: { setMode(mode: AgentMode): void },
  asker: Asker,
  signal: AbortSignal = new AbortController().signal,
): Promise<PlanNext> {
  const next = await asker.choose(PLAN_BUILD_OFFER, signal);
  if (next !== "stay") runtime.setMode("build");
  return next;
}
