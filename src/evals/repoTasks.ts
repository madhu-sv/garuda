import { mkdirSync, mkdtempSync, realpathSync } from "node:fs";
import { mkdir, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, sep } from "node:path";
import { z } from "zod";
import { git, shellWord } from "../jobs/git.js";
import { MANIFEST, TEST_PATH, tail } from "../jobs/proof.js";
import { cleanArgs, LINK_CANDIDATES } from "../jobs/worktree.js";
import { DEFAULT_ENV_ALLOWLIST } from "../permissions/engine.js";
import { denyAround } from "../permissions/sandboxPaths.js";
import type { Executor } from "../sandbox/types.js";
import { TOOLCHAIN_ENV } from "./toolchains.js";
import type { EvalTask } from "./types.js";

/**
 * Benchmark your repo (0.12, W3): eval tasks from the repository's own history. A recent commit
 * that changed code and tests becomes a task: start at its parent, add the commit's test changes,
 * give its message as the task, and pass when the tests pass with the test files unchanged
 * ("visible tests", as SWE-bench does). A candidate is kept only when the tests fail at the parent
 * and pass at the commit. The suite is saved in `.garuda/evals/repo-suite.json`.
 */

export const REPO_SUITE_FILE = join(".garuda", "evals", "repo-suite.json");
export const DEFAULT_COMMITS = 200;
export const DEFAULT_MAX_TASKS = 30;
export const MAX_TASK_FILES = 10;
/** Most time for one test run while the suite is built. */
const BUILD_TEST_TIMEOUT_MS = 5 * 60_000;

const testFile = z.object({ path: z.string(), content: z.string().nullable() });
const taskSchema = z.object({
  id: z.string(),
  sha: z.string(),
  base: z.string(),
  subject: z.string(),
  prompt: z.string(),
  tests: z.array(testFile),
  /** The check: the test command for this task's test files. Absent: the suite's test command. */
  check: z.string().optional(),
});
const suiteSchema = z.object({
  version: z.literal(1),
  root: z.string(),
  head: z.string(),
  createdAt: z.string(),
  testCommand: z.string(),
  tasks: z.array(taskSchema),
});

export type RepoTaskSpec = z.infer<typeof taskSchema>;
export type RepoSuite = z.infer<typeof suiteSchema>;

/** A commit with the files it changed. */
export interface CommitInfo {
  sha: string;
  subject: string;
  body: string;
  files: { path: string; added?: number; removed?: number }[];
}

/** Docs: they do not count toward the file limit, and no test needs them. */
export const DOC_PATH = /\.(md|mdx|rst|txt|adoc)$|(^|\/)docs?\//i;
const PACKAGE_JSON = /(^|\/)package\.json$/;

/**
 * Why a commit is not a candidate, or undefined when it is one (pure). A changed package.json is
 * not a reason here: `dependencyChange` checks its diff (a version or a script change is fine).
 */
export function skipReason(commit: CommitInfo): string | undefined {
  const { files } = commit;
  if (files.length === 0) return "no files";
  const code = files.filter((f) => !DOC_PATH.test(f.path));
  if (code.length > MAX_TASK_FILES) return `more than ${MAX_TASK_FILES} files`;
  if (files.some((f) => f.added === undefined)) return "a binary file";
  if (files.some((f) => MANIFEST.test(f.path) && !PACKAGE_JSON.test(f.path))) {
    return "dependencies changed";
  }
  const tests = code.filter((f) => TEST_PATH.test(f.path));
  if (tests.length === 0) return "no test change";
  if (tests.length === code.length) return "only tests changed";
  return undefined;
}

/**
 * True when a package.json diff changes dependencies: a changed line in a dependencies block, or
 * a `"name": "version"` entry other than the package's own version (pure).
 */
export function dependencyChange(diff: string): boolean {
  for (const line of diff.split("\n")) {
    if (!/^[+-]/.test(line) || /^(\+\+\+|---)/.test(line)) continue;
    if (/[dD]ependencies"/.test(line)) return true;
    const entry = /^[+-]\s*"([^"]+)":\s*"[~^<>=]*\d/.exec(line);
    if (entry !== null && entry[1] !== "version") return true;
  }
  return false;
}

