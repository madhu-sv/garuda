import { z } from "zod";
import { findBlockedReads, readsHint, readsKeepHint } from "../permissions/reads.js";
import { commandParts } from "../permissions/rules.js";
import type { ExecResult } from "../sandbox/types.js";
import type { Tool } from "./types.js";

export const BASH_DEFAULT_TIMEOUT_MS = 120_000;
export const BASH_MAX_TIMEOUT_MS = 600_000;

const input = z.object({
  command: z.string().min(1).describe("The bash command to run."),
  timeout_ms: z
    .number()
    .int()
    .min(1_000)
    .max(BASH_MAX_TIMEOUT_MS)
    .optional()
    .describe(`Timeout in milliseconds. Default: ${BASH_DEFAULT_TIMEOUT_MS}.`),
  outside_sandbox: z
    .boolean()
    .optional()
    .describe(
      "Run outside the sandbox, with network and writes anywhere. The user must approve. Use it only after the sandbox blocked the command.",
    ),
  is_daemon: z
    .boolean()
    .optional()
    .describe(
      "Run in the background as a daemon process (0.14). Returns immediately with daemonId and pid. Use process_manager to inspect logs or stop it.",
    ),
});

type Input = z.infer<typeof input>;

/** The command result plus short notes for the model about how it used bash. */
export type BashOutput =
  | (ExecResult & {
      hints: string[];
      daemon?: undefined;
      /** It ran in the OS sandbox (UX U1). */
      sandboxed?: boolean;
      /** Hosts that the network proxy blocked during the command (UX U1). */
      blockedHosts?: string[];
      blockedReads?: string[];
    })
  | {
      daemon: {
        id: string;
        pid?: number | undefined;
        command: string;
        status: "started" | "running";
      };
      hints: string[];
    };

/** Programs that only read files. A command made only of these should use the file tools. */
const READERS = new Set([
  "cat",
  "head",
  "tail",
  "less",
  "more",
  "ls",
  "tree",
  "find",
  "grep",
  "egrep",
  "fgrep",
  "rg",
  "wc",
  "file",
  "stat",
]);

/**
 * Remove a leading `cd <working root> &&` (or `;`): every call already starts in the root.
 * Models often add it with the absolute path, which only makes the command longer.
 */
export function stripRootCd(command: string, root: string): { command: string; stripped: boolean } {
  const roots = new Set([root, `${root}/`, ".", "./", "$(pwd)", "$PWD", "`pwd`"]);
  let rest = command.trimStart();
  let stripped = false;
  for (;;) {
    const match = /^cd\s+("([^"]*)"|'([^']*)'|(\S+))\s*(&&|;)\s*/.exec(rest);
    const target = match?.[2] ?? match?.[3] ?? match?.[4];
    if (match === null || target === undefined || !roots.has(target)) break;
    rest = rest.slice(match[0].length);
    stripped = true;
  }
  return { command: stripped && rest !== "" ? rest : command, stripped: stripped && rest !== "" };
}

/** Errors that a sandbox block gives: no network, or a write outside the allowed paths. */
const READER_HINT =
  "This command only reads files. Use read_file, glob and grep for that: they need no approval, and edit_file accepts only files that read_file has read.";

const SANDBOX_BLOCK =
  /Operation not permitted|Read-only file system|EROFS|EPERM|EAI_AGAIN|ENOTFOUND|ENETUNREACH|Network is unreachable|Could not resolve host|Temporary failure in name resolution|getaddrinfo/;

/**
 * Sandbox errors that a tool expects and goes past, so they say nothing about why a command failed
 * (T14 part 3): Flutter's startup script cannot write its engine stamp in the SDK on every run.
 * Without this, every failing `flutter test` (a failing test, say) got the hint below, which points
 * the model to an outside_sandbox run that it does not need.
 */
const HARMLESS_BLOCKS = /^.*\/bin\/cache\/engine\.stamp\.tmp\.\d+: Operation not permitted\s*$/gm;

/** A note when a failed command in the sandbox looks blocked by it. */
export function sandboxHint(
  result: ExecResult,
  allowlist = false,
  strict = false,
): string | undefined {
  if (result.exitCode === 0 || result.timedOut || result.aborted) return undefined;
  const output = `${result.stdout.text}\n${result.stderr.text}`.replace(HARMLESS_BLOCKS, "");
  if (!SANDBOX_BLOCK.test(output)) return undefined;
  const network = allowlist
    ? "it reaches only the hosts on the network allowlist, through Garuda's proxy"
    : "it has no network";
  const more = strict
    ? "In the strict profile no command runs outside the sandbox: if the command must have more, tell the user what it needs."
    : "If the command must have more, run it again with outside_sandbox: true. The user must approve.";
  return `The sandbox may have blocked this command: ${network}, and it can write only in the working root and temp folders. ${more}`;
}

