import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { Runtime } from "../app/runtime.js";
import { type BudgetLimit, budgetStopReason } from "../jobs/budget.js";
import { type Claim, claimJob, holderText } from "../jobs/claim.js";
import { git as gitCommand, hostCommand, JobGitError } from "../jobs/git.js";
import {
  type CheckResult,
  changedLimits,
  JOBS_DIR,
  type Job,
  type JobResult,
  jobChecks,
  lastPhase,
  loadJob,
  phaseOf,
  recordPhase,
  saveJob,
} from "../jobs/job.js";
import { type AgentEnv, defaultAgentEnv, removeAgent } from "../jobs/launchd.js";
import {
  decideVerdict,
  parseReview,
  reviewerSystem,
  reviewPrompt,
  riskFlags,
  stackOf,
  type TestRun,
  testSummary,
  verdictText,
} from "../jobs/proof.js";
import { jobReport } from "../jobs/text.js";
import {
  type CloneFolder,
  cleanArgs,
  cloneFolder,
  commitJob,
  jobChanges,
  outsideScope,
  prepareWorktree,
} from "../jobs/worktree.js";
import { TrustStore } from "../mcp/trust.js";
import type { DeadlineClient } from "../model/deadline.js";
import { totalTokens } from "../model/pricing.js";
import { gateProjectSettings } from "../permissions/projectSettings.js";
import { parseRule } from "../permissions/rules.js";
import { loadSettings, type Settings } from "../permissions/settings.js";
import { prepareWriteScope } from "../permissions/writeScope.js";
import { createExecutor } from "../sandbox/index.js";
import type { Executor } from "../sandbox/types.js";
import { isCostIncomplete } from "../session/session.js";
import { notificationBytes, pickChannel } from "./notify.js";
import type { Renderer } from "./renderer.js";
import type { TurnOutcome } from "./turn.js";

/**
 * `garuda run <job> [--at HH:MM]` (0.7): run a scheduled job with nobody at the keyboard. The CLI
 * builds the runtime as for `-p`, in the job's worktree, with the job's approval list and an
 * engine that denies instead of asking; this module prepares the run and writes the result.
 */

export interface PreparedJob {
  job: Job;
  /** The worktree: the runtime's root. */
  root: string;
  settings: Settings;
  denied: { tool: string; target: string }[];
  startedAt: number;
  /** With the Batch API: the client that counts batch and normal requests (0.7). */
  deadline?: DeadlineClient;
  /** Proof of work (0.11): the tests at the job's base, before the turn. */
  testsBefore?: TestRun;
  /** P0 1: this runner's claim on the job; released at the end and on exit. */
  claim?: Claim;
  /**
   * P0 1: a recovery. "resume": the change ended before the crash, so no new turn. "keep": the
   * change did not end; commit what the worktree holds, with a STOP flag. "again": the worktree
   * went back to the branch, and the turn runs again.
   */
  recover?: RecoverMode;
  /** P0 4: the budget's state in this run. */
  budget?: JobBudgetState;
}

export type RecoverMode = "resume" | "keep" | "again";

/** P0 4: what the runner knows about the job's budget while it runs. */
export interface JobBudgetState {
  /** The limit that stopped the job, once one did. */
  stop?: BudgetLimit;
  /** The model has no price, so a cost limit cannot be kept. */
  unpriced?: boolean;
}

/** What `garuda jobs recover` asks for: keep, again, or (absent) resume only. */
export type RecoverChoice = "keep" | "again" | undefined;

/** True when a recovery skips the turn: the change ended before, or "keep" takes what is there. */
export function skipsTurn(prepared: PreparedJob): boolean {
  return prepared.recover === "resume" || prepared.recover === "keep";
}

/** Most time for one test run of a job (0.11). */
export const JOB_TEST_TIMEOUT_MS = 10 * 60_000;

