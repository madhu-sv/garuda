import { existsSync, readdirSync, readFileSync } from "node:fs";
import { extname, join } from "node:path";
import { noTestsReason, parseTestCount } from "../app/receipt.js";
import type { LanguageProfile } from "../lang/profiles.js";
import type { CheckResult, JobResult, JobVerdict } from "./job.js";

/**
 * Proof of work (0.11, W2). A job's report shows the tests before and after the job, risk flags
 * from the change, and a review of the diff by the same model in a second role: a principal
 * engineer who knows the project's stack. The verdict says whether the branch is ready to merge or
 * needs a look. Everything here is pure except `detectTestCommand` (it reads files).
 */

/** One test run in the job's worktree, in the sandbox. */
export interface TestRun {
  exitCode: number | null;
  timedOut: boolean;
  durationMs: number;
  /** The last lines of the output. */
  tail: string;
}

export interface RiskFlag {
  /** "stop": the branch is not ready whatever the review says. "look": the reviewer and the user should check it. */
  level: "stop" | "look";
  text: string;
}

export type Verdict = "ready" | "needs-look";

/** Lines of test output kept in the report. */
export const TEST_TAIL_LINES = 30;
/** Characters of the diff that the reviewer reads; a longer diff is cut, with the file list kept. */
export const REVIEW_DIFF_CHARS = 60_000;

/**
 * The project's test command, or undefined: a `test` script in package.json (pnpm, yarn or npm
 * by the lock file; not npm's placeholder), else the language profile's test command.
 */
export function detectTestCommand(
  root: string,
  profiles: readonly LanguageProfile[],
): string | undefined {
  try {
    const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8")) as {
      scripts?: Record<string, unknown>;
    };
    const test = pkg.scripts?.test;
    if (typeof test === "string" && test.trim() !== "" && !test.includes("no test specified")) {
      if (existsSync(join(root, "pnpm-lock.yaml"))) return "pnpm test";
      if (existsSync(join(root, "yarn.lock"))) return "yarn test";
      return "npm test";
    }
  } catch {
    // No package.json, or a broken one: try the profiles.
  }
  if (profiles[0] !== undefined) return profiles[0].test;
  // Live test (0.11): a plain Node project with node:test files and no test script.
  return hasNodeTests(root) ? "node --test" : undefined;
}

/** `*.test.{js,mjs,cjs}` in the root or in `test/` (Node's own test runner finds them). */
function hasNodeTests(root: string): boolean {
  const isTest = (name: string) => /\.test\.[cm]?js$/.test(name);
  for (const dir of [root, join(root, "test")]) {
    try {
      if (readdirSync(dir).some(isTest)) return true;
    } catch {
      // No such folder.
    }
  }
  return false;
}

/**
 * Why a successful test run ran no test (review, 2026-11), from its output's last lines: the
 * runner's words, or a count of 0. Undefined when it failed, or when tests ran.
 */
export function noTestsRan(run: TestRun | undefined): string | undefined {
  if (run === undefined || run.timedOut) return undefined;
  const reason = noTestsReason(run.tail, run.exitCode);
  if (reason !== undefined) return reason;
  return run.exitCode === 0 && parseTestCount(run.tail)?.total === 0 ? "0 tests" : undefined;
}

/** A test run's summary for the report and the reviewer. */
export function testSummary(run: TestRun | undefined): string {
  if (run === undefined) return "not run";
  if (run.timedOut) return `stopped after ${Math.round(run.durationMs / 1000)} s (too long)`;
  const none = noTestsRan(run);
  if (none !== undefined) return `no tests ran (${none}) in ${Math.round(run.durationMs / 1000)} s`;
  return `${run.exitCode === 0 ? "pass" : `fail (exit code ${run.exitCode})`} in ${Math.round(run.durationMs / 1000)} s`;
}

/** The run succeeded and ran tests: a run with no test does not pass (review, 2026-11). */
export const passed = (run: TestRun | undefined) =>
  run !== undefined && !run.timedOut && run.exitCode === 0 && noTestsRan(run) === undefined;

/** Test files by path (0.11; also the repo benchmark, 0.12). */
export const TEST_PATH =
  /(^|\/)(tests?|__tests__|spec)\/|\.(test|spec)\.[cm]?[jt]sx?$|(^|\/)test_[^/]*\.py$|_test\.(py|go)$|(^|\/)src\/test\//;
/** Dependency manifests and lock files by path. */
export const MANIFEST =
  /(^|\/)(package\.json|pnpm-lock\.yaml|package-lock\.json|yarn\.lock|pyproject\.toml|requirements[^/]*\.txt|poetry\.lock|uv\.lock|pom\.xml|build\.gradle(\.kts)?|go\.mod|go\.sum|Cargo\.toml|Cargo\.lock|Gemfile(\.lock)?)$/;
const DELIVERY =
  /(^|\/)(\.github\/workflows\/|\.gitlab-ci\.yml$|Dockerfile$|docker-compose[^/]*\.ya?ml$|\.env)/;

