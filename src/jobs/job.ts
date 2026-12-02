import { createHash, randomBytes } from "node:crypto";
import { mkdirSync, renameSync, writeFileSync } from "node:fs";
import { mkdir, readdir, readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import { parseRule } from "../permissions/rules.js";
import { scopeEntryProblem } from "../permissions/writeScope.js";

/**
 * Scheduled jobs (0.7): a plan that runs later with nobody at the keyboard. A job is one JSON file
 * in `<root>/.garuda/jobs/<id>.json`. The user may edit it before the run (for example the approval
 * list); Garuda checks it again when it loads it.
 */

export const JOBS_DIR = join(".garuda", "jobs");
export const DEFAULT_JOB_MAX_STEPS = 100;

export const JOB_STATUSES = ["scheduled", "running", "done", "stopped", "failed"] as const;
export type JobStatus = (typeof JOB_STATUSES)[number];

const fileChange = z.object({
  status: z.enum(["added", "modified", "deleted"]),
  path: z.string(),
  added: z.number().optional(),
  removed: z.number().optional(),
});

const testRun = z.object({
  exitCode: z.number().nullable(),
  timedOut: z.boolean(),
  durationMs: z.number(),
  tail: z.string(),
});

/**
 * The phases of a run (wishlist P0 1, docs/lld/jobs-p0.md), in order. Each is recorded when it
 * ends, so a crash leaves the last finished phase, and recovery starts after it.
 */
export const JOB_PHASES = [
  "prepared",
  "tests-before",
  "change",
  "committed",
  "checked",
  "reported",
] as const;
export type JobPhase = (typeof JOB_PHASES)[number];

const phaseRecord = z.object({
  name: z.enum(JOB_PHASES),
  endedAt: z.string(),
  /** prepared: the worktree's HEAD; change: the stop reason; committed: the commit or "none". */
  detail: z.string().max(200).optional(),
});

/** P0 3: the verdicts. "saved": the job stopped, and its work is on the branch for a person. */
export const VERDICTS = ["ready", "needs-look", "saved"] as const;
export type JobVerdict = (typeof VERDICTS)[number];

/** P0 3: a check: a command in the sandbox under the job's limits. A required one decides "ready". */
const checkSpec = z.object({
  id: z.string().regex(/^[a-z0-9][a-z0-9-]{0,39}$/),
  run: z.string().min(1),
  required: z.boolean(),
});
export type CheckSpec = z.infer<typeof checkSpec>;

const checkResult = checkSpec.extend({
  before: testRun.optional(),
  after: testRun.optional(),
});
export type CheckResult = z.infer<typeof checkResult>;

const resultSchema = z.object({
  stopReason: z.string(),
  steps: z.number(),
  tokens: z.number(),
  costUsd: z.number().optional(),
  /** The cost leaves out some spending: `costUsd` is a minimum (review of 1370184). */
  costIncomplete: z.boolean().optional(),
  durationMs: z.number(),
  sessionId: z.string().optional(),
  commit: z.string().optional(),
  files: z.array(fileChange),
  denied: z.array(z.object({ tool: z.string(), target: z.string() })),
  answer: z.string(),
  error: z.string().optional(),
  /** P0 4: the limit the job stopped at, and a cost limit that no price could keep. */
  budgetStop: z.enum(["tokens", "minutes", "cost"]).optional(),
  costUnpriced: z.boolean().optional(),
  /** With the Batch API: requests per API, and when the job switched to the normal API. */
  modelCalls: z
    .object({
      batch: z.number(),
      normal: z.number(),
      /** Steps that waited past the step limit and ran on the normal API. */
      slow: z.number().optional(),
      switchedAt: z.string().optional(),
    })
    .optional(),
  /** Proof of work (0.11): tests before and after, risk flags, the review and the verdict. */
  proof: z
    .object({
      /** P0 3: "saved" = saved on a branch: the job stopped before it finished. */
      verdict: z.enum(VERDICTS),
      /** P0 3: each check with its result before and after, and the commit the checks ran on. */
      checks: z.array(checkResult).optional(),
      checkedCommit: z.string().optional(),
      /** P0 3: what keeps the verdict from "ready", in words. */
      open: z.array(z.string()).optional(),
      /** P0 3: the model that reviewed, when not the job's model. */
      reviewModel: z.string().optional(),
      before: testRun.optional(),
      after: testRun.optional(),
      flags: z.array(z.object({ level: z.enum(["stop", "look"]), text: z.string() })),
      review: z
        .object({
          verdict: z.enum(["ready", "needs-look"]),
          text: z.string(),
          costUsd: z.number().optional(),
        })
        .optional(),
      reviewError: z.string().optional(),
      /**
       * The review spent tokens with no reported usage (a failed attempt, an estimate): its cost is
       * a minimum or unrecorded (review of 3a9f51b).
       */
      reviewCostIncomplete: z.boolean().optional(),
    })
    .optional(),
});

const jobSchema = z.object({
  version: z.literal(1),
  id: z.string().regex(/^[A-Za-z0-9_-]{1,80}$/),
  title: z.string(),
  createdAt: z.string(),
  /** The project folder the job belongs to (the user's checkout). */
  root: z.string(),
  /** The commit the job starts from: HEAD, or a snapshot of the uncommitted changes. */
  base: z.string().regex(/^[0-9a-f]{40,64}$/),
  branch: z.string().regex(/^garuda\/job-[A-Za-z0-9_-]+$/),
  worktree: z.string(),
  /** The task: the plan and how to carry it out. */
  prompt: z.string().min(1),
  /** The session the plan came from. */
  planSession: z.string().optional(),
  model: z.string().optional(),
  /** Permission rules for this job only, in the settings format ("edit_file(src/**)"). */
  allow: z.array(z.string()),
  /**
   * The write scope (0.17, review T6): the paths in the worktree that the job's commands and edits
   * may change ("src/" is a folder, "README.md" one file). The OS sandbox enforces it for commands.
   * Absent (a job made before 0.17, or a plan whose rules name no folder): the whole worktree.
   */
  writeScope: z
    .array(
      z.string().refine((entry) => scopeEntryProblem(entry) === undefined, {
        message: 'a scope entry is a path in the worktree, such as "src/" or "README.md"',
      }),
    )
    .optional(),
  /**
   * Wishlist P0 2: the user chose a job with no write scope, so its commands may write anywhere in
   * the worktree. Absent with no scope: an old job.
   */
  writeAnywhere: z.literal(true).optional(),
  /**
   * Wishlist P0 2: the limits the user approved, and their hash. `prepareJob` stops a job whose
   * limits changed since. Absent: an old job (it runs, with a note).
   */
  approved: z
    .object({
      at: z.string(),
      hash: z.string().regex(/^[0-9a-f]{64}$/),
      limits: z.record(z.string(), z.unknown()),
    })
    .optional(),
  onUnapproved: z.literal("deny-and-continue"),
  /** "01:00" (local time) for `garuda run --at`, when the user gave one. */
  at: z
    .string()
    .regex(/^([01]\d|2[0-3]):[0-5]\d$/)
    .optional(),
  maxSteps: z.number().int().min(1).max(1_000),
  /** The Batch API (0.7): half price, minutes per step; the normal API from 15 min before finishBy. */
  batch: z.boolean().optional(),
  finishBy: z
    .string()
    .regex(/^([01]\d|2[0-3]):[0-5]\d$/)
    .optional(),
  /** A batch step that waits longer goes to the normal API (only that step). Default 20. */
  stepLimitMinutes: z
    .number()
    .int()
    .min(1)
    .max(24 * 60)
    .optional(),
  /**
   * Ignored folders of the checkout (node_modules, .venv) that the worktree links to. Each is one
   * folder name in the root (0.14.1, review: ".." made the parent folder writable for the job).
   */
  links: z.array(
    z
      .string()
      .regex(/^[^/\\]+$/, "a link is one folder name in the project")
      .refine((name) => name !== "." && name !== "..", "a link is one folder name in the project"),
  ),
  /**
   * Proof of work (0.11): the test command, run in the sandbox before and after the job (absent:
   * no tests), and the review of the diff (default true).
   */
  test: z.string().min(1).optional(),
  /**
   * P0 3: the checks that decide "ready". The test command is the check "tests"; a plan's
   * ```checks block adds more. Absent (an old job): the test command alone, when there is one.
   */
  checks: z.array(checkSpec).optional(),
  /** P0 3: the other checks' runs at the base, before the change (a record only). */
  checksBefore: z.record(z.string(), testRun).optional(),
  review: z.boolean().optional(),
  /**
   * P0 4: the budget for the whole job: tokens (the turn, its subagents, the review), minutes (from
   * the start of the run) and cost in USD. Each is optional; approved with the job.
   */
  budget: z
    .object({
      tokens: z.number().int().min(10_000).optional(),
      minutes: z
        .number()
        .min(1)
        .max(24 * 60)
        .optional(),
      costUsd: z.number().positive().optional(),
    })
    .optional(),
  /** P0 3: the model that reviews the diff. Default: the job's model. */
  reviewModel: z.string().min(1).optional(),
  /**
   * The network allowlist (0.13): presets and hosts that the job's sandboxed commands may reach,
   * approved with the job. Other hosts are denied and reported. Absent: no network.
   */
  network: z.array(z.string()).optional(),
  /** In the project's night queue (0.11): `garuda night` runs it. */
  queue: z.boolean().optional(),
  /** The launchd agent that starts the job (macOS), while it is installed. */
  launchd: z.object({ label: z.string(), plist: z.string(), when: z.string() }).optional(),
  status: z.enum(JOB_STATUSES),
  /** The tests at the base, before the change (0.11; saved with the phase since P0 1). */
  testsBefore: testRun.optional(),
  /** The phases this run finished (P0 1). A retry or a new run starts a new list. */
  phases: z.array(phaseRecord).optional(),
  /** Why a job failed before its turn ended (0.14.1, review). */
  error: z.string().max(2_000).optional(),
  startedAt: z.string().optional(),
  endedAt: z.string().optional(),
  result: resultSchema.optional(),
});

export type Job = z.infer<typeof jobSchema>;

/** Check a job file's content (throws on a bad file). */
export function parseJob(json: unknown): Job {
  return jobSchema.parse(json);
}
export type JobResult = z.infer<typeof resultSchema>;
export type PhaseRecord = z.infer<typeof phaseRecord>;

/**
 * The limits of a job that the user approves (wishlist P0 2), in a fixed order, with absent ones
 * left out. Later limits (checks, budget) join this list; an old approval stays valid while they
 * are absent.
 */
export const LIMIT_FIELDS = [
  "allow",
  "writeScope",
  "writeAnywhere",
  "network",
  "links",
  "test",
  "checks",
  "budget",
  "maxSteps",
] as const;

export function jobLimits(job: Job): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const field of LIMIT_FIELDS) {
    const value = (job as Record<string, unknown>)[field];
    if (value !== undefined) out[field] = value;
  }
  return out;
}

