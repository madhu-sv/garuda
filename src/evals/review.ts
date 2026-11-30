import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { basename, join } from "node:path";
import { z } from "zod";
import { isErrorRun } from "./runner.js";
import { passInterval, quantile, shuffled } from "./stats.js";
import type { EvalResult } from "./types.js";

/**
 * The blind review of repo-task patches (0.22; docs/lld/evals.md, "Blind review"). A test pass says
 * the change works; it does not say a maintainer would merge it. `garuda eval review` shows a
 * person each passing run's patch, in a shuffled order and without the agent's name, and records
 * the verdict and the time it took. The summary then compares the runs: how many patches a person
 * accepts unchanged, what each one cost, and how long the review took.
 */

/** A person's verdict on one patch. */
export const VERDICTS = ["accept", "edit", "reject"] as const;
export type Verdict = (typeof VERDICTS)[number];

export const VERDICT_TEXT: Record<Verdict, string> = {
  accept: "accept unchanged",
  edit: "accept after edits",
  reject: "reject",
};

/** One eval run folder: its report.json and patches. */
export interface ReviewRun {
  dir: string;
  agent: string;
  model: string;
  results: EvalResult[];
}

/** One patch to review. Identical patches of a task, from any run, are one item. */
export interface ReviewItem {
  /** The task and the patch's content, hashed. */
  patchId: string;
  task: string;
  patch: string;
  /** The runs that made this patch: the run folder's index and the result's attempt. */
  from: { run: number; attempt: number }[];
}

/**
 * Who gave the verdicts (0.22): a person at the terminal, a model (an AI review), or a model whose
 * verdicts a person then checked. Only a person's review has review times worth reporting.
 */
export const REVIEWERS = ["human", "model", "model-checked"] as const;
export type Reviewer = (typeof REVIEWERS)[number];

/** Extra fields (an AI's verdict next to a person's, for example) survive a resume. */
const decisionSchema = z.looseObject({
  patchId: z.string(),
  task: z.string(),
  verdict: z.enum(VERDICTS),
  /** From the patch on the screen to the verdict. */
  ms: z.number().nonnegative(),
  /** The reviewer looked at the upstream fix first. */
  reference: z.boolean(),
  note: z.string().optional(),
  at: z.string(),
  /** Where the verdict came from: a terminal, or input that was piped in (no reading time). */
  input: z.enum(["terminal", "piped"]).optional(),
});
export type Decision = z.infer<typeof decisionSchema>;

const reviewSchema = z.looseObject({
  version: z.literal(1),
  createdAt: z.string(),
  seed: z.number().int(),
  /** Absent in reviews before the field: a person was meant. */
  reviewer: z.enum(REVIEWERS).optional(),
  runs: z.array(z.object({ dir: z.string(), agent: z.string(), model: z.string() })),
  /** The order the reviewer sees. */
  order: z.array(z.string()),
  decisions: z.array(decisionSchema),
});
export type ReviewFile = z.infer<typeof reviewSchema>;

export function parseReviewFile(text: string): ReviewFile {
  const parsed = reviewSchema.safeParse(JSON.parse(text));
  if (!parsed.success) throw new Error(`review.json: ${z.prettifyError(parsed.error)}`);
  return parsed.data;
}

const reportSchema = z.object({
  agent: z.object({ name: z.string(), version: z.string().optional() }).optional(),
  model: z.string().optional(),
  suite: z.string().optional(),
  results: z.array(z.looseObject({ id: z.string() })),
});

/** Read one eval run folder. Throws when it has no report.json or the report is not a repo run. */
export async function loadReviewRun(dir: string): Promise<ReviewRun> {
  const text = await readFile(join(dir, "report.json"), "utf8").catch(() => {
    throw new Error(`${dir}: no report.json. Give an eval run folder (.garuda/evals/<run-id>).`);
  });
  const parsed = reportSchema.safeParse(JSON.parse(text));
  if (!parsed.success) throw new Error(`${dir}/report.json: ${z.prettifyError(parsed.error)}`);
  const report = parsed.data;
  if (report.suite !== "repo") {
    throw new Error(`${dir}: a ${report.suite ?? "unknown"} run. Only repo runs have patches.`);
  }
  return {
    dir,
    agent: report.agent?.name ?? "garuda",
    model: report.model ?? "unknown",
    results: report.results as unknown as EvalResult[],
  };
}

/** The patch without its `index` lines, which name blobs and say nothing to a reviewer. */
export function normalizePatch(patch: string): string {
  return patch
    .split("\n")
    .filter((line) => !/^index [0-9a-f]+\.\.[0-9a-f]+/.test(line))
    .join("\n");
}

/**
 * The items to review (pure but for the reads): every scored run that passed its tests and left a
 * patch. A run that failed its tests, or changed nothing, needs no review: it is not a patch a
 * maintainer would accept. Error runs (the provider's failure) are left out, as in the score.
 */