/** Risk flags from the job's result and its test runs (pure). */
export function riskFlags(input: {
  result: Pick<JobResult, "stopReason" | "files" | "denied" | "error" | "commit">;
  test?: string;
  before?: TestRun;
  after?: TestRun;
}): RiskFlag[] {
  const { result, test, before, after } = input;
  const flags: RiskFlag[] = [];
  if (result.stopReason !== "done") {
    flags.push({
      level: "stop",
      text: `The job did not finish: it stopped with "${result.stopReason}".`,
    });
  }
  if (result.error !== undefined) flags.push({ level: "stop", text: `Error: ${result.error}` });
  if (test === undefined) {
    flags.push({ level: "look", text: "No test command: nothing proves the change works." });
  } else if (after !== undefined && noTestsRan(after) !== undefined) {
    flags.push({
      level: "stop",
      text: `The test command ran no test after the job (${noTestsRan(after)}): nothing proves the change works.`,
    });
  } else if (after !== undefined && !passed(after)) {
    flags.push({
      level: "stop",
      text: passed(before)
        ? "The tests passed before the job and fail after it."
        : "The tests fail after the job (they failed before it too).",
    });
  } else if (after !== undefined && before !== undefined && !passed(before)) {
    flags.push({
      level: "look",
      text: "The tests failed before the job and pass after it: check that the change is why.",
    });
  }
  const tests = result.files.filter((f) => TEST_PATH.test(f.path));
  const deletedTests = tests.filter((f) => f.status === "deleted");
  if (deletedTests.length > 0) {
    flags.push({
      level: "look",
      text: `Test files deleted: ${deletedTests.map((f) => f.path).join(", ")}.`,
    });
  }
  const changedTests = tests.filter((f) => f.status === "modified");
  if (changedTests.length > 0) {
    flags.push({
      level: "look",
      text: `Existing tests changed: ${changedTests.map((f) => f.path).join(", ")}. Check that they still test what they did.`,
    });
  }
  const manifests = result.files.filter((f) => MANIFEST.test(f.path));
  if (manifests.length > 0) {
    flags.push({
      level: "look",
      text: `Dependencies or build files changed: ${manifests.map((f) => f.path).join(", ")}.`,
    });
  }
  const delivery = result.files.filter((f) => DELIVERY.test(f.path));
  if (delivery.length > 0) {
    flags.push({
      level: "look",
      text: `CI, container or environment files changed: ${delivery.map((f) => f.path).join(", ")}.`,
    });
  }
  const lines = result.files.reduce((n, f) => n + (f.added ?? 0) + (f.removed ?? 0), 0);
  if (result.files.length > 20 || lines > 500) {
    flags.push({
      level: "look",
      text: `A large change: ${result.files.length} files, ${lines} lines.`,
    });
  }
  if (result.denied.length > 0) {
    flags.push({
      level: "look",
      text: `${result.denied.length} call(s) were denied: the job may be incomplete.`,
    });
  }
  return flags;
}

const LANGUAGES: Readonly<Record<string, string>> = {
  ts: "TypeScript",
  tsx: "TypeScript",
  mts: "TypeScript",
  cts: "TypeScript",
  js: "JavaScript",
  jsx: "JavaScript",
  mjs: "JavaScript",
  cjs: "JavaScript",
  py: "Python",
  java: "Java",
  kt: "Kotlin",
  go: "Go",
  rs: "Rust",
  rb: "Ruby",
  cs: "C#",
  swift: "Swift",
  php: "PHP",
  scala: "Scala",
  sql: "SQL",
};

/** The stack for the reviewer's role: languages of the changed files, then the profiles. */
export function stackOf(
  files: readonly { path: string }[],
  profiles: readonly LanguageProfile[],
): string[] {
  const out = new Set<string>();
  for (const f of files) {
    const language = LANGUAGES[extname(f.path).slice(1).toLowerCase()];
    if (language !== undefined) out.add(language);
  }
  for (const p of profiles) out.add(p.label);
  return [...out];
}

/** The reviewer's role (the system prompt): a principal engineer and domain expert. */
export function reviewerSystem(stack: readonly string[]): string {
  const expert = stack.length === 0 ? "this codebase" : `${stack.join(", ")} and this codebase`;
  return [
    `You are a principal engineer and a domain expert in ${expert}. A staff engineer made the change below`,
    "as an unattended job, from a plan that the user approved. You review it before the user merges it.",
    "Check, in this order: correctness and edge cases; that the change does what the plan says, no more and",
    "no less; that tests prove it (new behaviour tested, no test weakened); security and data risks; the",
    "project's conventions. Judge only what the diff and the facts show. Do not invent problems; say what",
    "you cannot see.",
    "",
    "Answer in exactly this form:",
    "VERDICT: ready | needs a look",
    "SUMMARY: one sentence",
    "FINDINGS:",
    "- [high|medium|low] path:line: the problem and the fix",
    '(or "- none")',
  ].join("\n");
}