export function limitsHash(limits: Record<string, unknown>): string {
  const ordered = LIMIT_FIELDS.filter((f) => f in limits).map((f) => [f, limits[f]]);
  return createHash("sha256").update(JSON.stringify(ordered)).digest("hex");
}

/** Record the user's approval of the job's limits as they are now. */
export function approveLimits(job: Job, now: Date = new Date()): void {
  const limits = jobLimits(job);
  job.approved = { at: now.toISOString(), hash: limitsHash(limits), limits };
}

/**
 * The limits that changed since the approval: undefined when the job has no approval (an old job),
 * [] when nothing changed. A record whose hash does not match its own limits counts as changed.
 */
export function changedLimits(job: Job): string[] | undefined {
  if (job.approved === undefined) return undefined;
  const now = jobLimits(job);
  const then = job.approved.limits;
  const changed = LIMIT_FIELDS.filter(
    (f) => JSON.stringify(now[f]) !== JSON.stringify(then[f]),
  ) as string[];
  if (changed.length === 0 && limitsHash(then) !== job.approved.hash) changed.push("approved");
  return changed;
}

/** P0 3: the checks of a job: its own list, or (an old job) its test command as "tests". */
export function jobChecks(job: Pick<Job, "checks" | "test">): CheckSpec[] {
  if (job.checks !== undefined) return job.checks;
  return job.test === undefined ? [] : [{ id: "tests", run: job.test, required: true }];
}

