import { realpathSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createInterface } from "node:readline";
import {
  type Decision,
  loadReviewRun,
  newReview,
  parseReviewFile,
  pending,
  REVIEWERS,
  type Reviewer,
  type ReviewFile,
  type ReviewItem,
  reviewItems,
  reviewMarkdown,
  summarizeReview,
  VERDICT_TEXT,
  type Verdict,
} from "../evals/review.js";
import { git } from "../jobs/git.js";
import { HostExecutor } from "../sandbox/host.js";
import { runInTerminal } from "../sandbox/terminal.js";

/**
 * `garuda eval review <run>...` (0.22): the blind review of repo-task patches. Each passing run's
 * patch appears once, in a random order, with the task's text and no agent name. The reviewer
 * gives a verdict; the time from the patch on the screen to the verdict is recorded. The review
 * is saved after each verdict, so `--resume` continues it.
 */

export interface ReviewCommandOptions {
  resume?: string;
  seed?: number;
  /** --reviewer (0.22): human (default), model, or model-checked. */
  reviewer?: string;
}

const KEYS =
  "[a] accept unchanged  [e] accept after edits  [r] reject  [u] upstream fix  [v] view again  [s] skip  [q] quit";

/** A diff in colour for a terminal (pure). */
export function colorDiff(patch: string, color: boolean): string {
  if (!color) return patch;
  return patch
    .split("\n")
    .map((line) => {
      if (/^(\+\+\+|---|diff --git)/.test(line)) return `\x1b[1m${line}\x1b[0m`;
      if (line.startsWith("+")) return `\x1b[32m${line}\x1b[0m`;
      if (line.startsWith("-")) return `\x1b[31m${line}\x1b[0m`;
      if (line.startsWith("@@")) return `\x1b[36m${line}\x1b[0m`;
      return line;
    })
    .join("\n");
}

/** The patch's size (pure): files, added and removed lines. */
export function patchSize(patch: string): { files: number; added: number; removed: number } {
  const lines = patch.split("\n");
  return {
    files: lines.filter((l) => l.startsWith("diff --git ")).length,
    added: lines.filter((l) => l.startsWith("+") && !l.startsWith("+++")).length,
    removed: lines.filter((l) => l.startsWith("-") && !l.startsWith("---")).length,
  };
}

export async function runReviewCommand(
  dirs: readonly string[],
  options: ReviewCommandOptions,
): Promise<number> {
  let review: ReviewFile | undefined;
  let reviewDir: string;
  let runDirs = dirs.map((d) => resolve(d));
  const reviewer = options.reviewer ?? "human";
  if (!(REVIEWERS as readonly string[]).includes(reviewer)) {
    process.stderr.write(`--reviewer must be one of: ${REVIEWERS.join(", ")}.\n`);
    return 1;
  }
  try {
    if (options.resume !== undefined) {
      reviewDir = resolve(options.resume);
      review = parseReviewFile(await readFile(join(reviewDir, "review.json"), "utf8"));
      if (runDirs.length === 0) runDirs = review.runs.map((r) => r.dir);
    } else {
      if (runDirs.length < 1) {
        process.stderr.write("Give one or more eval run folders: garuda eval review <run> <run>\n");
        return 1;
      }
      const id = new Date().toISOString().replace(/[-:]/g, "").replace("T", "-").slice(0, 15);
      reviewDir = resolve(".garuda", "evals", `review-${id}`);
    }
    const runs = await Promise.all(runDirs.map((d) => loadReviewRun(d)));
    const items = await reviewItems(runs);
    review ??= newReview(
      runs,
      items,
      options.seed ?? Math.floor(Math.random() * 2 ** 31),
      reviewer as Reviewer,
    );
    if (options.reviewer !== undefined) review.reviewer = reviewer as Reviewer;
    const input = process.stdin.isTTY === true ? "terminal" : "piped";
    if (input === "piped") {
      process.stderr.write(
        "The answers do not come from a terminal: the review times will not count as a person's reading time.\n",
      );
    }
    await mkdir(reviewDir, { recursive: true });
    const save = async () => {
      await writeFile(join(reviewDir, "review.json"), `${JSON.stringify(review, null, 2)}\n`);
      const summaries = summarizeReview(runs, items, review?.decisions ?? [], {
        seed: review?.seed ?? 1,
      });
      await writeFile(
        join(reviewDir, "summary.json"),
        `${JSON.stringify({ seed: review?.seed, summaries }, null, 2)}\n`,
      );
      await writeFile(
        join(reviewDir, "review.md"),
        reviewMarkdown(summaries, review as ReviewFile),
      );
    };
    await save();
    const queue = pending(review, items);
    process.stderr.write(
      `${items.length} distinct passing patches from ${runs.length} run folder(s); ${queue.length} to review.\nThe agent is not shown. Saved after each verdict in ${reviewDir}\n`,
    );
    const upstream = await upstreamFixes();
    const rl = lineAsker(process.stdin, process.stderr);
    try {
      for (let i = 0; i < queue.length; i++) {
        const item = queue[i] as ReviewItem;
        const decision = await reviewOne(rl, item, {
          n: review.decisions.length + 1,
          of: items.length,
          upstream: upstream.get(item.task),
        });
        if (decision === "quit") break;
        if (decision === "skip") {
          queue.push(item);
          if (queue.slice(i + 1).every((q) => q === item)) break;
          continue;
        }
        review.decisions.push({ ...decision, input });
        await save();
      }
    } finally {
      rl.close();
    }
    process.stdout.write(`\n${await readFile(join(reviewDir, "review.md"), "utf8")}`);
    process.stdout.write(`\nReview: ${reviewDir}\n`);
    return 0;
  } catch (error) {
    process.stderr.write(`${(error as Error).message}\n`);
    return 1;
  }
}

