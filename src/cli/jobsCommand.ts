import { createInterface } from "node:readline/promises";
import { jobStateLine, jobStatusText, retryJob, stopJob } from "../jobs/control.js";
import {
  approveLimits,
  changedLimits,
  JOBS_DIR,
  type Job,
  listJobs,
  loadJob,
  saveJob,
} from "../jobs/job.js";
import type { Renderer } from "./renderer.js";

/**
 * `garuda jobs [status|stop|retry <id>]` (wishlist P0 1): job control from the shell, with no hand
 * edit of a job's JSON. `garuda jobs recover <id>` runs through the job runner (index.ts).
 */
export async function jobsCommand(
  root: string,
  action: string | undefined,
  id: string | undefined,
  renderer: Renderer,
  /** For `approve`: asks the person; true = yes. Default: a y/N line on the terminal. */
  ask: (question: string) => Promise<boolean> = terminalYesNo,
): Promise<number> {
  try {
    if (action === undefined) {
      const jobs = await listJobs(root);
      if (jobs.length === 0) {
        renderer.info("No jobs in this project. Make a plan (/plan), then /schedule.");
        return 0;
      }
      renderer.info(
        [
          `Jobs (${JOBS_DIR}), newest first:`,
          ...jobs.map((j) => `  ${j.id}  ${jobStateLine(j)}  ${j.title}`),
          "Details: garuda jobs status <id>.",
        ].join("\n"),
      );
      return 0;
    }
    if (id === undefined) {
      renderer.error(`garuda jobs ${action} <job-id>`);
      return 1;
    }
    switch (action) {
      case "status":
        renderer.info(jobStatusText(await loadJob(root, id)));
        return 0;
      case "stop":
        renderer.info(await stopJob(root, id));
        return 0;
      case "retry":
        renderer.info(await retryJob(root, id));
        return 0;
      case "approve":
        return await approve(root, id, renderer, ask);
      default:
        renderer.error(
          `"${action}" is not a job action. Use status, stop, retry, recover or approve.`,
        );
        return 1;
    }
  } catch (error) {
    renderer.error((error as Error).message);
    return 1;
  }
}

/** The job's limits as a person reads them (wishlist P0 2). */
export function limitsText(job: Job): string {
  return [
    `Approved calls beyond the sandbox: ${job.allow.length === 0 ? "none" : job.allow.join(", ")}`,
    job.writeScope !== undefined
      ? `Write scope: ${job.writeScope.length === 0 ? "nothing in the worktree" : job.writeScope.join(", ")}`
      : "Write scope: anywhere in the worktree",
    `Network: ${job.network === undefined || job.network.length === 0 ? "none" : job.network.join(", ")}`,
    `Copies of: ${job.links.length === 0 ? "nothing" : job.links.join(", ")}`,
    `Test command: ${job.test ?? "none"}`,
    `Steps: up to ${job.maxSteps}`,
  ].join("\n");
}

/** `garuda jobs approve <id>` (P0 2): show the limits as they are now, and record an approval. */
async function approve(
  root: string,
  id: string,
  renderer: Renderer,
  ask: (question: string) => Promise<boolean>,
): Promise<number> {
  const job = await loadJob(root, id);
  if (job.status === "running") {
    renderer.error(`Job ${id} is running. Approve it when it has stopped.`);
    return 1;
  }
  const changed = changedLimits(job);
  renderer.info(
    [
      `Job ${id}: ${job.title}`,
      changed === undefined
        ? "No approval is recorded yet."
        : changed.length === 0
          ? "These limits are approved already."
          : `Changed since the approval: ${changed.join(", ")}.`,
      "",
      limitsText(job),
    ].join("\n"),
  );
  if (changed !== undefined && changed.length === 0) return 0;
  if (job.writeScope === undefined) job.writeAnywhere = true;
  if (!(await ask(`Approve these limits for job ${id}?`))) {
    renderer.info("Not approved. The job does not run until its limits are approved.");
    return 1;
  }
  approveLimits(job);
  await saveJob(job);
  renderer.info(`Approved. Run it: garuda run ${id}`);
  return 0;
}

async function terminalYesNo(question: string): Promise<boolean> {
  if (process.stdin.isTTY !== true) {
    throw new Error("garuda jobs approve needs a terminal: it asks you to confirm.");
  }
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  try {
    return /^y(es)?$/i.test((await rl.question(`${question} [y/N] `)).trim());
  } finally {
    rl.close();
  }
}