/**
 * P0 3: the checks in a plan's ```checks block: one `id: command` per line; an id that ends in "?"
 * is optional. Lines that do not parse come back as problems.
 */
export function planChecks(plan: string): { checks: CheckSpec[]; problems: string[] } {
  const block = /```checks[^\n]*\n([\s\S]*?)```/.exec(plan)?.[1];
  const checks: CheckSpec[] = [];
  const problems: string[] = [];
  for (const raw of (block ?? "").split("\n")) {
    const line = raw.replace(/^\s*[-*]\s+/, "").trim();
    if (line === "" || line.startsWith("#")) continue;
    const m = /^([a-z0-9][a-z0-9-]{0,39})(\?)?:\s*(\S.*)$/.exec(line);
    if (m === null || checks.some((c) => c.id === m[1])) {
      problems.push(line);
      continue;
    }
    checks.push({ id: m[1] as string, run: (m[3] as string).trim(), required: m[2] !== "?" });
  }
  return { checks, problems };
}

/** The last phase the run finished, or undefined. */
export function lastPhase(job: Job): PhaseRecord | undefined {
  return job.phases?.at(-1);
}

/** The record of one phase, when the run finished it. */
export function phaseOf(job: Job, name: JobPhase): PhaseRecord | undefined {
  return job.phases?.find((p) => p.name === name);
}

