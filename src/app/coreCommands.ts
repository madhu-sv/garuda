import type { FileStat } from "../undo/snapshots.js";
import type { Runtime } from "./runtime.js";
import { formatTokens } from "./text.js";

/**
 * Chat commands that the core runs and every front end shows (goals step 2a, 2026-12): the
 * terminal, ACP and later the desktop app. Each returns data; the front end formats it. The
 * terminal keeps its colors and Ctrl-O; ACP sends Markdown.
 */
export const CORE_COMMANDS = ["undo", "redo", "diff", "compact"] as const;
export type CoreCommand = (typeof CORE_COMMANDS)[number];

export const CORE_COMMAND_DESCRIPTIONS: Readonly<Record<CoreCommand, string>> = {
  undo: "Undo the last turn: its file changes and its messages.",
  redo: "Redo the turn that /undo took back.",
  diff: "The file changes of this session; /diff last for the last turn; a path for one file.",
  compact: "Summarise the conversation to free context; text after it says what to keep.",
};

export const CORE_COMMAND_HINTS: Readonly<Partial<Record<CoreCommand, string>>> = {
  diff: "[last] [path]",
  compact: "[what to keep]",
};

export type CoreCommandResult =
  | { kind: "text"; level: "info" | "warn"; text: string }
  | {
      kind: "diff";
      scope: "session" | "last";
      path?: string;
      files: FileStat[];
      patch: string;
    };

export function isCoreCommand(name: string): name is CoreCommand {
  return (CORE_COMMANDS as readonly string[]).includes(name);
}

const info = (text: string): CoreCommandResult => ({ kind: "text", level: "info", text });
const warn = (text: string): CoreCommandResult => ({ kind: "text", level: "warn", text });

/** Run one core command. `arg` is the text after the command name, trimmed. */
export async function runCoreCommand(
  runtime: Runtime,
  name: CoreCommand,
  arg: string,
  signal: AbortSignal,
): Promise<CoreCommandResult> {
  switch (name) {
    case "undo":
      return info(await runtime.undo(signal));
    case "redo":
      return info(await runtime.redo(signal));
    case "diff":
      return diffCommand(runtime, arg, signal);
    case "compact":
      return compactCommand(runtime, arg, signal);
  }
}

async function diffCommand(
  runtime: Runtime,
  arg: string,
  signal: AbortSignal,
): Promise<CoreCommandResult> {
  const words = arg === "" ? [] : arg.split(/\s+/);
  const scope = words[0] === "last" ? "last" : "session";
  const path = (scope === "last" ? words.slice(1) : words).join(" ");
  const result = await runtime.diff(scope, path === "" ? undefined : path, signal);
  if ("problem" in result) return warn(result.problem);
  if (result.files.length === 0) {
    const where = result.path === undefined ? "" : ` in ${result.path}`;
    return info(`No file changed${where} ${diffSince(scope)}.`);
  }
  return {
    kind: "diff",
    scope,
    ...(result.path === undefined ? {} : { path: result.path }),
    files: result.files,
    patch: result.patch,
  };
}

function diffSince(scope: "session" | "last"): string {
  return scope === "last"
    ? "since the start of the last turn"
    : "since the first turn of this session";
}

/** The plain lines above a diff: what it covers, then one row per file (A/M/D, +added −removed). */
export function diffSummary(result: Extract<CoreCommandResult, { kind: "diff" }>): string[] {
  const where = result.path === undefined ? "" : ` in ${result.path}`;
  const plus = result.files.reduce((n, f) => n + (f.added ?? 0), 0);
  const minus = result.files.reduce((n, f) => n + (f.removed ?? 0), 0);
  const width = Math.max(...result.files.map((f) => f.path.length));
  const mark = { added: "A", modified: "M", deleted: "D" } as const;
  const rows = result.files.map((f) => {
    const counts =
      f.added === undefined
        ? "binary"
        : [f.added > 0 ? `+${f.added}` : "", f.removed ? `−${f.removed}` : ""]
            .filter(Boolean)
            .join(" ");
    return `  ${mark[f.status]} ${f.path.padEnd(width + 2)}${counts}`;
  });
  const n = result.files.length;
  return [
    `Changes${where} ${diffSince(result.scope)} (${n} file${n === 1 ? "" : "s"}, +${plus} −${minus}). Changes you made yourself count too.`,
    ...rows,
  ];
}

async function compactCommand(
  runtime: Runtime,
  focus: string,
  signal: AbortSignal,
): Promise<CoreCommandResult> {
  if (runtime.session === undefined) return info("No session yet: there is nothing to compact.");
  let result: Awaited<ReturnType<Runtime["compact"]>>;
  try {
    result = await runtime.compact(focus, signal);
  } catch (error) {
    return warn(
      signal.aborted
        ? "Compaction stopped. The conversation did not change."
        : `Compaction failed, and the conversation did not change: ${(error as Error).message}`,
    );
  }
  if (result === undefined) {
    return info(
      "Too little to compact: the last 4 steps always stay in full. Auto-compaction still runs when the context gets full.",
    );
  }
  const cost = result.costUsd === undefined ? "" : ` · $${result.costUsd.toFixed(4)}`;
  return info(
    `Context compacted: ${formatTokens(result.beforeTokens)} → about ${formatTokens(result.afterTokens)} tokens${cost}. The last 4 steps stay in full; /usage shows the session totals.`,
  );
}