/** A JVM test source: the module's folder, then `src/test/<language>/`, then the class's path. */
const JVM_TEST_SOURCE =
  /^(?:(.+)\/)?src\/test\/(?:java|kotlin|groovy|scala)\/(.+)\.(?:java|kt|groovy|scala)$/;

/**
 * Gradle's form of `test` for some test files (pure; 0.22), or undefined when `command` is not a
 * Gradle test run or no file is a test class. Each class runs in its own module's test task
 * (`:test` for the root, `:picocli-codegen:test` for a module): a plain `test --tests X` runs in
 * every module and fails in each one where no test matches the filter. Other files (resources)
 * need no filter of their own.
 */
export function gradleTestTasks(command: string, files: readonly string[]): string | undefined {
  const words = command.trim().split(/\s+/);
  if (!/^(\.\/)?(gradlew|gradle)$/.test(words[0] ?? "")) return undefined;
  const at = words.indexOf("test");
  if (at < 1) return undefined;
  const byModule = new Map<string, string[]>();
  for (const file of files) {
    const m = JVM_TEST_SOURCE.exec(file);
    if (m === null) continue;
    const module = m[1] === undefined ? "" : `:${m[1].split("/").join(":")}`;
    const name = (m[2] as string).split("/").join(".");
    byModule.set(module, [...(byModule.get(module) ?? []), name]);
  }
  if (byModule.size === 0) return undefined;
  const tasks = [...byModule].map(([module, names]) =>
    [`${module}:test`, ...names.map((n) => `--tests ${shellWord(n)}`)].join(" "),
  );
  return [...words.slice(0, at), ...tasks, ...words.slice(at + 1)].join(" ");
}

/**
 * The test command for some test files (pure): `{files}` in the command takes them; pnpm, yarn,
 * npm, node --test, vitest, jest and pytest get them at the end; Gradle gets one test task per
 * module with `--tests` filters (0.22); other commands run whole.
 */
export function scopedTestCommand(command: string, files: readonly string[]): string {
  const list = files.map(shellWord).join(" ");
  if (command.includes("{files}")) return command.replaceAll("{files}", list);
  if (files.length === 0) return command;
  const gradle = gradleTestTasks(command, files);
  if (gradle !== undefined) return gradle;
  const c = command.trim();
  if (/^npm (run )?test$/.test(c)) return `${c} -- ${list}`;
  if (
    /^(pnpm|yarn)( run)? test$/.test(c) ||
    /^node --test$/.test(c) ||
    /^(npx |pnpm exec )?(vitest|jest)( run)?$/.test(c) ||
    /-m pytest( -q)?$|^pytest( -q)?$/.test(c)
  ) {
    return `${c} ${list}`;
  }
  return c;
}

/** The task text: the commit message, and where the tests are (visible tests). */
export function repoPrompt(
  commit: Pick<CommitInfo, "subject" | "body">,
  tests: readonly string[],
): string {
  return [
    commit.subject.trim(),
    ...(commit.body.trim() === "" ? [] : ["", commit.body.trim()]),
    "",
    `The tests for this change are already in the project: ${tests.join(", ")}. Make the change so that they pass. Do not change these test files.`,
  ].join("\n");
}

/** Recent commits on HEAD (no merges), newest first, with their files and line counts. */
export async function recentCommits(
  executor: Executor,
  root: string,
  options: { commits?: number; since?: string; grep?: string } = {},
): Promise<CommitInfo[]> {
  const log = await git(executor, root, [
    "log",
    "--no-merges",
    "--format=%H%x00%s%x00%b%x1e",
    `-n${options.commits ?? DEFAULT_COMMITS}`,
    ...(options.since === undefined ? [] : [`--since=${options.since}`]),
    // 0.22: only commits whose message matches, for example the bug fixes.
    ...(options.grep === undefined
      ? []
      : ["--regexp-ignore-case", "--extended-regexp", `--grep=${options.grep}`]),
    "HEAD",
  ]);
  const out: CommitInfo[] = [];
  for (const entry of log.stdout.split("\x1e")) {
    const [sha = "", subject = "", body = ""] = entry.replace(/^\n/, "").split("\0");
    if (!/^[0-9a-f]{40,64}$/.test(sha)) continue;
    const stat = await git(executor, root, ["show", "--no-renames", "--numstat", "--format=", sha]);
    const files = stat.stdout
      .split("\n")
      .map((line) => /^(\d+|-)\t(\d+|-)\t(.+)$/.exec(line))
      .filter((m): m is RegExpExecArray => m !== null)
      .map((m) =>
        m[1] === "-"
          ? { path: m[3] as string }
          : { path: m[3] as string, added: Number(m[1]), removed: Number(m[2]) },
      );
    out.push({ sha, subject, body, files });
  }
  return out;
}

