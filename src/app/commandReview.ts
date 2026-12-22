import type { AuditLogger } from "../audit/logger.js";
import { cleanText } from "../mcp/sanitize.js";
import { DEFAULT_ENV_ALLOWLIST } from "../permissions/engine.js";
import type { ExecPolicy, ExecResult, Executor } from "../sandbox/types.js";
import { type FileChange, SnapshotError, type SnapshotStore } from "../undo/snapshots.js";
import type { Asker, Offer } from "./offer.js";

/**
 * Review mode (docs/lld/bounded-changes.md): the default in the chat and in editors. A sandboxed
 * command runs in the project, as in direct mode. Garuda compares the project files before and
 * after it (the snapshots of /undo), and when files changed, the user sees the diff and keeps the
 * changes or puts the files back.
 *
 * Why: "edits ask first" did not hold for `sed -i` and scripts. On real repositories, half of the
 * Sonnet 5.5 runs changed a source file by a command only. Staged mode asks before the change, but
 * a commit or an install stays in its copy, so it cannot be the default.
 *
 * Only the model's bash calls are reviewed: not the user's own `!` commands, hooks, or Garuda's
 * checks; not commands outside the sandbox (the user approved those one by one).
 */

/** A snapshot after a command that takes longer than this turns the review off for the session. */
export const SLOW_REVIEW_MS = 3_000;
/** Most characters of the diff in the question. The file list always has every folder. */
const MAX_DIFF_CHARS = 60_000;
/** Most file lines in the question. */
const MAX_FILE_LINES = 50;
/** Most lines of the command in the question: the diff matters, the chat shows the whole call. */
const MAX_COMMAND_LINES = 3;

/** Folders that tools write, whatever the project: no question when git does not track them. */
const TOOL_FOLDERS = new Set([
  ".build",
  ".dart_tool",
  ".gradle",
  ".mypy_cache",
  ".next",
  ".pytest_cache",
  ".ruff_cache",
  ".turbo",
  "DerivedData",
  "__pycache__",
  "node_modules",
]);
/** Usual output folders, but also possible names for sources: only in a git repository. */
const OUTPUT_FOLDERS = new Set(["build", "coverage", "dist", "target"]);

export type ReviewChoice = "keep" | "session" | "back";

/** What the edit rules say about one path: the review follows the same rules as edit_file. */
export type EditRule = "allow" | "ask" | "deny";

export interface CommandReviewOptions {
  root: string;
  executor: Executor;
  store: SnapshotStore;
  asker: Asker;
  /** The permission engine's answer for an edit of this path (root-relative). */
  editRule: (path: string) => EditRule;
  audit?: AuditLogger | undefined;
  onNotice?: ((text: string) => void) | undefined;
  /** For tests. */
  slowMs?: number;
}

export interface Reviewed {
  result: ExecResult;
  /** For the model: what the user did with the changes. */
  note?: string;
}

export class CommandReview {
  private off = false;
  private keepAll = false;
  private queue: Promise<unknown> = Promise.resolve();

  constructor(private readonly options: CommandReviewOptions) {}

  /** Run a command of the model, then let the user review the project files it changed. */
  run(
    command: string,
    policy: ExecPolicy,
    exec: () => Promise<ExecResult>,
    signal: AbortSignal,
  ): Promise<Reviewed> {
    if (!this.reviews(policy)) return exec().then((result) => ({ result }));
    // One at a time: two commands at once could not be told apart.
    const next = this.queue.then(() => this.reviewed(command, exec, signal));
    this.queue = next.catch(() => {});
    return next;
  }

  /** Sandboxed, with the project writable. Plan mode and a job's write scope are not. */
  private reviews(policy: ExecPolicy): boolean {
    return (
      !this.off &&
      !this.keepAll &&
      policy.sandbox &&
      policy.writeScope === undefined &&
      policy.writePaths.includes(this.options.root)
    );
  }

