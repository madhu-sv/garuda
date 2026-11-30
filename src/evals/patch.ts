import { rm, stat } from "node:fs/promises";
import { git } from "../jobs/git.js";
import type { Executor } from "../sandbox/types.js";

/**
 * The patch of one repo-task run (0.22; docs/lld/evals.md, "Blind review"). A repo task's copy is
 * a git repository whose one commit is the task's start (`isolatedTaskCopy`); its tests are
 * applied after that commit. The patch is the run's changed files against that commit, so a
 * reviewer sees what a maintainer would get, with the tests the task gave left out.
 */

/** A run that changed more files than this has no patch: no one reviews it unchanged. */
export const MAX_PATCH_FILES = 200;

/** The task copy's start commit, or undefined when `root` is not a git repository. */
export async function startCommit(host: Executor, root: string): Promise<string | undefined> {
  const r = await git(host, root, ["rev-parse", "HEAD"], { check: false });
  const sha = r.stdout.trim();
  return r.exitCode === 0 && /^[0-9a-f]{40,64}$/.test(sha) ? sha : undefined;
}

/**
 * Write the diff of `paths` (the run's changed files) against `base` to `out`. True when a patch
 * was written. The agent may have staged or committed its work: the index takes every path's
 * current state, and the diff compares the index with `base`, so both cases give the same patch.
 */
export async function writeRunPatch(
  host: Executor,
  root: string,
  base: string,
  paths: readonly string[],
  out: string,
): Promise<boolean> {
  if (paths.length === 0 || paths.length > MAX_PATCH_FILES) return false;
  for (const path of paths) {
    // One path at a time: a path that is neither on disk nor in the index (removed with
    // `git rm`) makes `git add` fail for every path in the same call.
    await git(host, root, ["add", "--all", "--", `:(literal)${path}`], { check: false });
  }
  const r = await git(
    host,
    root,
    [
      "diff",
      "--cached",
      "--binary",
      "--no-color",
      "--no-ext-diff",
      "--no-renames",
      `--output=${out}`,
      base,
      "--",
      ...paths.map((p) => `:(literal)${p}`),
    ],
    { check: false },
  );
  const size = await stat(out).then(
    (s) => s.size,
    () => 0,
  );
  if (r.exitCode === 0 && size > 0) return true;
  await rm(out, { force: true });
  return false;
}
