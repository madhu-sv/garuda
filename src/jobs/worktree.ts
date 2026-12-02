import { createHash } from "node:crypto";
import { existsSync, lstatSync, realpathSync } from "node:fs";
import { mkdir, rm, symlink } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, dirname, join } from "node:path";
import { inWriteScope } from "../permissions/writeScope.js";
import type { Executor } from "../sandbox/types.js";
import { type GitResult, git, hostCommand, JobGitError } from "./git.js";
import type { Job, JobResult } from "./job.js";

/**
 * The job's own checkout (0.7): a git worktree on the branch garuda/job-<id>, in
 * ~/.garuda/worktrees/<project>-<hash>/<id>. The user's checkout, index and uncommitted work stay as
 * they are; the job's changes land as one commit on its branch.
 */

/**
 * Ignored folders that a job needs to build and test. Each job gets its own copy-on-write copy
 * (wishlist P0 2); where the file system cannot clone, a link to the checkout's folder, as before.
 */
export const LINK_CANDIDATES = ["node_modules", ".venv", "venv"];

/** Garuda's own files, never part of the job's commit. */
const NEVER_COMMIT = [
  ".garuda/sessions",
  ".garuda/index",
  ".garuda/evals",
  ".garuda/jobs",
  ".garuda/audit.jsonl",
];

export function worktreeDir(root: string, id: string, home: string = homedir()): string {
  const hash = createHash("sha256").update(root).digest("hex").slice(0, 8);
  return join(home, ".garuda", "worktrees", `${basename(root)}-${hash}`, id);
}

export interface JobBase {
  commit: string;
  /** True when the base holds uncommitted changes of tracked files (`git stash create`). */
  uncommitted: boolean;
  /** Untracked files that the job will not see. */
  untracked: number;
}

/** Where the job starts: HEAD, or HEAD plus the uncommitted changes of tracked files. */
export async function jobBase(executor: Executor, root: string): Promise<JobBase> {
  const head = await git(executor, root, ["rev-parse", "--verify", "HEAD"], { check: false });
  if (head.exitCode !== 0) {
    throw new JobGitError("A job needs a git repository with at least one commit.");
  }
  const commit = head.stdout.trim();
  const stash = (await git(executor, root, ["stash", "create"])).stdout.trim();
  const untracked = (
    await git(executor, root, ["ls-files", "--others", "--exclude-standard"])
  ).stdout
    .split("\n")
    // Garuda's own files (sessions, jobs) are not the user's work.
    .filter((l) => l !== "" && !l.startsWith(".garuda/")).length;
  if (stash === "") return { commit, uncommitted: false, untracked };
  // A plain commit of the stash's tree on HEAD: the branch history stays linear.
  const tree = `${stash}^{tree}`;
  const base = await git(executor, root, [
    "commit-tree",
    tree,
    "-p",
    commit,
    "-m",
    "Garuda job base: uncommitted changes at scheduling time",
  ]);
  return { commit: base.stdout.trim(), uncommitted: true, untracked };
}

/**
 * `git clean` that keeps the linked folders. A link is a symlink, not a folder, so a
 * "node_modules/" line in .gitignore does not keep it: clean -fd would remove it.
 */
export function cleanArgs(links: readonly string[] = LINK_CANDIDATES): string[] {
  return ["clean", "-fdq", ...links.flatMap((name) => ["-e", `/${name}`])];
}

/** The ignored folders of the checkout that the worktree should link to. */
export function linkCandidates(root: string): string[] {
  return LINK_CANDIDATES.filter((name) => {
    try {
      return lstatSync(join(root, name)).isDirectory();
    } catch {
      return false;
    }
  });
}

/** How a job got one of the checkout's ignored folders (wishlist P0 2). */
export interface PreparedLink {
  name: string;
  /** "copy": the job's own clone, in the worktree. "link": a symlink to the checkout's folder. */
  mode: "copy" | "link";
  /** The real path the job's commands may write: the copy, or the checkout's folder. */
  path: string;
}

/**
 * Make a copy-on-write clone of a folder: an APFS clone on macOS (`cp -cR`), a reflink on Linux
 * (`cp -R --reflink=always`). False when the file system cannot clone; nothing is left behind.
 * `--reflink=always` and `-c` fail instead of copying every byte, which a large `node_modules`
 * on ext4 would make slow and big.
 */
export type CloneFolder = (executor: Executor, source: string, target: string) => Promise<boolean>;

export const cloneFolder: CloneFolder = async (executor, source, target) => {
  const argv =
    process.platform === "darwin"
      ? ["cp", "-cR", source, target]
      : ["cp", "-R", "--reflink=always", "--no-dereference", source, target];
  const result = await hostCommand(executor, dirname(target), argv, {
    check: false,
    timeoutMs: 10 * 60_000,
  });
  const ok = result.exitCode === 0;
  if (!ok) await rm(target, { recursive: true, force: true });
  return ok;
};

/**
 * Create the worktree on the job branch (or reuse it after an earlier run), and give it the ignored
 * folders: a clone of each (P0 2: parallel jobs never share a writable cache), or a link to the
 * checkout's folder where no clone is possible. A folder from an earlier run stays as it is.
 */