/**
 * Proof of work (0.11): run the job's tests at its base, before the turn, in the sandbox. The
 * worktree then goes back to the base (test output files must not reach the job's commit).
 */
export async function testsBefore(
  prepared: PreparedJob,
  runtime: Runtime,
  renderer: Renderer,
  git: Executor = createExecutor("host").executor,
): Promise<void> {
  const { job } = prepared;
  if (job.test === undefined) {
    await otherChecksBefore(job, runtime, renderer);
    await resetWorktree(git, job);
    await recordPhase(job, "tests-before", "no test command");
    return;
  }
  renderer.info(`Tests before the job: ${job.test}`);
  prepared.testsBefore = await runtime.runCheck(
    job.test,
    JOB_TEST_TIMEOUT_MS,
    new AbortController().signal,
  );
  renderer.info(`Tests before the job: ${testSummary(prepared.testsBefore)}`);
  await otherChecksBefore(job, runtime, renderer);
  await resetWorktree(git, job);
  job.testsBefore = prepared.testsBefore;
  await recordPhase(job, "tests-before", testSummary(prepared.testsBefore));
}

/** P0 3: the checks other than the test command, at the base: a record for the report. */
async function otherChecksBefore(job: Job, runtime: Runtime, renderer: Renderer): Promise<void> {
  const others = jobChecks(job).filter((c) => c.run !== job.test);
  if (others.length === 0) return;
  const runs: Record<string, TestRun> = {};
  for (const check of others) {
    runs[check.id] = await runtime.runCheck(
      check.run,
      JOB_TEST_TIMEOUT_MS,
      new AbortController().signal,
    );
    renderer.info(`Check "${check.id}" before the job: ${testSummary(runs[check.id])}`);
  }
  job.checksBefore = runs;
}

/** Put the worktree back at its branch head: no changes, no new files; the links stay. */
async function resetWorktree(git: Executor, job: Job): Promise<void> {
  await gitCommand(git, job.worktree, ["checkout", "--", "."], { check: false });
  // Keep the links (node_modules, venvs): a symlink is not a folder, so .gitignore's
  // "node_modules/" does not protect it from clean.
  await gitCommand(git, job.worktree, cleanArgs(job.links), { check: false });
}