/** Lines from the reviewer, one per question; none buffered is lost (piped input), and undefined at the end. */
export interface Asker {
  question(prompt: string): Promise<string | undefined>;
  close(): void;
}

export function lineAsker(input: NodeJS.ReadableStream, output: NodeJS.WritableStream): Asker {
  const rl = createInterface({ input, terminal: false });
  const lines: string[] = [];
  const waiting: ((line: string | undefined) => void)[] = [];
  let ended = false;
  rl.on("line", (line) => {
    const next = waiting.shift();
    if (next === undefined) lines.push(line);
    else next(line);
  });
  rl.on("close", () => {
    ended = true;
    for (const w of waiting.splice(0)) w(undefined);
  });
  return {
    question(prompt) {
      output.write(prompt);
      const line = lines.shift();
      if (line !== undefined) return Promise.resolve(line);
      if (ended) return Promise.resolve(undefined);
      return new Promise((done) => waiting.push(done));
    },
    close: () => rl.close(),
  };
}

async function reviewOne(
  rl: Asker,
  item: ReviewItem,
  at: { n: number; of: number; upstream: (() => Promise<string>) | undefined },
): Promise<Decision | "skip" | "quit"> {
  const size = patchSize(item.patch);
  const tty = process.stdout.isTTY === true;
  const show = async () => {
    process.stdout.write(
      `\n\x1b[1mPatch ${at.n} of ${at.of}\x1b[0m · task ${item.task} · ${size.files} file(s), +${size.added} −${size.removed}\n\n`,
    );
    await page(colorDiff(item.patch, tty), tty);
  };
  await show();
  let reference = false;
  const started = Date.now();
  for (;;) {
    const line = await rl.question(`\n${KEYS}\n> `);
    if (line === undefined) return "quit";
    const answer = line.trim().toLowerCase();
    const verdict: Verdict | undefined =
      answer === "a" ? "accept" : answer === "e" ? "edit" : answer === "r" ? "reject" : undefined;
    if (verdict !== undefined) {
      const ms = Date.now() - started;
      const note = ((await rl.question("Note (Enter for none): ")) ?? "").trim();
      process.stderr.write(`Saved: ${VERDICT_TEXT[verdict]}.\n`);
      return {
        patchId: item.patchId,
        task: item.task,
        verdict,
        ms,
        reference,
        ...(note === "" ? {} : { note }),
        at: new Date().toISOString(),
      };
    }
    if (answer === "s") return "skip";
    if (answer === "q") return "quit";
    if (answer === "v") await show();
    else if (answer === "u") {
      if (at.upstream === undefined) {
        process.stderr.write(
          "No upstream fix: run the review in the project that has the repo suite.\n",
        );
      } else {
        reference = true;
        await page(colorDiff(await at.upstream(), tty), tty);
      }
    }
  }
}

/** Print a text, through $PAGER (less -R) when it is longer than the terminal. */
async function page(text: string, tty: boolean): Promise<void> {
  const rows = process.stdout.rows ?? 40;
  if (!tty || text.split("\n").length < rows - 6) {
    process.stdout.write(`${text}\n`);
    return;
  }
  const dir = await mkdtemp(join(tmpdir(), "garuda-review-"));
  try {
    const file = join(dir, "patch.diff");
    await writeFile(file, text);
    const pager = (process.env.PAGER ?? "less -R").split(/\s+/).filter((w) => w !== "");
    const r = runInTerminal([...pager, file]);
    if (r.error !== undefined) process.stdout.write(`${text}\n`);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

/**
 * The upstream fix of each task in this project's repo suite: the commit's diff without its test
 * files, which the agent had. Only when the review runs in the project.
 */
async function upstreamFixes(): Promise<Map<string, () => Promise<string>>> {
  const out = new Map<string, () => Promise<string>>();
  const host = new HostExecutor();
  const top = await git(host, process.cwd(), ["rev-parse", "--show-toplevel"], { check: false });
  if (top.exitCode !== 0) return out;
  const root = realpathSync(top.stdout.trim());
  const { loadRepoSuite } = await import("../evals/repoTasks.js");
  const suite = await loadRepoSuite(root).catch(() => undefined);
  for (const t of suite?.tasks ?? []) {
    const tests = t.tests.map((f) => `:(exclude,literal)${f.path}`);
    out.set(t.id, async () => {
      const r = await git(
        host,
        root,
        [
          "show",
          "--no-color",
          "--no-ext-diff",
          "--format=Upstream fix %h: %s%n",
          t.sha,
          "--",
          ".",
          ...tests,
        ],
        { check: false },
      );
      return r.exitCode === 0 ? r.stdout : `git show ${t.sha} failed: ${r.stderr.trim()}`;
    });
  }
  return out;
}