export async function prepareWorktree(
  executor: Executor,
  job: Job,
  signal?: AbortSignal,
  clone: CloneFolder = cloneFolder,
): Promise<{ links: PreparedLink[] }> {
  if (!existsSync(join(job.worktree, ".git"))) {
    await mkdir(join(job.worktree, ".."), { recursive: true, mode: 0o700 });
    const branch = await git(
      executor,
      job.root,
      ["rev-parse", "--verify", `refs/heads/${job.branch}`],
      { check: false, ...(signal === undefined ? {} : { signal }) },
    );
    const args =
      branch.exitCode === 0
        ? ["worktree", "add", job.worktree, job.branch]
        : ["worktree", "add", "-b", job.branch, job.worktree, job.base];
    await git(executor, job.root, args, signal === undefined ? {} : { signal });
  }
  const links: PreparedLink[] = [];
  for (const name of job.links) {
    const source = join(job.root, name);
    const target = join(job.worktree, name);
    if (!existsSync(source)) continue;
    let present: "copy" | "link" | undefined;
    try {
      present = lstatSync(target).isSymbolicLink() ? "link" : "copy";
    } catch {
      present = undefined;
    }
    if (present === undefined) {
      present = (await clone(executor, source, target)) ? "copy" : "link";
      if (present === "link") await symlink(source, target, "dir");
    }
    links.push({
      name,
      mode: present,
      path: realpathSync(present === "copy" ? target : source),
    });
  }
  return { links };
}

/**
 * The exclude pathspecs for `git add` (P0 2): Garuda's files and the job's folders. A path that
 * exists and that git ignores is left out: git adds no ignored file anyway, and `add` fails on a
 * pathspec that names an existing ignored folder (a cloned `node_modules` under "node_modules/";
 * a link was a symlink, which a "dir/" pattern does not match).
 */
async function addExcludes(executor: Executor, job: Job): Promise<string[]> {
  const out: string[] = [];
  for (const path of [...NEVER_COMMIT, ...job.links]) {
    if (existsSync(join(job.worktree, path))) {
      const ignored = await git(executor, job.worktree, ["check-ignore", "-q", "--", path], {
        check: false,
      });
      if (ignored.exitCode === 0) continue;
    }
    out.push(`:(exclude)${path}`);
  }
  return out;
}

/**
 * Commit the job's changes on its branch (no hooks), without Garuda's own files and the links.
 * Returns the commit id, or undefined when nothing changed.
 */
export async function commitJob(
  executor: Executor,
  job: Job,
  message: string,
): Promise<string | undefined> {
  const exclude = await addExcludes(executor, job);
  await git(executor, job.worktree, ["add", "-A", "--", ".", ...exclude]);
  const staged = await git(executor, job.worktree, ["diff", "--cached", "--quiet"], {
    check: false,
  });
  if (staged.exitCode === 0) return undefined;
  await git(executor, job.worktree, ["commit", "--no-verify", "-q", "-m", message]);
  return (await git(executor, job.worktree, ["rev-parse", "HEAD"])).stdout.trim();
}

/**
 * The changed paths in the job's worktree that are outside its write scope (0.17, review T6),
 * before the commit. Garuda's own files and the links are left out, as in the commit. Ignored files
 * are not in a commit, so they do not count.
 */
export async function outsideScope(executor: Executor, job: Job): Promise<string[]> {
  if (job.writeScope === undefined) return [];
  const exclude = [...NEVER_COMMIT, ...job.links].map((p) => `:(exclude)${p}`);
  const status = await git(executor, job.worktree, [
    "status",
    "--porcelain=v1",
    "-z",
    "--untracked-files=all",
    "--no-renames",
    "--",
    ".",
    ...exclude,
  ]);
  const scope = job.writeScope;
  return status.stdout
    .split("\0")
    .filter((entry) => entry.length > 3)
    .map((entry) => entry.slice(3))
    .filter((path) => !inWriteScope(path, scope));
}

/** The files the job branch changed since its base, with line counts. */
export async function jobChanges(executor: Executor, job: Job): Promise<JobResult["files"]> {
  const range = [job.base, job.branch];
  const names = await git(executor, job.root, [
    "diff",
    "--no-renames",
    "--name-status",
    "-z",
    ...range,
  ]);
  const counts = await git(executor, job.root, [
    "diff",
    "--no-renames",
    "--numstat",
    "-z",
    ...range,
  ]);
  return parseChanges(names, counts);
}

function parseChanges(names: GitResult, counts: GitResult): JobResult["files"] {
  const lines = new Map<string, { added?: number; removed?: number }>();
  for (const entry of counts.stdout.split("\0")) {
    const m = /^(\d+|-)\t(\d+|-)\t(.*)$/s.exec(entry);
    if (m === null) continue;
    lines.set(m[3] as string, m[1] === "-" ? {} : { added: Number(m[1]), removed: Number(m[2]) });
  }
  const parts = names.stdout.split("\0").filter((p) => p !== "");
  const files: JobResult["files"] = [];
  for (let i = 0; i + 1 < parts.length; i += 2) {
    const code = parts[i];
    const path = parts[i + 1] as string;
    files.push({
      status: code === "A" ? "added" : code === "D" ? "deleted" : "modified",
      path,
      ...lines.get(path),
    });
  }
  return files;
}