/** After the commit (0.11): the tests again, the risk flags, the review and the verdict. */
async function proveJob(
  prepared: PreparedJob,
  result: JobResult,
  runtime: Runtime,
  renderer: Renderer,
  git: Executor,
): Promise<NonNullable<JobResult["proof"]>> {
  const { job } = prepared;
  const signal = new AbortController().signal;
  let after: TestRun | undefined;
  if (job.test !== undefined) {
    after = await runtime.runCheck(job.test, JOB_TEST_TIMEOUT_MS, signal);
    renderer.info(`Tests after the job: ${testSummary(after)}`);
  }
  const before = prepared.testsBefore ?? job.testsBefore;
  const flags = riskFlags({
    result,
    ...(job.test === undefined ? {} : { test: job.test }),
    ...(before === undefined ? {} : { before }),
    ...(after === undefined ? {} : { after }),
  });
  if (result.commit === undefined) flags.push({ level: "look", text: "No file changed." });
  if (prepared.recover === "keep") {
    flags.push({
      level: "stop",
      text: "The change did not finish: Garuda stopped during the turn, and recovery kept what the worktree held.",
    });
  }
  // P0 3: every check after the commit, under the job's limits, on the commit the report names.
  const checks: CheckResult[] = [];
  for (const check of jobChecks(job)) {
    if (check.run === job.test) {
      checks.push({
        ...check,
        ...(before === undefined ? {} : { before }),
        ...(after === undefined ? {} : { after }),
      });
      continue;
    }
    const run = await runtime.runCheck(check.run, JOB_TEST_TIMEOUT_MS, signal);
    renderer.info(`Check "${check.id}" after the job: ${testSummary(run)}`);
    const was = job.checksBefore?.[check.id];
    checks.push({ ...check, ...(was === undefined ? {} : { before: was }), after: run });
  }
  const checkedCommit = await branchHead(git, job);
  const proof: NonNullable<JobResult["proof"]> = {
    verdict: "needs-look",
    ...(before === undefined ? {} : { before }),
    ...(after === undefined ? {} : { after }),
    flags,
    ...(checks.length === 0 ? {} : { checks }),
    ...(checkedCommit === undefined ? {} : { checkedCommit }),
  };
  if (job.review !== false && result.commit !== undefined) {
    renderer.info("Reviewing the diff (a principal engineer's review)…");
    const unreportedBefore = runtime.session?.unreportedTokens ?? 0;
    try {
      const diff = (
        await gitCommand(git, job.root, ["diff", "--no-renames", job.base, job.branch], {
          check: false,
        })
      ).stdout;
      if (job.reviewModel !== undefined) proof.reviewModel = job.reviewModel;
      const answer = await runtime.askModel(
        reviewerSystem(stackOf(result.files, runtime.profiles)),
        reviewPrompt({
          prompt: job.prompt,
          files: result.files,
          ...(job.test === undefined ? {} : { test: job.test }),
          ...(before === undefined ? {} : { before }),
          ...(after === undefined ? {} : { after }),
          flags,
          diff,
        }),
        signal,
        job.reviewModel,
      );
      const parsed = parseReview(answer.text);
      proof.review = {
        ...parsed,
        ...(answer.costUsd === undefined ? {} : { costUsd: answer.costUsd }),
      };
    } catch (error) {
      proof.reviewError = (error as Error).message;
    }
    // Review attempts with no reported usage (review of 3a9f51b): the review cost is a minimum.
    if ((runtime.session?.unreportedTokens ?? 0) > unreportedBefore)
      proof.reviewCostIncomplete = true;
  }
  settleVerdict(proof, result, job, false);
  return proof;
}

/** P0 3: decide the verdict from the checks, the flags and the review, and keep what is open. */
function settleVerdict(
  proof: NonNullable<JobResult["proof"]>,
  result: JobResult,
  job: Job,
  moved: boolean,
): void {
  const decided = decideVerdict({
    ...(result.stopReason === "done" ? {} : { stopped: result.stopReason }),
    flags: proof.flags,
    checks: proof.checks ?? [],
    ...(job.test === undefined ? {} : { test: job.test }),
    review: proof.review?.verdict,
    reviewFailed: proof.reviewError !== undefined,
    moved,
  });
  proof.verdict = decided.verdict;
  if (decided.open.length > 0) proof.open = decided.open;
  else delete proof.open;
}

/** The job branch's head commit, or undefined when git cannot say. */
async function branchHead(git: Executor, job: Job): Promise<string | undefined> {
  const head = await gitCommand(git, job.root, ["rev-parse", "--verify", "--quiet", job.branch], {
    check: false,
  });
  const out = head.stdout.trim();
  return head.exitCode === 0 && out !== "" ? out : undefined;
}

/** Load the job, wait for --at, make its worktree, and build its settings. A number = exit code. */
export async function prepareJob(
  mainRoot: string,
  id: string,
  at: string | undefined,
  renderer: Renderer,
  git: Executor = createExecutor("host").executor,
  launchd: LaunchdRun = {},
  /** Where approvals of project settings are pinned (~). Absent: none, so loosening parts stay off. */
  trustHome?: string,
  /** P0 1: `garuda jobs recover`: present for a recovery, with the user's choice. */
  recovery?: { choice: RecoverChoice },
  /** P0 2, for tests: how a folder is cloned. */
  clone: CloneFolder = cloneFolder,
): Promise<PreparedJob | number> {
  const prepared = await prepare(mainRoot, id, at, renderer, git, trustHome, recovery, clone);
  // A start from the agent that does not run (done, running, broken): the agent goes anyway.
  if (typeof prepared === "number" && launchd.fromLaunchd === true) {
    const job = await loadJob(mainRoot, id).catch(() => undefined);
    if (job !== undefined) await removeAgent(git, job, launchd.env ?? defaultAgentEnv());
  }
  return prepared;
}