/** A worktree of `root` at `commit` in a new temp folder, with node_modules and venvs linked. */
export async function taskWorktree(
  executor: Executor,
  root: string,
  commit: string,
): Promise<string> {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "garuda-repo-task-")));
  await git(executor, root, ["worktree", "add", "--detach", "--quiet", dir, commit]);
  for (const name of LINK_CANDIDATES) {
    try {
      await symlink(join(root, name), join(dir, name), "dir");
    } catch {
      // Not in the checkout, or already there.
    }
  }
  return dir;
}

/**
 * The project at `commit` for an eval run (0.18.1), with no link to the project's history: the
 * files of the commit, checked out through a temporary index, in a new repository with one
 * commit. In a worktree, `git log --all` and the project's own folder held the answer: the
 * commit that the task asks for. node_modules and the virtual environments are links, as before.
 */
export async function isolatedTaskCopy(
  executor: Executor,
  root: string,
  commit: string,
): Promise<string> {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "garuda-repo-task-")));
  const indexDir = mkdtempSync(join(tmpdir(), "garuda-repo-index-"));
  try {
    const env = { GIT_INDEX_FILE: join(indexDir, "index") };
    await git(executor, root, ["read-tree", commit], { env });
    await git(executor, root, ["checkout-index", "--all", "--force", `--prefix=${dir}/`], { env });
  } finally {
    await rm(indexDir, { recursive: true, force: true });
  }
  await git(executor, dir, ["init", "--quiet"]);
  await git(executor, dir, ["add", "--all"]);
  await git(executor, dir, [
    "-c",
    "user.name=Garuda eval",
    "-c",
    "user.email=eval@garuda.invalid",
    "commit",
    "--quiet",
    "--no-verify",
    "--message",
    "The task's start",
  ]);
  for (const name of LINK_CANDIDATES) {
    try {
      await symlink(join(root, name), join(dir, name), "dir");
    } catch {
      // Not in the checkout, or already there.
    }
  }
  return dir;
}

/**
 * The reads to deny in an eval run of a repo task, besides "needed" reads (T15 step 3). The
 * checkout holds the commit that the task asks for, so a command must not read it, except the
 * links that the task copy uses. In the home folder, "needed" mode already denies it (only the
 * links' targets are readable). A checkout outside the home folder needs this rule: "needed" mode
 * covers only the home folder and other volumes. (0.18.1–0.18.2 denied the whole home folder here
 * except its hidden entries and `~/Library`; "needed" mode replaces that.)
 */
export function repoTaskReadDenials(root: string, home: string): string[] {
  const links = LINK_CANDIDATES.map((name) => join(root, name));
  const inHome = root === home || root.startsWith(`${home}${sep}`);
  return inHome ? [] : denyAround(root, links);
}

/**
 * Cache folders that test tools write in `node_modules` (0.18.2): Vite compiles a
 * `vitest.config.ts` into `.vite-temp`, Vitest keeps its results in `.vite`, Babel and others use
 * `.cache`. In a task copy, `node_modules` links to the project's own, which a command cannot
 * write: in the user's run, 10 of 30 tasks failed for both models before a test ran.
 * `.vitest` (T15 step 4): Vitest 5 reads an API token from `~/Library/Application Support/vitest`
 * (Linux: `~/.local/share/vitest`) and else creates one in `node_modules/.vitest`. "Needed" reads
 * hide the first, so without the second every check failed (0 of 72 scored runs passed).
 */
export const NODE_MODULES_CACHES = [".vite-temp", ".vite", ".cache", ".vitest"];

/**
 * The cache folders of the project's `node_modules` that a repo task's commands may write, as real
 * paths (the sandbox matches real paths, and the task copy only links to them). Each is made
 * first: a Linux sandbox can only bind a folder that exists. None without `node_modules`.
 */