export async function reviewItems(runs: readonly ReviewRun[]): Promise<ReviewItem[]> {
  const items = new Map<string, ReviewItem>();
  for (const [index, run] of runs.entries()) {
    for (const r of run.results) {
      if (isErrorRun(r) || !r.passed || r.patchFile === undefined) continue;
      // The run folder may have moved since the run: the patch is next to report.json.
      const patch = normalizePatch(await readFile(join(run.dir, basename(r.patchFile)), "utf8"));
      const patchId = createHash("sha256").update(`${r.id}\0${patch}`).digest("hex").slice(0, 16);
      const item = items.get(patchId) ?? { patchId, task: r.id, patch, from: [] };
      item.from.push({ run: index, attempt: r.attempt ?? 1 });
      items.set(patchId, item);
    }
  }
  return [...items.values()];
}

/** A new review: the items in a seeded random order. */
export function newReview(
  runs: readonly ReviewRun[],
  items: readonly ReviewItem[],
  seed: number,
  reviewer: Reviewer = "human",
) {
  const order = shuffled(
    [...items].sort((a, b) => a.patchId.localeCompare(b.patchId)),
    seed,
  ).map((i) => i.patchId);
  return {
    version: 1 as const,
    createdAt: new Date().toISOString(),
    seed,
    reviewer,
    runs: runs.map((r) => ({ dir: r.dir, agent: r.agent, model: r.model })),
    order,
    decisions: [],
  } satisfies ReviewFile;
}

/** The items still to review, in the review's order. A new item (a run added later) goes last. */
export function pending(review: ReviewFile, items: readonly ReviewItem[]): ReviewItem[] {
  const done = new Set(review.decisions.map((d) => d.patchId));
  const byKey = new Map(items.map((i) => [i.patchId, i]));
  const known = review.order.flatMap((k) => byKey.get(k) ?? []);
  const added = items.filter((i) => !review.order.includes(i.patchId));
  return [...known, ...added].filter((i) => !done.has(i.patchId));
}

/** One run folder's result in the summary. */
export interface RunSummary {
  dir: string;
  agent: string;
  model: string;
  /** Every attempt, error runs included. */
  attempted: number;
  /** The runs that count: error runs left out. */
  scored: number;
  testsPassed: number;
  accepted: number;
  edited: number;
  rejected: number;
  /** Passing patches with no verdict yet. */
  unreviewed: number;
  /** Accepted unchanged over the scored runs, with a 95% cluster-bootstrap interval over tasks. */
  acceptRate?: { rate: number; low: number; high: number; tasks: number };
  costUsd: number;
  /** Some run's cost is unknown: `costUsd` is a minimum. */
  costIncomplete: boolean;
  costPerAccepted?: number;
  /** The review time of this run folder's patches (a shared patch counts in each folder). */
  reviewMs: number;
  medianReviewMs?: number;
  reviewMsPerAccepted?: number;
}

/** Each run folder's numbers (pure). */
export function summarizeReview(
  runs: readonly ReviewRun[],
  items: readonly ReviewItem[],
  decisions: readonly Decision[],
  options: { seed?: number } = {},
): RunSummary[] {
  const verdict = new Map(decisions.map((d) => [d.patchId, d]));
  const itemOf = new Map<string, ReviewItem>();
  for (const item of items) {
    for (const f of item.from) itemOf.set(`${f.run}\0${item.task}\0${f.attempt}`, item);
  }
  return runs.map((run, index) => {
    const scored = run.results.filter((r) => !isErrorRun(r));
    let accepted = 0;
    let edited = 0;
    let rejected = 0;
    let unreviewed = 0;
    let reviewMs = 0;
    const times: number[] = [];
    // A run counts as "passed" in the interval when a person accepted its patch unchanged.
    const asAccepted: EvalResult[] = [];
    for (const r of scored) {
      const item = r.passed ? itemOf.get(`${index}\0${r.id}\0${r.attempt ?? 1}`) : undefined;
      const d = item === undefined ? undefined : verdict.get(item.patchId);
      if (item !== undefined && d === undefined) unreviewed++;
      if (d?.verdict === "accept") accepted++;
      if (d?.verdict === "edit") edited++;
      if (d?.verdict === "reject") rejected++;
      if (d !== undefined) {
        reviewMs += d.ms;
        times.push(d.ms);
      }
      asAccepted.push({ ...r, passed: d?.verdict === "accept" });
    }
    const interval = passInterval(
      asAccepted,
      options.seed === undefined ? {} : { seed: options.seed },
    );
    const costUsd = run.results.reduce((s, r) => s + (r.costUsd ?? 0), 0);
    times.sort((a, b) => a - b);
    return {
      dir: run.dir,
      agent: run.agent,
      model: run.model,
      attempted: run.results.length,
      scored: scored.length,
      testsPassed: scored.filter((r) => r.passed).length,
      accepted,
      edited,
      rejected,
      unreviewed,
      ...(interval === undefined
        ? {}
        : {
            acceptRate: {
              rate: interval.rate,
              low: interval.low,
              high: interval.high,
              tasks: interval.tasks,
            },
          }),
      costUsd,
      costIncomplete: run.results.some((r) => r.costUsd === undefined || r.costIncomplete === true),
      ...(accepted === 0 ? {} : { costPerAccepted: costUsd / accepted }),
      reviewMs,
      ...(times.length === 0 ? {} : { medianReviewMs: quantile(times, 0.5) }),
      ...(accepted === 0 ? {} : { reviewMsPerAccepted: reviewMs / accepted }),
    };
  });
}