/** `garuda run --from-launchd` (0.7): the agent started this run; it removes the agent at the end. */
export interface LaunchdRun {
  fromLaunchd?: boolean;
  env?: AgentEnv;
}

async function prepare(
  mainRoot: string,
  id: string,
  at: string | undefined,
  renderer: Renderer,
  git: Executor,
  trustHome: string | undefined,
  recovery: { choice: RecoverChoice } | undefined,
  clone: CloneFolder,
): Promise<PreparedJob | number> {
  let job: Job;
  try {
    job = await loadJob(mainRoot, id);
  } catch (error) {
    renderer.error((error as Error).message);
    return 1;
  }
  if (job.status === "done" && recovery === undefined) {
    renderer.error(`Job ${id} is done. Its report: ${join(JOBS_DIR, `${id}.md`)}`);
    return 1;
  }
  // P0 1: the claim. One runner owns the job; a claim whose process is gone is taken over.
  const claimed = await claimJob(mainRoot, id);
  if (!claimed.ok) {
    renderer.error(
      `Job ${id} is running: claimed by ${holderText(claimed.holder)}. \`garuda jobs status ${id}\` shows it; \`garuda jobs stop ${id}\` stops it.`,
    );
    return 1;
  }
  const claim = claimed.claim;
  const refuse = (message: string): number => {
    claim.release();
    renderer.error(message);
    return 1;
  };
  let recover: RecoverMode | undefined;
  if (recovery === undefined) {
    // A job left "running" whose claim was stale: Garuda stopped during the run. Recovery, not a
    // new run, decides what happens to its work (before P0 1: a hand edit of the JSON).
    if (job.status === "running") {
      const last = lastPhase(job)?.name ?? "none";
      return refuse(
        `Job ${id} was interrupted (last finished phase: ${last}). \`garuda jobs recover ${id}\` finishes it; \`garuda jobs retry ${id}\` runs it again.`,
      );
    }
  } else {
    const plan = recoverPlan(job, recovery.choice);
    if ("problem" in plan) return refuse(plan.problem);
    recover = plan.mode;
  }
  // P0 2: the limits must be the ones the user approved, before anything in the worktree changes.
  const changed = changedLimits(job);
  if (changed !== undefined && changed.length > 0) {
    return refuse(
      `Job ${id}'s limits changed after approval: ${changed.join(", ")}. Run /schedule again, or approve the job as it is now: garuda jobs approve ${id}`,
    );
  }
  if (changed === undefined) {
    renderer.warn(
      `Job ${id} has no record of approved limits (it was made before Garuda kept one). It runs as before; \`garuda jobs approve ${id}\` records one.`,
    );
  }
  if (at !== undefined) {
    const waited = await waitUntil(at, renderer, job);
    if (waited !== 0) {
      claim.release();
      return waited;
    }
  }
  let prepared: Awaited<ReturnType<typeof prepareWorktree>>;
  try {
    prepared = await prepareWorktree(git, job, undefined, clone);
  } catch (error) {
    if (!(error instanceof JobGitError)) throw error;
    return refuse(`The job's worktree failed: ${error.message}`);
  }
  // The write scope (0.17, T6): no links out of the worktree; folders exist for the sandbox.
  if (job.writeScope !== undefined) {
    const problem = prepareWriteScope(job.worktree, job.writeScope);
    if (problem !== undefined) {
      return refuse(
        `The job's write scope cannot be used: ${problem}. Fix "writeScope" in ${JOBS_DIR}/${id}.json.`,
      );
    }
  }
  // A new run (also a retry) starts from the branch head: an interrupted run's leftovers go.
  if (recover === undefined) await resetWorktree(git, job);
  // P0 1, recovery "again": the turn did not end, so its half-made change goes; the branch's
  // commits stay. The run then starts from the change, as a new one.
  if (recover === "again") {
    await resetWorktree(git, job);
    job.phases = job.phases?.filter((p) => p.name === "prepared" || p.name === "tests-before");
    delete job.result;
  }
  // The project's settings that loosen safety apply only when the user approved them (pinned for
  // the main checkout). A job has nobody to ask. Before, a job also took the project's allow rules
  // unchecked, with nobody there to see a question (review finding).
  const gate = await gateProjectSettings({
    root: job.root,
    settings: await loadSettings(job.worktree),
    trust: trustHome === undefined ? undefined : await TrustStore.open(trustHome),
  });
  if (gate.notice !== undefined) renderer.info(gate.notice);
  const project = gate.settings;
  // P0 2: each job's own clone of node_modules and the venvs (or, with no clone, the checkout's
  // folder, shared, as before). The job's commands may write there: tool caches.
  const links = prepared.links.map((l) => l.path);
  const shared = prepared.links.filter((l) => l.mode === "link").map((l) => l.name);
  // The network allowlist (0.13) is the one approved with the job, not the project's current one.
  const { network: _projectNetwork, ...projectRest } = project;
  const settings: Settings = {
    ...projectRest,
    ...(job.network === undefined ? {} : { network: { allow: job.network } }),
    allow: [...project.allow, ...job.allow.map((rule) => parseRule(rule))],
    ...(job.writeScope === undefined ? {} : { writeScope: job.writeScope }),
    maxSteps: job.maxSteps,
    // P0 4: the job's token budget is the session's: the turn, its subagents and the review.
    ...(job.budget?.tokens === undefined
      ? {}
      : {
          tokenBudget: Math.min(job.budget.tokens, project.tokenBudget ?? Number.POSITIVE_INFINITY),
        }),
    sandbox: {
      ...project.sandbox,
      // The folders' copies (or the shared links): tools may write their caches there.
      writePaths: [...(project.sandbox?.writePaths ?? []), ...links],
    },
  };
  job.status = "running";
  delete job.error;
  if (recover === undefined) {
    // A new run starts a new record of phases.
    job.startedAt = new Date().toISOString();
    delete job.phases;
    delete job.testsBefore;
    delete job.result;
    delete job.endedAt;
  }
  await saveJob(job);
  if (phaseOf(job, "prepared") === undefined) await recordPhase(job, "prepared", job.base);
  if (recover !== undefined) {
    renderer.info(
      `Recovering job ${job.id} after its last finished phase (${lastPhase(job)?.name ?? "none"}): ${recoverText(recover)}`,
    );
  }
  renderer.info(
    `Job ${job.id}: ${job.title}\nBranch ${job.branch} · worktree ${job.worktree}\n${
      shared.length === 0
        ? ""
        : `Shared with your checkout (this file system cannot clone them): ${shared.join(", ")}. Jobs that run at the same time write to the same folders.\n`
    }Approved: ${job.allow.length === 0 ? "nothing beyond the sandbox" : job.allow.join(", ")}\n${
      job.writeScope === undefined
        ? "Write scope: none. Commands may write anywhere in the worktree."
        : `Write scope: ${job.writeScope.length === 0 ? "nothing in the worktree" : job.writeScope.join(", ")} (the OS sandbox enforces it for commands).`
    }`,
  );
  return {
    job,
    root: job.worktree,
    settings,
    denied: job.result?.denied ?? [],
    startedAt: Date.now(),
    claim,
    ...(recover === undefined ? {} : { recover }),
    ...(job.testsBefore === undefined ? {} : { testsBefore: job.testsBefore }),
  };
}