export function repoTaskWritePaths(root: string): string[] {
  let modules: string;
  try {
    modules = realpathSync(join(root, "node_modules"));
  } catch {
    return [];
  }
  const out: string[] = [];
  for (const name of NODE_MODULES_CACHES) {
    const path = join(modules, name);
    try {
      mkdirSync(path, { recursive: true });
      out.push(path);
    } catch {
      // Cannot be made: the tools run without it, as before.
    }
  }
  return out;
}

export async function removeTaskWorktree(
  executor: Executor,
  root: string,
  dir: string,
): Promise<void> {
  await git(executor, root, ["worktree", "remove", "--force", dir], { check: false });
  await rm(dir, { recursive: true, force: true });
  await git(executor, root, ["worktree", "prune"], { check: false });
}

/** Write (or delete) the task's test files into a worktree. */
export async function applyTests(
  dir: string,
  tests: readonly RepoTaskSpec["tests"][number][],
): Promise<void> {
  for (const t of tests) {
    const file = join(dir, t.path);
    if (t.content === null) await rm(file, { force: true });
    else {
      await mkdir(dirname(file), { recursive: true });
      await writeFile(file, t.content);
    }
  }
}

/** Run the test command in a folder (on the host, as eval checks do): passed, and the output's end. */
export async function runTests(
  executor: Executor,
  dir: string,
  command: string,
): Promise<{ ok: boolean; tail: string }> {
  const result = await executor.run(command, {
    root: dir,
    sandbox: false,
    writePaths: [dir],
    denyWritePaths: [],
    denyReadPaths: [],
    network: false,
    envAllowlist: [...DEFAULT_ENV_ALLOWLIST, ...TOOLCHAIN_ENV],
    timeoutMs: BUILD_TEST_TIMEOUT_MS,
    maxOutputBytes: 20_000,
  });
  const output = `${result.stdout.text}${result.stderr.text}`;
  return {
    ok: result.exitCode === 0 && !result.timedOut,
    tail: result.timedOut ? "(stopped: too long)" : tail(output, 15),
  };
}

export interface BuildOptions {
  commits?: number;
  since?: string;
  /** 0.22: an extended regular expression that the commit message must match (no case). */
  grep?: string;
  maxTasks?: number;
  testCommand: string;
  onProgress?: (line: string) => void;
  /**
   * 0.18.2: the check at the commit as an eval runs it (a task copy, in the sandbox). A task that
   * passes on the host but not there can never pass in an eval: in the user's run, the sandbox
   * tests could not start a sandbox inside the sandbox.
   */
  evalCheck?: (sha: string, check: string) => Promise<{ ok: boolean; tail: string }>;
}

/**
 * Build the suite: each candidate must fail at its parent (with its tests added) and pass at the
 * commit. Stops at `maxTasks`. Returns the suite and the count of candidates checked.
 */