/** Record that a phase ended, and save the job at once (temp file and rename). */
export async function recordPhase(job: Job, name: JobPhase, detail?: string): Promise<void> {
  const phases = (job.phases ?? []).filter((p) => p.name !== name);
  phases.push({
    name,
    endedAt: new Date().toISOString(),
    ...(detail === undefined ? {} : { detail: detail.slice(0, 200) }),
  });
  job.phases = phases;
  await saveJob(job);
}

/** A job id that sorts by time: 20260927-2300-a1b2. */
export function newJobId(now: Date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  const date = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}`;
  return `${date}-${pad(now.getHours())}${pad(now.getMinutes())}-${randomBytes(2).toString("hex")}`;
}

export function jobPath(root: string, id: string): string {
  return join(root, JOBS_DIR, `${id}.json`);
}

/**
 * Mark a job as failed, at once and synchronously (0.14.1, review). For the process "exit" event:
 * when Garuda stops between `prepareJob` (status "running") and the end of the turn, the job no
 * longer stays "running" with nothing running, which blocked `garuda run` and the night queue.
 */
export function failJobSync(job: Job, error: string): void {
  job.status = "failed";
  job.error = error.slice(0, 2_000);
  job.endedAt = new Date().toISOString();
  const dir = join(job.root, JOBS_DIR);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const file = jobPath(job.root, job.id);
  const temp = `${file}.${process.pid}.tmp`;
  writeFileSync(temp, `${JSON.stringify(job, null, 2)}\n`, { mode: 0o600 });
  renameSync(temp, file);
}

/**
 * After a job process ended: a job that is still "running" never finished (the process was
 * killed, for example at the night shift's 24-hour limit). Mark it failed (0.14.1, review).
 */
export async function settleJob(
  root: string,
  id: string,
  exitCode: number | null,
  /** P0 1: true while another runner holds the job's claim; then it is not ours to fail. */
  claimedElsewhere: () => boolean = () => false,
): Promise<void> {
  const job = await loadJob(root, id).catch(() => undefined);
  if (job?.status !== "running") return;
  if (claimedElsewhere()) return;
  failJobSync(
    job,
    `The job process ended (exit code ${exitCode ?? "none"}) before the job finished. See ${JOBS_DIR}/${id}.log.`,
  );
}

/** Write the job file: a temp file, then a rename, so a crash never leaves half a file. */
export async function saveJob(job: Job): Promise<void> {
  const dir = join(job.root, JOBS_DIR);
  await mkdir(dir, { recursive: true, mode: 0o700 });
  const file = jobPath(job.root, job.id);
  const temp = `${file}.${process.pid}.tmp`;
  await writeFile(temp, `${JSON.stringify(job, null, 2)}\n`, { mode: 0o600 });
  await rename(temp, file);
}

/** Load and check a job. The rules must parse; the root must be this project. */
export async function loadJob(root: string, id: string): Promise<Job> {
  if (!/^[A-Za-z0-9_-]{1,80}$/.test(id)) throw new Error(`"${id}" is not a job id.`);
  let text: string;
  try {
    text = await readFile(jobPath(root, id), "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      throw new Error(`There is no job ${id} in this project (${JOBS_DIR}).`);
    }
    throw error;
  }
  let parsed: Job;
  try {
    const result = jobSchema.safeParse(JSON.parse(text));
    if (!result.success) throw new Error(z.prettifyError(result.error));
    parsed = result.data;
  } catch (error) {
    throw new Error(`${JOBS_DIR}/${id}.json: ${(error as Error).message}`);
  }
  if (parsed.root !== root) {
    throw new Error(`Job ${id} belongs to ${parsed.root}, not to ${root}.`);
  }
  for (const rule of parsed.allow) parseRule(rule);
  return parsed;
}

/** The jobs of this project, newest first. Broken files are skipped. */
export async function listJobs(root: string): Promise<Job[]> {
  let names: string[];
  try {
    names = (await readdir(join(root, JOBS_DIR))).filter((n) => n.endsWith(".json"));
  } catch {
    return [];
  }
  const jobs: Job[] = [];
  for (const name of names.sort().reverse()) {
    try {
      jobs.push(await loadJob(root, name.slice(0, -".json".length)));
    } catch {
      // A broken or foreign file: /jobs <id> shows the problem.
    }
  }
  return jobs;
}

/**
 * The rules in a plan's ```permissions block: one rule per line, in the settings format. Lines that
 * do not parse come back as problems; blank lines and "#" comments are skipped.
 */
export function planPermissions(plan: string): { rules: string[]; problems: string[] } {
  const block = /```permissions[^\n]*\n([\s\S]*?)```/.exec(plan)?.[1];
  const rules: string[] = [];
  const problems: string[] = [];
  for (const raw of (block ?? "").split("\n")) {
    const line = raw.replace(/^\s*[-*]\s+/, "").trim();
    if (line === "" || line.startsWith("#")) continue;
    try {
      parseRule(line);
      if (!rules.includes(line)) rules.push(line);
    } catch {
      problems.push(line);
    }
  }
  return { rules, problems };
}

/** The first line of the plan that says something, for the job title. */
export function planTitle(prompt: string, plan: string): string {
  const line =
    prompt
      .split("\n")
      .map((l) => l.trim())
      .find((l) => l !== "") ??
    plan.split("\n").find((l) => l.trim() !== "") ??
    "job";
  const clean = line.replace(/^#+\s*/, "");
  return clean.length <= 70 ? clean : `${clean.slice(0, 69)}…`;
}