/**
 * P0 1: how to recover a job, from its last finished phase and the user's choice, or the reason
 * it cannot be recovered.
 */
export function recoverPlan(
  job: Job,
  choice: RecoverChoice,
): { mode: RecoverMode } | { problem: string } {
  if (job.status === "scheduled") {
    return { problem: `Job ${job.id} has not run yet. Run it with \`garuda run ${job.id}\`.` };
  }
  if (job.status === "done" && phaseOf(job, "reported") !== undefined) {
    return {
      problem: `Job ${job.id} finished; nothing to recover. Its report: ${join(JOBS_DIR, `${job.id}.md`)}`,
    };
  }
  if (job.phases === undefined || job.phases.length === 0) {
    return {
      problem: `Job ${job.id} has no record of its phases (it ran before Garuda recorded them). \`garuda jobs retry ${job.id}\` runs it again.`,
    };
  }
  if (phaseOf(job, "change") !== undefined) {
    if (choice !== undefined) {
      return {
        problem: `Job ${job.id}'s change ended before Garuda stopped, so there is nothing to keep or run again. Run \`garuda jobs recover ${job.id}\` with no option.`,
      };
    }
    return { mode: "resume" };
  }
  if (phaseOf(job, "tests-before") === undefined) {
    // Nothing of the change exists yet: the run starts again from the tests.
    return { mode: "again" };
  }
  if (choice === undefined) {
    return {
      problem: `Job ${job.id} stopped during its change. Choose: \`garuda jobs recover ${job.id} --keep\` commits what the worktree holds (the verdict says the change did not finish), or \`--again\` drops it and runs the change again.`,
    };
  }
  return { mode: choice };
}

