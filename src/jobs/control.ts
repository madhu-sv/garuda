import { hostname } from "node:os";
import { claimState, pidAlive, readClaim } from "./claim.js";
import { type Job, lastPhase, loadJob, saveJob } from "./job.js";

/**
 * Job control (wishlist P0 1, docs/lld/jobs-p0.md): the state a person sees, and stop and retry.
 * None of it needs a hand edit of the job's JSON.
 */

/**
 * The state shown to a person. "running" with no live claim is "interrupted": Garuda stopped
 * during the run (a crash, a kill, a closed laptop). It is not a status in the file.
 */
export function shownStatus(job: Job, alive = pidAlive): string {
  if (job.status !== "running") return job.status;
  const claim = claimState(job.root, job.id, alive);
  if (claim === "held") return "running";
  if (claim === "elsewhere")
    return `running on ${readClaim(job.root, job.id)?.host ?? "another host"}`;
  return "interrupted";
}

/** The next step for a person, from the job's state. */
export function nextStep(job: Job, alive = pidAlive): string {
  const shown = shownStatus(job, alive);
  if (shown === "scheduled") return `Run it: garuda run ${job.id}`;
  if (shown === "running") return `Stop it: garuda jobs stop ${job.id}`;
  if (shown === "interrupted") {
    return `Finish it: garuda jobs recover ${job.id}. Run it again: garuda jobs retry ${job.id}.`;
  }
  if (shown === "failed" || shown === "stopped") {
    const unfinished =
      (job.phases?.length ?? 0) > 0 && !job.phases?.some((p) => p.name === "reported");
    return unfinished
      ? `Finish it: garuda jobs recover ${job.id}. Run it again: garuda jobs retry ${job.id}.`
      : `Run it again: garuda jobs retry ${job.id}`;
  }
  if (shown.startsWith("running on ")) return "Stop or recover it on that machine.";
  return `Review the branch ${job.branch}.`;
}

/** One job, as text: its state, its claim, its phases and the next step. */
export function jobStatusText(job: Job, alive = pidAlive): string {
  const claim = readClaim(job.root, job.id);
  const lines = [
    `Job ${job.id}: ${job.title}`,
    `Status: ${shownStatus(job, alive)}`,
    `Branch: ${job.branch} · worktree: ${job.worktree}`,
  ];
  if (claim !== undefined) {
    const where = claim.host === hostname() ? "" : ` on ${claim.host}`;
    lines.push(`Claim: pid ${claim.pid}${where}, since ${claim.startedAt}`);
  }
  if (job.phases === undefined || job.phases.length === 0) {
    lines.push("Phases: none recorded.");
  } else {
    lines.push("Phases:");
    for (const p of job.phases) {
      lines.push(`  ✓ ${p.name}  ${p.endedAt}${p.detail === undefined ? "" : `  ${p.detail}`}`);
    }
  }
  if (job.error !== undefined) lines.push(`Error: ${job.error}`);
  const verdict = job.result?.proof?.verdict;
  if (verdict !== undefined) {
    lines.push(`Verdict: ${verdict === "ready" ? "ready to merge" : "needs a look"}`);
  }
  lines.push(`Next: ${nextStep(job, alive)}`);
  return lines.join("\n");
}

/** A short line for a list: the state and the last finished phase. */
export function jobStateLine(job: Job, alive = pidAlive): string {
  const shown = shownStatus(job, alive);
  const last = lastPhase(job);
  return last === undefined || shown === "scheduled" ? shown : `${shown} (after ${last.name})`;
}

/**
 * Stop a running job: SIGTERM to the runner's process on this host. The runner then stops its turn,
 * commits what it has, and records "stopped". Returns a line for the person.
 */
export async function stopJob(
  root: string,
  id: string,
  kill: (pid: number) => void = (pid) => process.kill(pid, "SIGTERM"),
  alive = pidAlive,
): Promise<string> {
  const job = await loadJob(root, id);
  const claim = readClaim(root, id);
  const state = claimState(root, id, alive);
  if (state === "elsewhere") {
    return `Job ${id} runs on ${claim?.host ?? "another host"}. Stop it there.`;
  }
  if (state !== "held" || claim === undefined) {
    return job.status === "running"
      ? `Job ${id} is not running: it was interrupted. ${nextStep(job, alive)}`
      : `Job ${id} is not running (${job.status}).`;
  }
  kill(claim.pid);
  return `Sent a stop to job ${id} (pid ${claim.pid}). It commits what it has and records "stopped".`;
}

/**
 * Retry a job that ended failed or stopped, or was interrupted: back to "scheduled". The branch
 * keeps its commits, and the next run starts its turn from the branch. Returns a line.
 */
export async function retryJob(root: string, id: string, alive = pidAlive): Promise<string> {
  const job = await loadJob(root, id);
  const shown = shownStatus(job, alive);
  if (shown === "scheduled") return `Job ${id} is scheduled already. Run it: garuda run ${id}`;
  if (shown === "running" || shown.startsWith("running on ")) {
    return `Job ${id} is running. Stop it first: garuda jobs stop ${id}`;
  }
  if (shown === "done") {
    return `Job ${id} is done. Its branch is ${job.branch}; schedule a new job for more work.`;
  }
  job.status = "scheduled";
  delete job.phases;
  delete job.testsBefore;
  delete job.result;
  delete job.error;
  delete job.startedAt;
  delete job.endedAt;
  await saveJob(job);
  return `Job ${id} is scheduled again. Its branch ${job.branch} keeps its commits. Run it: garuda run ${id}`;
}