  private async reviewed(
    command: string,
    exec: () => Promise<ExecResult>,
    signal: AbortSignal,
  ): Promise<Reviewed> {
    if (this.off || this.keepAll) return { result: await exec() };
    const { store } = this.options;
    let pre: string;
    let head: string;
    try {
      [pre, head] = [await store.take(signal), await this.head()];
    } catch (error) {
      if (signal.aborted) throw error;
      this.turnOff((error as Error).message);
      return { result: await exec() };
    }
    const result = await exec();
    // The user stopped the command: no question on top. /undo takes its changes back.
    if (signal.aborted || result.aborted) return { result };
    try {
      const started = Date.now();
      const post = await store.take(signal);
      const slow = Date.now() - started;
      const note = post === pre ? undefined : await this.review(command, pre, post, head, signal);
      if (slow > (this.options.slowMs ?? SLOW_REVIEW_MS)) {
        this.turnOff(`listing the files took ${(slow / 1000).toFixed(1)} s`);
      }
      return { result, ...(note === undefined ? {} : { note }) };
    } catch (error) {
      if (signal.aborted) return { result };
      if (!(error instanceof SnapshotError)) throw error;
      this.turnOff(error.message);
      return { result };
    }
  }

  private async review(
    command: string,
    pre: string,
    post: string,
    head: string,
    signal: AbortSignal,
  ): Promise<string | undefined> {
    const { store, asker, editRule } = this.options;
    const all = await store.changes(pre, post, signal);
    const { changes, output } = await this.withoutOutput(all);
    if (changes.length === 0) return undefined;
    const rules = changes.map((c) => ({ path: c.path, rule: editRule(c.path) }));
    if (rules.every((r) => r.rule === "allow")) return undefined;

    const denied = rules.filter((r) => r.rule === "deny").map((r) => r.path);
    const moved = (await this.head()) !== head;
    const offer = reviewOffer({
      command,
      changes,
      output,
      denied,
      moved,
      diff: await store.patch(pre, post, undefined, signal),
    });
    const choice = await asker.choose(offer, signal);
    // A stop at the question is not an answer: the files stay, and /undo takes them back.
    if (signal.aborted) return undefined;
    await this.options.audit?.logPermissionDecision({
      tool: "command_review",
      target: { kind: "command", command },
      readOnly: false,
      decision:
        choice === "back"
          ? { allowed: false, by: "user", reason: "The user put the files back." }
          : { allowed: true, by: "user" },
      userChoice: choice === "keep" ? "once" : choice === "session" ? "session" : "deny",
    });
    const files = `${changes.length} file${changes.length === 1 ? "" : "s"}`;
    if (choice === "session") this.keepAll = true;
    if (choice !== "back") return `The user reviewed and kept the command's changes (${files}).`;

    const back = await store.putBack(
      pre,
      post,
      changes.map((c) => c.path),
      signal,
    );
    if (back.length > 0) {
      const which = back.slice(0, 5).map(clean).join(", ");
      const why = `these files changed again after the command: ${which}${back.length > 5 ? ", …" : ""}`;
      this.options.onNotice?.(`Garuda put nothing back, because ${why}. Look at /diff.`);
      return `The user did not want the command's changes, but Garuda could not put the files back (${why}). Do not go on with them: ask the user what to do.`;
    }
    return `The user did not want the command's changes and put the files back (${files}): the project files are as before the command.${moved ? " The command's git commit or branch change is still there." : ""} Do not make the same change another way. Ask what to do instead.`;
  }

  /** Split off build output that git does not track, so a build in a new project asks nothing. */
  private async withoutOutput(
    all: readonly FileChange[],
  ): Promise<{ changes: FileChange[]; output: number }> {
    const folders = new Map<string, string>();
    for (const { path } of all) {
      const parts = path.split("/");
      const at = parts.slice(0, -1).findIndex((p) => TOOL_FOLDERS.has(p) || OUTPUT_FOLDERS.has(p));
      if (at >= 0) folders.set(path, parts.slice(0, at + 1).join("/"));
    }
    if (folders.size === 0) return { changes: [...all], output: 0 };
    const generated = new Set<string>();
    const inGit = (await this.git("rev-parse --is-inside-work-tree")).trim() === "true";
    for (const folder of new Set(folders.values())) {
      const name = folder.slice(folder.lastIndexOf("/") + 1);
      if (!inGit) {
        if (TOOL_FOLDERS.has(name)) generated.add(folder);
        continue;
      }
      const tracked = await this.git(`ls-files -- ${word(`:(literal)${folder}`)} | head -n 1`);
      if (tracked.trim() === "") generated.add(folder);
    }
    const changes = all.filter((c) => !generated.has(folders.get(c.path) ?? ""));
    return { changes, output: all.length - changes.length };
  }