function recoverText(mode: RecoverMode): string {
  switch (mode) {
    case "resume":
      return "the change had ended, so no new turn; the missing phases run now.";
    case "keep":
      return "commit what the worktree holds, then the checks and the report.";
    case "again":
      return "the half-made change goes, and the change runs again.";
  }
}

/** Wait until the next HH:MM (local time). Ctrl-C cancels the wait; the job stays scheduled. */
async function waitUntil(at: string, renderer: Renderer, job: Job): Promise<number> {
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(at);
  if (match === null) {
    renderer.error(`"${at}" is not a time. Use HH:MM, for example 01:00.`);
    return 1;
  }
  const ms = msUntil(Number(match[1]), Number(match[2]));
  const hours = Math.floor(ms / 3_600_000);
  const minutes = Math.round((ms % 3_600_000) / 60_000);
  renderer.info(
    `Job ${job.id} waits until ${at} (in ${hours} h ${minutes} min). Keep this terminal open and the Mac awake and on power. Ctrl-C cancels the wait.`,
  );
  const cancelled = await new Promise<boolean>((resolve) => {
    const timer = setTimeout(() => {
      process.off("SIGINT", cancel);
      resolve(false);
    }, ms);
    const cancel = () => {
      clearTimeout(timer);
      resolve(true);
    };
    process.once("SIGINT", cancel);
  });
  if (cancelled) {
    renderer.warn(`The wait was cancelled. Job ${job.id} is still scheduled.`);
    return 130;
  }
  return 0;
}

/** Milliseconds from `now` to the next hh:mm (today, or tomorrow when that time has passed). */
export function msUntil(hour: number, minute: number, now: Date = new Date()): number {
  const next = new Date(now);
  next.setHours(hour, minute, 0, 0);
  if (next.getTime() <= now.getTime()) next.setDate(next.getDate() + 1);
  return next.getTime() - now.getTime();
}

/** After the turn: commit the changes to the job branch, write the result and the report. */
/** The job changed a file outside its write scope (0.17): no commit. */
class ScopeViolation extends Error {}