/** The reviewer's input: the request, the plan, the facts and the diff (cut to a size). */
export function reviewPrompt(input: {
  prompt: string;
  files: JobResult["files"];
  test?: string;
  before?: TestRun;
  after?: TestRun;
  flags: readonly RiskFlag[];
  diff: string;
}): string {
  const diff =
    input.diff.length <= REVIEW_DIFF_CHARS
      ? input.diff
      : `${input.diff.slice(0, REVIEW_DIFF_CHARS)}\n[… the diff is cut here; ${input.diff.length - REVIEW_DIFF_CHARS} more characters]`;
  return [
    "<job>",
    input.prompt.trim(),
    "</job>",
    "",
    "<facts>",
    `Files: ${input.files.map((f) => `${f.status} ${f.path} (+${f.added ?? "?"} −${f.removed ?? "?"})`).join("; ") || "none"}`,
    `Tests (${input.test ?? "no test command"}): before the job ${testSummary(input.before)}; after it ${testSummary(input.after)}`,
    ...(input.after !== undefined && !passed(input.after)
      ? [`Test output after the job:\n${input.after.tail}`]
      : []),
    `Risk flags: ${input.flags.length === 0 ? "none" : input.flags.map((f) => f.text).join(" ")}`,
    "</facts>",
    "",
    "<diff>",
    diff,
    "</diff>",
  ].join("\n");
}

/** The reviewer's verdict and text. No "VERDICT:" line counts as "needs a look". */
export function parseReview(text: string): { verdict: Verdict; text: string } {
  const m = /^\s*VERDICT:\s*(ready|needs a look)\b/im.exec(text);
  return { verdict: m?.[1]?.toLowerCase() === "ready" ? "ready" : "needs-look", text: text.trim() };
}

/**
 * P0 3: a check passed. The test command (the check "tests") must also have run tests (review,
 * 2026-11); another check only has to end with exit code 0 in time.
 */
export function checkPassed(check: Pick<CheckResult, "id" | "after">, test?: string): boolean {
  const run = check.after;
  if (run === undefined || run.timedOut || run.exitCode !== 0) return false;
  return check.id === "tests" || (test !== undefined && test === (check as CheckResult).run)
    ? passed(run)
    : true;
}

/** P0 3: what the verdict rests on. */
export interface VerdictInput {
  /** The turn did not end done: stopped, a limit, a crash, an error. */
  stopped?: string;
  flags: readonly RiskFlag[];
  checks: readonly CheckResult[];
  /** The job's test command, to know which check is "tests". */
  test?: string;
  review: Verdict | undefined;
  reviewFailed?: boolean;
  /** The branch head is not the commit the checks ran on. */
  moved?: boolean;
}

/**
 * The job's verdict (P0 3, docs/lld/jobs-p0.md), in this order: a stopped job is "saved" on its
 * branch, never "ready"; a failed, skipped or stale required check, a STOP flag, a failed or
 * negative review gives "needs a look"; else "ready". `open` says, in words, what keeps it from
 * "ready". A review that was asked for but failed is never "ready" (Codex review of 1370184).
 */
export function decideVerdict(input: VerdictInput): { verdict: JobVerdict; open: string[] } {
  const open: string[] = [];
  if (input.stopped !== undefined) {
    open.push(`The job stopped before it finished (${input.stopped}).`);
  }
  for (const c of input.checks) {
    if (!c.required || checkPassed(c, input.test)) continue;
    open.push(
      c.after === undefined
        ? `The required check "${c.id}" did not run.`
        : `The required check "${c.id}" failed: ${testSummary(c.after)}.`,
    );
  }
  if (input.moved === true) {
    open.push("The branch changed after the checks ran: they did not check its last commit.");
  }
  for (const f of input.flags) {
    if (f.level === "stop" && !(input.stopped !== undefined && /did not finish/.test(f.text))) {
      open.push(f.text);
    }
  }
  if (input.reviewFailed === true) open.push("The review failed, so nobody reviewed the diff.");
  else if (input.review === "needs-look") open.push("The review found something to look at.");
  else if (input.review === undefined && input.flags.some((f) => f.level === "look")) {
    open.push("No review, and the risk flags ask for a look.");
  }
  if (input.stopped !== undefined) return { verdict: "saved", open };
  return { verdict: open.length === 0 ? "ready" : "needs-look", open };
}

/** The verdict in words, for the report, the digest, the brief and the notification. */
export function verdictText(verdict: JobVerdict | undefined): string {
  return verdict === "ready"
    ? "ready to merge"
    : verdict === "saved"
      ? "saved on a branch"
      : verdict === "needs-look"
        ? "needs a look"
        : "no verdict";
}

/**
 * The job's verdict before P0 3, from flags and the review only. Kept for callers that have no
 * checks; `decideVerdict` is the rule.
 */
export function jobVerdict(
  flags: readonly RiskFlag[],
  review: Verdict | undefined,
  reviewFailed = false,
): Verdict {
  const decided = decideVerdict({
    flags,
    checks: [],
    review,
    ...(reviewFailed ? { reviewFailed } : {}),
  }).verdict;
  return decided === "ready" ? "ready" : "needs-look";
}

/** The last lines of a text. */
export function tail(text: string, lines = TEST_TAIL_LINES): string {
  const all = text.trimEnd().split("\n");
  return all.length <= lines
    ? all.join("\n")
    : `[… ${all.length - lines} lines]\n${all.slice(-lines).join("\n")}`;
}