/** The network allowlist (0.13): a note that names the hosts the proxy blocked. */
export function networkHint(
  blocked: readonly { host: string; port: number; reason: string }[],
  strict = false,
): string | undefined {
  if (blocked.length === 0) return undefined;
  const seen = [...new Map(blocked.map((b) => [`${b.host}:${b.port}`, b.reason])).values()];
  return `${seen.join(" ")} Commands in the sandbox reach only the hosts on the network allowlist. Do not work around it; if the host is needed, tell the user: they can add it to "network.allow" in .garuda/settings.json${strict ? "" : ", or approve outside_sandbox: true"}.`;
}

/** Notes for the model about the command it ran (see the system prompt for the same rules). */
export function commandHints(command: string, strippedCd: boolean): string[] {
  const hints: string[] = [];
  const programs = commandParts(command).map((part) => part.split(" ")[0] ?? "");
  if (strippedCd) {
    hints.push(
      "Garuda removed the leading `cd` to the working root: every bash call already starts there.",
    );
  }
  if (programs.length > 0 && programs.every((p) => READERS.has(p))) {
    hints.push(READER_HINT);
  } else if (programs.slice(1).some((p) => p === "head" || p === "tail")) {
    hints.push(
      "The exit code above comes from head or tail, not from your command. Do not pipe into them: Garuda already cuts long output.",
    );
  }
  return hints;
}

/** bash (F14): run a command through the Executor (N8). */
/**
 * bash (F14). `daemons` (0.14, off by default since the merge gate) adds `is_daemon` to the input and
 * one line to the description: the tool text stays the same for a whole session either way.
 */