export async function buildRepoSuite(
  executor: Executor,
  root: string,
  options: BuildOptions,
): Promise<{
  suite: RepoSuite;
  checked: number;
  skipped: Record<string, number>;
  /** The first failure at a commit: the tests may not run in a worktree on this machine. */
  failure?: { sha: string; command: string; tail: string };
  /** The first commit whose tests pass on the host but fail as an eval runs them. */
  evalFailure?: { sha: string; command: string; tail: string };
}> {
  const say = options.onProgress ?? (() => {});
  const head = (await git(executor, root, ["rev-parse", "HEAD"])).stdout.trim();
  const commits = await recentCommits(executor, root, {
    ...(options.commits === undefined ? {} : { commits: options.commits }),
    ...(options.since === undefined ? {} : { since: options.since }),
    ...(options.grep === undefined ? {} : { grep: options.grep }),
  });
  const skipped: Record<string, number> = {};
  const skip = (why: string) => {
    skipped[why] = (skipped[why] ?? 0) + 1;
  };
  const tasks: RepoTaskSpec[] = [];
  let checked = 0;
  let failure: { sha: string; command: string; tail: string } | undefined;
  let evalFailure: { sha: string; command: string; tail: string } | undefined;
  const max = options.maxTasks ?? DEFAULT_MAX_TASKS;
  for (const commit of commits) {
    if (tasks.length >= max) break;
    const why = skipReason(commit);
    if (why !== undefined) {
      skip(why);
      continue;
    }
    const parent = await git(
      executor,
      root,
      ["rev-parse", "--verify", "--quiet", `${commit.sha}^`],
      {
        check: false,
      },
    );
    if (parent.exitCode !== 0) {
      skip("the first commit (no parent)");
      continue;
    }
    if (commit.files.some((f) => PACKAGE_JSON.test(f.path))) {
      const diff = await git(
        executor,
        root,
        ["show", "--format=", commit.sha, "--", "package.json"],
        {
          check: false,
        },
      );
      if (dependencyChange(diff.stdout)) {
        skip("dependencies changed");
        continue;
      }
    }
    const base = parent.stdout.trim();
    const testPaths = commit.files
      .filter((f) => TEST_PATH.test(f.path) && !DOC_PATH.test(f.path))
      .map((f) => f.path);
    const tests: RepoTaskSpec["tests"] = [];
    for (const path of testPaths) {
      const shown = await git(executor, root, ["show", `${commit.sha}:${path}`], { check: false });
      tests.push({ path, content: shown.exitCode === 0 ? shown.stdout : null });
    }
    const runnable = tests.filter((t) => t.content !== null).map((t) => t.path);
    if (runnable.length === 0) {
      skip("only deletes tests");
      continue;
    }
    // Only the commit's test files: faster than the whole suite, and other tests that fail on this
    // machine (or in a worktree) do not hide the task.
    const check = scopedTestCommand(options.testCommand, runnable);
    checked++;
    say(`checking ${commit.sha.slice(0, 7)} ${commit.subject}`);
    const dir = await taskWorktree(executor, root, base);
    try {
      await applyTests(dir, tests);
      if ((await runTests(executor, dir, check)).ok) {
        skip("the tests already pass at the parent");
        continue;
      }
      await git(executor, dir, ["checkout", "--quiet", "--", "."], { check: false });
      await git(executor, dir, cleanArgs(), { check: false });
      await git(executor, dir, ["checkout", "--quiet", "--detach", commit.sha]);
      const atCommit = await runTests(executor, dir, check);
      if (!atCommit.ok) {
        skip("the tests fail at the commit");
        failure ??= { sha: commit.sha, command: check, tail: atCommit.tail };
        continue;
      }
    } finally {
      await removeTaskWorktree(executor, root, dir);
    }
    if (options.evalCheck !== undefined) {
      const inEval = await options.evalCheck(commit.sha, check);
      if (!inEval.ok) {
        skip("the tests fail as an eval runs them (a task copy, in the sandbox)");
        evalFailure ??= { sha: commit.sha, command: check, tail: inEval.tail };
        continue;
      }
    }
    tasks.push({
      id: `repo-${commit.sha.slice(0, 7)}`,
      sha: commit.sha,
      base,
      subject: commit.subject,
      prompt: repoPrompt(commit, testPaths),
      tests,
      check,
    });
    say(`kept ${commit.sha.slice(0, 7)} (${tasks.length}/${max})`);
  }
  return {
    suite: {
      version: 1,
      root,
      head,
      createdAt: new Date().toISOString(),
      testCommand: options.testCommand,
      tasks,
    },
    checked,
    skipped,
    ...(failure === undefined ? {} : { failure }),
    ...(evalFailure === undefined ? {} : { evalFailure }),
  };
}

export async function saveRepoSuite(suite: RepoSuite): Promise<string> {
  const file = join(suite.root, REPO_SUITE_FILE);
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, `${JSON.stringify(suite, null, 2)}\n`, { mode: 0o600 });
  return file;
}

export async function loadRepoSuite(root: string): Promise<RepoSuite | undefined> {
  let text: string;
  try {
    text = await readFile(join(root, REPO_SUITE_FILE), "utf8");
  } catch {
    return undefined;
  }
  const parsed = suiteSchema.safeParse(JSON.parse(text));
  if (!parsed.success) throw new Error(`${REPO_SUITE_FILE}: ${z.prettifyError(parsed.error)}`);
  return parsed.data;
}

/** The suite's tasks for the eval runner: the worktree, the tests, the check, the protected files. */
export function repoEvalTasks(suite: RepoSuite): EvalTask[] {
  return suite.tasks.map((t) => ({
    id: t.id,
    title: t.subject,
    prompt: t.prompt,
    files: {},
    check: t.check ?? suite.testCommand,
    protect: t.tests.filter((f) => f.content !== null).map((f) => f.path),
    solution: {},
    repo: { root: suite.root, base: t.base, sha: t.sha, tests: t.tests },
  }));
}