  /** The project's commit and branch: a command can move them, and "put back" does not. */
  private async head(): Promise<string> {
    return this.git("rev-parse -q --verify HEAD; git symbolic-ref -q HEAD");
  }

  /** Read-only git in the project's own repository. Empty when there is none. */
  private async git(args: string): Promise<string> {
    const policy: ExecPolicy = {
      root: this.options.root,
      sandbox: false,
      writePaths: [],
      denyWritePaths: [],
      denyReadPaths: [],
      network: false,
      envAllowlist: [...DEFAULT_ENV_ALLOWLIST],
      timeoutMs: 10_000,
      maxOutputBytes: 100_000,
    };
    // The project's config must not start a program of its own (core.fsmonitor).
    const result = await this.options.executor.run(`git -c core.fsmonitor=false ${args}`, policy);
    return result.stdout.text;
  }

  private turnOff(why: string): void {
    this.off = true;
    this.options.onNotice?.(
      `Garuda does not review the changes of commands in this session: ${why.replace(/\.$/, "")}. Commands still run in the sandbox. Use /diff to see what they changed.`,
    );
  }
}

interface ReviewFacts {
  command: string;
  changes: readonly FileChange[];
  /** Build output files that the command also wrote. */
  output: number;
  /** Changed files that a deny rule or the team policy closes for edits. */
  denied: readonly string[];
  /** The command moved the project's git HEAD (a commit, a branch switch). */
  moved: boolean;
  diff: string;
}

/** The question after a command that changed project files. */
export function reviewOffer(facts: ReviewFacts): Offer<ReviewChoice> {
  const { changes, output, denied, moved } = facts;
  const lines = facts.command.trim().split("\n");
  const command =
    lines.length > MAX_COMMAND_LINES
      ? [...lines.slice(0, MAX_COMMAND_LINES), `… (${lines.length - MAX_COMMAND_LINES} more lines)`]
      : lines;
  const n = changes.length;
  const diff =
    facts.diff.length > MAX_DIFF_CHARS
      ? `${facts.diff.slice(0, MAX_DIFF_CHARS)}\n… (the diff is cut)`
      : facts.diff;
  const text = [
    `$ ${command.join("\n  ")}`,
    "",
    `${n} file${n === 1 ? "" : "s"}:`,
    ...changes.slice(0, MAX_FILE_LINES).map((c) => `  ${c.status.padEnd(8)} ${clean(c.path)}`),
    ...(n > MAX_FILE_LINES ? [`  … and ${n - MAX_FILE_LINES} more`] : []),
    ...(output > 0 ? [`Also build output that git does not track: ${output} files.`] : []),
    ...(denied.length > 0
      ? [`! A rule denies edits to: ${denied.slice(0, 5).map(clean).join(", ")}`]
      : []),
    ...(moved
      ? ["! The command also made a commit or changed the branch. Put back restores files only."]
      : []),
    "",
    diff.replace(/\n$/, ""),
  ];
  return {
    id: "command.review",
    title: "The command changed project files",
    question: "Keep these changes?",
    preview: text.join("\n"),
    choices: [
      { id: "keep", label: "Keep" },
      { id: "session", label: "Keep, and do not ask about commands again in this session" },
      { id: "back", label: "Put the files back" },
    ],
  };
}

const clean = (path: string) => cleanText(path).replace(/\n/g, " ");

/** One shell word. */
function word(text: string): string {
  return `'${text.replace(/'/g, "'\\''")}'`;
}