export async function finishJob(
  prepared: PreparedJob,
  /** The turn's outcome. Undefined in a recovery that skips the turn (P0 1). */
  outcome: TurnOutcome | undefined,
  runtime: Runtime,
  renderer: Renderer,
  git: Executor = createExecutor("host").executor,
  launchd: LaunchdRun = {},
): Promise<void> {
  try {
    await finish(prepared, outcome, runtime, renderer, git, launchd);
  } finally {
    prepared.claim?.release();
  }
}

/** The turn's kind as the "change" phase records it: done's stop reason, or the outcome's kind. */
function changeDetail(outcome: TurnOutcome): string {
  return outcome.kind === "done" ? outcome.result.stopReason : outcome.kind;
}

async function finish(
  prepared: PreparedJob,
  outcome: TurnOutcome | undefined,
  runtime: Runtime,
  renderer: Renderer,
  git: Executor,
  launchd: LaunchdRun,
): Promise<void> {
  const { job } = prepared;
  let scopeFailure: string | undefined;
  const hadAgent = job.launchd !== undefined || launchd.fromLaunchd === true;
  delete job.launchd;
  // P0 1: the change's record. A new turn makes it now; a recovery reads it from the job file.
  let kind: string;
  let result: JobResult;
  if (outcome !== undefined) {
    kind = changeDetail(outcome);
    result = turnResult(prepared, outcome, runtime);
    job.result = result;
    await recordPhase(job, "change", kind);
  } else if (prepared.recover === "keep") {
    kind = "stopped during the change";
    result = turnResult(prepared, { kind: "interrupted" }, runtime);
    result.stopReason = "crashed";
    job.result = result;
    await recordPhase(job, "change", kind);
  } else {
    kind = phaseOf(job, "change")?.detail ?? "done";
    result = job.result ?? turnResult(prepared, { kind: "interrupted" }, runtime);
  }
  // P0 4: a limit stopped the job: its work is committed and checked; the verdict is "saved".
  const stop = prepared.budget?.stop;
  if (stop !== undefined && outcome !== undefined && outcome.kind !== "error") {
    kind = budgetStopReason(stop);
    result.stopReason = kind;
    result.budgetStop = stop;
    await recordPhase(job, "change", kind);
  }
  if (prepared.budget?.unpriced === true) result.costUnpriced = true;
  const interrupted = kind === "interrupted";
  const failed = kind === "error";
  const committed = phaseOf(job, "committed");
  if (committed !== undefined) {
    // Recovery after the commit: never a second commit.
    if (committed.detail !== undefined && committed.detail !== "none") {
      result.commit = committed.detail;
    }
    result.files = await jobChanges(git, job).catch(() => result.files);
  } else {
    try {
      // The write scope (0.17, T6): a change outside it (the sandbox and the engine should have
      // stopped it) fails the job, with no commit.
      const outside = job.writeScope === undefined ? [] : await outsideScope(git, job);
      if (outside.length > 0) {
        scopeFailure = `changes outside the approved write scope, so nothing was committed: ${outside.slice(0, 20).join(", ")}${outside.length > 20 ? ", …" : ""}`;
        result.error = [result.error, scopeFailure].filter(Boolean).join("; ");
        throw new ScopeViolation();
      }
      const note =
        prepared.recover === "keep"
          ? " (recovered: the change did not finish)"
          : prepared.recover === "resume"
            ? " (recovered)"
            : kind === "done"
              ? ""
              : ` (${result.stopReason})`;
      const commit = await commitJob(git, job, `Garuda job ${job.id}: ${job.title}${note}`);
      if (commit !== undefined) result.commit = commit;
      result.files = await jobChanges(git, job);
      job.result = result;
      await recordPhase(job, "committed", commit ?? "none");
    } catch (error) {
      if (!(error instanceof ScopeViolation)) {
        if (!(error instanceof JobGitError)) throw error;
        result.error = [result.error, `commit: ${error.message}`].filter(Boolean).join("; ");
      }
    }
  }
  const checked = phaseOf(job, "checked");
  if (checked !== undefined && result.proof !== undefined) {
    // Recovery after the checks: keep their record, unless the branch moved since (P0 3).
    const head = await branchHead(git, job);
    const moved =
      result.proof.checkedCommit !== undefined &&
      head !== undefined &&
      head !== result.proof.checkedCommit;
    settleVerdict(result.proof, result, job, moved);
  } else if (!interrupted) {
    result.proof = await proveJob(prepared, result, runtime, renderer, git);
    job.result = result;
    await recordPhase(job, "checked", result.commit ?? "no commit");
  }
  job.status = failed || scopeFailure !== undefined ? "failed" : interrupted ? "stopped" : "done";
  job.endedAt = new Date().toISOString();
  job.result = result;
  await saveJob(job);
  const report = jobReport(job);
  const file = join(job.root, JOBS_DIR, `${job.id}.md`);
  await writeFile(file, `${report}\n`, { mode: 0o600 });
  await recordPhase(job, "reported", result.proof?.verdict ?? job.status);
  renderer.info(`\n${report}\n\nReport: ${file}`);
  const verdict = result.proof === undefined ? "" : `, ${verdictText(result.proof.verdict)}`;
  const note = `Garuda: job ${job.id} ${job.status}${verdict} (${result.files.length} file(s) changed)`;
  if (process.stdout.isTTY) {
    process.stdout.write(
      notificationBytes(pickChannel(runtime.notificationSettings?.channel), note),
    );
  } else if (launchd.fromLaunchd === true && process.platform === "darwin") {
    // No terminal: a macOS notification. The text goes as an argument, never as script text.
    await hostCommand(
      git,
      job.root,
      [
        "osascript",
        "-e",
        "on run argv",
        "-e",
        'display notification (item 1 of argv) with title "Garuda"',
        "-e",
        "end run",
        note,
      ],
      { check: false },
    );
  }
  // Last: when this run came from the agent, unloading it ends this process.
  if (hadAgent) {
    prepared.claim?.release();
    await removeAgent(git, job, launchd.env ?? defaultAgentEnv());
  }
}