const pct = (x: number) => `${Math.round(x * 100)}%`;
const usd = (x: number | undefined, incomplete = false) =>
  x === undefined ? "—" : `${incomplete ? "≥ " : ""}$${x.toFixed(2)}`;
const secs = (ms: number | undefined) => (ms === undefined ? "—" : `${Math.round(ms / 1000)} s`);
const mins = (ms: number | undefined) =>
  ms === undefined ? "—" : `${(ms / 60_000).toFixed(1)} min`;

/**
 * The review times are a person's reading time (pure): a person gave the verdicts, and none came
 * from piped input. A model's review, or answers prepared elsewhere and piped in, measure only
 * how fast the verdicts were entered.
 */
export function reviewTimesCount(review: Pick<ReviewFile, "reviewer" | "decisions">): boolean {
  return (
    (review.reviewer ?? "human") === "human" && review.decisions.every((d) => d.input !== "piped")
  );
}

const REVIEWER_TEXT: Record<Reviewer, string> = {
  human: "a person",
  model: "an AI model",
  "model-checked": "an AI model, with each verdict checked by a person",
};

/** The summary as Markdown (pure): one column per run folder. */
export function reviewMarkdown(summaries: readonly RunSummary[], review: ReviewFile): string {
  const name = (s: RunSummary) => `${s.agent} (${s.model})`;
  const tasks = Math.max(0, ...summaries.map((s) => s.acceptRate?.tasks ?? 0));
  const times = reviewTimesCount(review);
  const row = (label: string, cell: (s: RunSummary) => string) =>
    `| ${label} | ${summaries.map(cell).join(" | ")} |`;
  const lines = [
    "# Blind review of repo-task patches",
    "",
    `Reviewed by ${REVIEWER_TEXT[review.reviewer ?? "human"]}: ${review.decisions.length} distinct patches, in a random order (seed ${review.seed}), with no agent named. Identical patches of a task count once.`,
    "",
    `| | ${summaries.map(name).join(" | ")} |`,
    `| --- | ${summaries.map(() => "---").join(" | ")} |`,
    row("Runs (scored / attempted)", (s) => `${s.scored} / ${s.attempted}`),
    row(
      "Tests passed",
      (s) => `${s.testsPassed} (${s.scored === 0 ? "—" : pct(s.testsPassed / s.scored)})`,
    ),
    row("**Accepted unchanged**", (s) =>
      s.acceptRate === undefined
        ? String(s.accepted)
        : `**${s.accepted} (${pct(s.acceptRate.rate)}; 95% ${pct(s.acceptRate.low)}–${pct(s.acceptRate.high)})**`,
    ),
    row("Accepted after edits", (s) => String(s.edited)),
    row("Rejected", (s) => String(s.rejected)),
    row("Not reviewed yet", (s) => String(s.unreviewed)),
    row("Cost of all runs", (s) => usd(s.costUsd, s.costIncomplete)),
    row("Cost per accepted patch", (s) => usd(s.costPerAccepted, s.costIncomplete)),
    ...(times
      ? [
          row("Median review time per patch", (s) => secs(s.medianReviewMs)),
          row("Review time per accepted patch", (s) => mins(s.reviewMsPerAccepted)),
        ]
      : []),
    "",
    `A run that failed its tests counts as not accepted. Error runs (the provider failed) are left out. The interval is a cluster bootstrap over ${tasks} task(s)${tasks < 20 ? ": with so few tasks it is a rough guide" : ""}.`,
  ];
  if (!times) {
    lines.push(
      "",
      "Review time is not shown: the verdicts did not come from a person reading at the terminal, so the times measure only how fast they were entered.",
    );
  }
  if (review.decisions.some((d) => d.reference)) {
    const n = review.decisions.filter((d) => d.reference).length;
    lines.push("", `The reviewer looked at the upstream fix before ${n} of the verdicts.`);
  }
  return `${lines.join("\n")}\n`;
}