export function createBashTool({
  daemons = false,
  strict = false,
}: {
  daemons?: boolean;
  /**
   * The strict profile (0.17): no `outside_sandbox` in the input, so the model does not see it; a
   * call that still sends it fails the input check.
   */
  strict?: boolean;
} = {}): Tool<Input, BashOutput> {
  const withDaemons = daemons ? input : input.omit({ is_daemon: true });
  return {
    name: "bash",
    description: [
      "Run a bash command. Each call starts in the working root; cd does not carry over to the next call.",
      `The default timeout is ${BASH_DEFAULT_TIMEOUT_MS / 1000} s. A timeout kills the command and its child processes.`,
      "The command gets no input (stdin is closed). Do not start interactive programs.",
      "Long output is cut in the middle. The result shows the exit code, stdout and stderr.",
      "Use read_file, glob and grep to look at files, not cat, ls, find or grep: they need no approval.",
      "Do not pipe into tail or head: the pipe hides the exit code, and long output is cut already.",
      ...(strict
        ? [
            "Commands run in the OS sandbox with no approval: no network (or only the hosts on the user's network allowlist), writes only in the working root and temp folders. No command runs outside the sandbox (strict profile).",
          ]
        : [
            "When Garuda has an OS sandbox, commands run in it with no approval: no network (or only the hosts on the user's network allowlist), writes only in the working root and temp folders.",
            "Otherwise the user must approve each command.",
          ]),
      ...(daemons
        ? [
            "To run long-running servers or background tasks, set is_daemon: true. Use process_manager to check logs or stop them.",
          ]
        : []),
    ].join("\n"),
    inputSchema: (strict
      ? withDaemons.omit({ outside_sandbox: true }).strict()
      : withDaemons) as unknown as typeof input,
    readOnly: false,
    runsCommands: true,

    // The user approves, and rules match, the command that will really run.
    async describe({ command, outside_sandbox, is_daemon }, { root, executor }) {
      const run = stripRootCd(command, root).command;
      const outside = !strict && outside_sandbox === true && executor?.isolation !== "none";
      return {
        target: { kind: "command", command: run, ...(outside ? { outsideSandbox: true } : {}) },
        preview: is_daemon === true ? `[daemon] ${run}` : run,
      };
    },

    async run(
      { command, timeout_ms, outside_sandbox, is_daemon },
      { executor, permissions, signal, root, review },
    ) {
      if (executor === undefined) throw new Error("No executor is configured, so bash cannot run.");
      if (strict && (outside_sandbox === true || executor.isolation === "none")) {
        throw new Error("The strict profile runs commands only in the OS sandbox.");
      }
      const sandboxed = executor.isolation !== "none" && outside_sandbox !== true;
      const policy = permissions.execPolicy(timeout_ms ?? BASH_DEFAULT_TIMEOUT_MS, {
        sandbox: sandboxed,
      });
      const { command: run, stripped } = stripRootCd(command, root);
      permissions.takeNetworkBlocks?.();

      if (is_daemon === true) {
        if (!daemons) throw new Error("Background processes are off (settings: daemons.enabled).");
        if (executor.daemons === undefined) {
          throw new Error("This executor does not support background daemon processes.");
        }
        const daemon = executor.daemons.spawn(run, policy);
        const hints = commandHints(run, stripped);
        return {
          daemon: {
            id: daemon.id,
            pid: daemon.pid,
            command: daemon.command,
            status: "started",
          },
          hints,
        };
      }

      const exec = () => executor.run(run, policy, { signal });
      const { result, note: reviewed } =
        review === undefined
          ? { result: await exec(), note: undefined }
          : await review.run(run, policy, exec, signal);
      const hints = commandHints(run, stripped);
      const blocks = sandboxed ? (permissions.takeNetworkBlocks?.() ?? []) : [];
      const network = sandboxed ? networkHint(blocks, strict) : undefined;
      if (network !== undefined) hints.push(network);
      // Reads only where needed (T15 step 2): name the blocked paths, and ask in chat.
      const blockedReads =
        sandboxed && policy.reads !== undefined
          ? findBlockedReads(`${result.stdout.text}\n${result.stderr.text}`, policy)
          : [];
      if (blockedReads.length > 0 && policy.reads !== undefined) {
        // The reader hint would invite a work-around of the blocked read (the user's probe, 0.20.1).
        const reader = hints.indexOf(READER_HINT);
        if (reader >= 0) hints.splice(reader, 1);
        const allowed = (await permissions.allowReads?.(blockedReads, signal)) ?? [];
        hints.push(readsHint(blockedReads, allowed, policy.reads.home));
        if (allowed.length > 0) hints.push(readsKeepHint(allowed, policy.reads.home));
      }
      const blocked =
        sandboxed && network === undefined && blockedReads.length === 0
          ? sandboxHint(result, policy.proxy !== undefined, strict)
          : undefined;
      if (blocked !== undefined) hints.push(blocked);
      if (result.staged !== undefined) hints.push(result.staged.note);
      if (reviewed !== undefined) hints.push(reviewed);
      // macOS (0.17, IPI-04): processes that left the command's process group.
      if (result.reaped !== undefined) {
        hints.push(
          `Garuda killed ${result.reaped} process${result.reaped === 1 ? "" : "es"} that left the command's process group and would have kept running after it.`,
        );
      }
      if (result.reapProblem !== undefined) {
        hints.push(
          `Garuda could not check for processes that left the command's process group (${result.reapProblem}). Such a process may still run, inside the sandbox.`,
        );
      }
      return {
        ...result,
        hints,
        sandboxed,
        blockedHosts: [...new Set(blocks.map((b) => b.host))],
        ...(blockedReads.length === 0 ? {} : { blockedReads }),
      };
    },

    commandFacts(result) {
      if ("daemon" in result && result.daemon !== undefined) return undefined;
      return {
        exitCode: result.exitCode,
        timedOut: result.timedOut,
        sandboxed: result.sandboxed ?? false,
        blockedHosts: result.blockedHosts ?? [],
        ...(result.blockedReads === undefined ? {} : { blockedReads: result.blockedReads }),
      };
    },

    toText(result) {
      const lines: string[] = [];
      if ("daemon" in result && result.daemon !== undefined) {
        lines.push(
          `Daemon process started in background: ${result.daemon.id}${result.daemon.pid !== undefined ? ` (pid: ${result.daemon.pid})` : ""}.`,
        );
        lines.push(`Command: ${result.daemon.command}`);
        lines.push(
          `Use process_manager with daemonId "${result.daemon.id}" to inspect logs, check status, or stop it.`,
        );
        for (const hint of result.hints) lines.push(`[Garuda: ${hint}]`);
        return lines.join("\n");
      }

      if (result.timedOut) lines.push("The command timed out and was killed.");
      else if (result.aborted) lines.push("The command was stopped by the user.");
      lines.push(
        result.exitCode === null
          ? `Exit: killed by ${result.signal ?? "a signal"}`
          : `Exit code: ${result.exitCode}`,
      );
      for (const [name, output] of [
        ["stdout", result.stdout],
        ["stderr", result.stderr],
      ] as const) {
        if (output.totalBytes === 0) continue;
        const note = output.truncated ? ` (truncated: ${output.totalBytes} bytes in total)` : "";
        lines.push(`<${name}${note}>\n${output.text.replace(/\n$/, "")}\n</${name}>`);
      }
      if (result.stdout.totalBytes === 0 && result.stderr.totalBytes === 0)
        lines.push("(no output)");
      for (const hint of result.hints) lines.push(`[Garuda: ${hint}]`);
      return lines.join("\n");
    },
  };
}

/** The product's bash: no background processes (they are opt-in). */
export const bashTool = createBashTool();