/** The result of the turn, before the commit: usage, cost, time, the answer. */
function turnResult(prepared: PreparedJob, outcome: TurnOutcome, runtime: Runtime): JobResult {
  return {
    stopReason: outcome.kind === "done" ? outcome.result.stopReason : outcome.kind,
    steps: outcome.kind === "done" ? outcome.result.steps : 0,
    tokens: runtime.session === undefined ? 0 : totalTokens(runtime.session.usage),
    ...(runtime.session?.costUsd === undefined ? {} : { costUsd: runtime.session.costUsd }),
    ...(runtime.session !== undefined && isCostIncomplete(runtime.session)
      ? { costIncomplete: true }
      : {}),
    durationMs: Date.now() - prepared.startedAt,
    ...(runtime.session === undefined ? {} : { sessionId: runtime.session.id }),
    files: [],
    denied: prepared.denied,
    answer: lastAnswer(runtime),
    ...(prepared.deadline === undefined
      ? {}
      : {
          modelCalls: {
            batch: prepared.deadline.calls.primary,
            normal: prepared.deadline.calls.fallback,
            slow: prepared.deadline.calls.slow,
            ...(prepared.deadline.calls.switchedAt === undefined
              ? {}
              : { switchedAt: prepared.deadline.calls.switchedAt.toISOString() }),
          },
        }),
    ...(outcome.kind === "error" ? { error: outcome.message } : {}),
  };
}

function lastAnswer(runtime: Runtime): string {
  const messages = runtime.session?.messages ?? [];
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i];
    if (m?.role !== "assistant") continue;
    const text = m.content
      .map((b) => (b.type === "text" ? b.text : ""))
      .join("")
      .trim();
    if (text !== "") return text.length <= 8_000 ? text : `${text.slice(0, 8_000)}\n… [cut]`;
  }
  return "";
}
