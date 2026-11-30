import { constants as fsConstants, mkdirSync, realpathSync } from "node:fs";
import { copyFile, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { Runtime, type RuntimeOptions } from "../app/runtime.js";
import { git } from "../jobs/git.js";
import type { CodeIndexMode } from "../knowledge/mode.js";
import { DEFAULT_MAX_STEPS } from "../loop/limits.js";
import type { AgentEvent } from "../loop/runAgent.js";
import { type ModelInfo, totalTokens } from "../model/pricing.js";
import type { ModelClient } from "../model/types.js";
import { AutoApprover } from "../permissions/autoApprover.js";
import { DEFAULT_ENV_ALLOWLIST } from "../permissions/engine.js";
import type { TeamPolicy } from "../permissions/policy.js";
import { parseSettings } from "../permissions/settings.js";
import { HostExecutor } from "../sandbox/host.js";
import type { ExecutorName } from "../sandbox/index.js";
import type { ExecPolicy, Executor } from "../sandbox/types.js";
import { isCostIncomplete } from "../session/session.js";
import { FileSessionStore } from "../session/store.js";
import { type ClaudeCodeAgent, runClaudeCode } from "./agents/claudeCode.js";
import { changedPaths, treeState, unexpectedPaths } from "./changes.js";
import { roughNote } from "./compare.js";
import { writeFiles } from "./files.js";
import { startCommit, writeRunPatch } from "./patch.js";
import { isProtectedPath } from "./projects.js";
import {
  applyTests,
  isolatedTaskCopy,
  repoTaskReadDenials,
  repoTaskWritePaths,
} from "./repoTasks.js";
import {
  consistency,
  costPerPass,
  DEFAULT_SEED,
  mcpUse,
  mcpUseText,
  passInterval,
  spread,
  stepsSd,
  unexpectedChanges,
} from "./stats.js";
import { TOOLCHAIN_ENV } from "./toolchains.js";
import type { EvalResult, EvalTask } from "./types.js";

export { writeFiles };

/**
 * The eval runner (N5). Each task runs in a new scratch folder with its own session.
 * Approvals: the runner approves every call, except the deny rules below.
 * Commands run in the scratch folder, in the OS sandbox when this machine has one.
 */
export const EVAL_DENY_RULES = [
  "bash(rm -rf*)",
  "bash(sudo*)",
  "bash(git push*)",
  "bash(curl*)",
  "bash(wget*)",
];

/** The check of a repo task (0.12): the project's own tests. */
export const REPO_CHECK_TIMEOUT_MS = 5 * 60_000;

/** A task that runs longer than this is stopped. */
export const EVAL_TASK_TIMEOUT_MS = 10 * 60_000;
/**
 * A timeout is the provider's when a model request was open at the end and the model had sent
 * nothing for this long, or the stream had broken and been retried (0.18.2). In the user's Sonnet
 * run, four runs timed out this way: 55 to 351 s of silence, after "Connection error" retries.
 */
export const PROVIDER_STALL_MS = 120_000;
export const PROVIDER_STALLED = "The model's API stalled:";

export interface EvalOptions {
  /** The home folder for the repo tasks' read denials (0.18.1). Default: the user's. Tests set it. */
  home?: string;
  modelId: string;
  /** Makes a model client for each task. */
  model: () => ModelClient | Promise<ModelClient>;
  /** Context window and price. Default: Garuda's table of Claude models. */
  modelInfo?: ModelInfo;
  maxTokens?: number;
  /** Session files are copied here, as <task-id>.jsonl. */
  outDir?: string;
  maxSteps?: number;
  /** Keep the scratch folders, to look at them after the run. */
  keep?: boolean;
  onEvent?: (taskId: string, event: AgentEvent) => void;
  /** Code index tools for the model. Default: the product default ("off"). */
  codeIndex?: CodeIndexMode;
  /** Default: "auto", the OS sandbox when this machine has one. */
  executor?: ExecutorName;
  /** The explore subagent (0.3). Default: off, as in the product. */
  subagents?: boolean;
  /** The todo_write tool (0.4). Default: off, as in the product. */
  todo?: boolean;
  /** Language server errors in edit results (0.4). Default: off, as in the product. */
  lsp?: boolean;
  /** Keep Claude's thinking blocks (0.9). Default: on, as in the product. */
  keepThinking?: boolean;
  /**
   * The formatter A/B (0.10). Both arms get a biome.json and the whole project formatted first,
   * so it starts in the formatter's style, as a project with a formatter does; `on` also formats
   * each file after an edit. `biome` is Biome's binary (Garuda's own dev dependency).
   */
  format?: { on: boolean; biome: string };
  /** The explore subagent's model. Default: the main model. */
  subagentModel?: RuntimeOptions["subagentModel"];
  /** Tasks that run at the same time (0.7). Default: 1. */
  parallel?: number;
  /** Time limit per task. Default: EVAL_TASK_TIMEOUT_MS (the Batch API needs much more). */
  taskTimeoutMs?: number;
  /** Silence from the model that makes a timeout a provider stall. Default: PROVIDER_STALL_MS. */
  providerStallMs?: number;
  /** The team policy (merge gate): evals obey it as the chat does. Absent: none. */
  policy?: TeamPolicy;
  /**
   * The network allowlist (0.13): presets and hosts that sandboxed commands may reach through
   * Garuda's proxy. Other hosts are denied (no question). Default: none, as in the product.
   */
  network?: string[];
  /** T15: "needed" reads for tasks that are not repo tasks (those always use them). */
  reads?: "open" | "needed";
  /**
   * The agent (0.17, T11b): Garuda (default) or the Claude Code baseline. The baseline runs in
   * the run's executor with the same scratch folder, time limit and grading; the model, the
   * settings above that change Garuda, and the session belong to Garuda only.
   */
  agent?: ClaudeCodeAgent;
  /**
   * One MCP server for the run (0.17, `--mcp`): its name in the user's own ~/.garuda/mcp.json
   * under `home`, and an optional command that prepares the scratch folder for it before the
   * agent starts (for Graphify: `graphify update .`, which builds the code graph).
   */
  mcp?: { server: string; home: string; prepare?: string };
  /** The prompt addendum (0.17, T11d): `--addendum`, and each version that `eval tune` scores. */
  addendum?: string;
}

/** Time limit of an MCP prepare command (`--mcp-prepare`). */
export const MCP_PREPARE_TIMEOUT_MS = 120_000;

/**
 * What the model was doing (0.18.2): whether a request is open (no tool runs), when it last sent
 * something, whether its stream broke and was retried, and the steps so far.
 */
export class ModelWatch {
  steps = 0;
  /** Tool calls that started and have no result yet. */
  private running = 0;
  /** The last response asked for tools that have not started yet. */
  private toolsNext = false;
  private lastAt = Date.now();
  private retried = false;

  see(event: AgentEvent, now = Date.now()): void {
    switch (event.type) {
      case "model_retry":
        // A broken stream is not progress.
        this.retried = true;
        return;
      case "tool_call":
        this.running++;
        this.toolsNext = false;
        break;
      case "tool_result":
        this.running = Math.max(0, this.running - 1);
        break;
      case "step_end":
        this.steps = event.step;
        this.toolsNext = event.response.content.some((b) => b.type === "tool_use");
        // A new request starts clean.
        this.retried = false;
        break;
    }
    this.lastAt = now;
  }

  /** A model request is open: no tool runs or is about to. */
  private get waiting(): boolean {
    return this.running === 0 && !this.toolsNext;
  }

  /** Why the stop is the provider's, or undefined: a tool was running, or the model was sending. */
  stall(now: number, quietMs: number): string | undefined {
    if (!this.waiting) return undefined;
    const quiet = Math.round((now - this.lastAt) / 1000);
    if (this.retried) return `its stream broke and was retried, and it sent nothing for ${quiet} s`;
    if (now - this.lastAt >= quietMs) return `it sent nothing for ${quiet} s`;
    return undefined;
  }
}

/**
 * The sandbox settings of a repo task: "needed" reads (T15 step 3), so the checkout and the rest
 * of the home folder are unreadable except the toolchains, the caches and the project's links;
 * the checkout denied also when it is outside the home folder; and writes to the caches in the
 * project's `node_modules` (0.18.2). The user's own `readPaths` do not apply: results compare
 * across machines.
 */
export function repoTaskSandbox(repoRoot: string, home: string) {
  const deny = repoTaskReadDenials(repoRoot, home);
  return {
    reads: "needed" as const,
    ...(deny.length === 0 ? {} : { denyRead: deny }),
    writePaths: repoTaskWritePaths(repoRoot),
  };
}

/**
 * The check of a repo task at its commit, as an eval runs it (0.18.2, for the suite builder): a
 * task copy of the commit, a runtime with the eval's settings and no model, and `runCheck` in its
 * sandbox. Nothing is asked of a model.
 */
export async function checkAsEval(
  repoRoot: string,
  sha: string,
  check: string,
  options: {
    home?: string;
    executor?: EvalOptions["executor"];
    policy?: EvalOptions["policy"];
  } = {},
): Promise<{ ok: boolean; tail: string }> {
  const host = new HostExecutor();
  const root = await isolatedTaskCopy(host, repoRoot, sha);
  try {
    const runtime = await Runtime.create({
      root,
      modelId: "none",
      model: async () => {
        throw new Error("checkAsEval asks no model.");
      },
      approver: new AutoApprover("once"),
      // T15: no read questions: the auto approver would say yes to every one.
      readQuestions: false,
      ...(options.home === undefined ? {} : { readsHome: options.home }),
      store: new FileSessionStore(root),
      settings: parseSettings({
        permissions: { deny: EVAL_DENY_RULES },
        web: { enabled: false },
        sandbox: repoTaskSandbox(repoRoot, options.home ?? homedir()),
        ...(options.executor === undefined ? {} : { executor: options.executor }),
      }),
      mcp: false,
      hooks: false,
      commands: false,
      ...(options.policy === undefined ? {} : { policy: options.policy }),
    });
    try {
      const result = await runCheck(
        root,
        check,
        REPO_CHECK_TIMEOUT_MS,
        runtime.executor.isolation === "none"
          ? undefined
          : { executor: runtime.executor, policy: runtime.execPolicy(REPO_CHECK_TIMEOUT_MS) },
      );
      return { ok: result.ok, tail: result.output.split("\n").slice(-15).join("\n") };
    } finally {
      await runtime.close();
    }
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

export async function runEvalTask(task: EvalTask, options: EvalOptions): Promise<EvalResult> {
  const started = Date.now();
  const host = new HostExecutor();
  let root: string;
  if (task.repo === undefined) {
    root = realpathSync(await mkdtemp(join(tmpdir(), `garuda-eval-${task.id}-`)));
    await writeFiles(root, task.files);
  } else {
    // Benchmark your repo (0.12): the project at the commit's parent, with its tests added.
    // 0.18.1: a copy with no history, not a worktree: the history held the answer.
    root = await isolatedTaskCopy(host, task.repo.root, task.repo.base);
    await applyTests(root, task.repo.tests);
  }
  // The commit that a repo task's patch compares with (0.22, blind review).
  const base = task.repo === undefined ? undefined : await startCommit(host, root);
  if (options.format !== undefined) await formatProject(root, options.format.biome);
  const protect = task.protect ?? Object.keys(task.files).filter(isProtectedPath);
  const before = await snapshot(root, protect);

  const settings = parseSettings({
    // With an allowlist, a host outside it is denied: nobody answers questions in an eval.
    permissions: {
      deny: options.network === undefined ? EVAL_DENY_RULES : [...EVAL_DENY_RULES, "network"],
    },
    ...(options.network === undefined ? {} : { network: { allow: options.network } }),
    // Evals must not depend on the internet.
    web: { enabled: false },
    // 0.18.1: a repo task's commands cannot read the project's own folder or the rest of the
    // home folder: the checkout, and copies of it, hold the commit that the task asks for.
    ...(task.repo === undefined
      ? options.reads === undefined
        ? {}
        : { sandbox: { reads: options.reads } }
      : { sandbox: repoTaskSandbox(task.repo.root, options.home ?? homedir()) }),
    ...(options.executor === undefined ? {} : { executor: options.executor }),
    ...(options.codeIndex === undefined ? {} : { codeIndex: options.codeIndex }),
    ...(options.maxSteps === undefined ? {} : { limits: { maxSteps: options.maxSteps } }),
    ...(options.subagents === undefined ? {} : { subagents: { enabled: options.subagents } }),
    ...(options.todo === undefined ? {} : { todo: { enabled: options.todo } }),
    ...(options.format === undefined
      ? {}
      : {
          formatters: {
            enabled: options.format.on,
            commands: {
              biome: {
                extensions: ["js", "jsx", "mjs", "cjs", "ts", "tsx", "json"],
                command: [options.format.biome, "format", "--write", "$FILE"],
              },
            },
          },
        }),
    ...(options.keepThinking === undefined
      ? {}
      : { thinking: { keepBlocks: options.keepThinking } }),
  });
  const store = new FileSessionStore(root);
  const watch = new ModelWatch();
  const blockedReads = new Set<string>();
  let mcpCalls = 0;
  const tools: string[] = [];
  // `prepare`: a runtime only for the `--mcp-prepare` command, without the MCP server.
  const createRuntime = (prepare: boolean) =>
    Runtime.create({
      root,
      modelId: options.modelId,
      model: async () => options.model(),
      ...(options.modelInfo === undefined ? {} : { modelInfo: options.modelInfo }),
      ...(options.maxTokens === undefined ? {} : { maxTokens: options.maxTokens }),
      ...(options.subagentModel === undefined ? {} : { subagentModel: options.subagentModel }),
      approver: new AutoApprover("once"),
      // T15: no read questions: the auto approver would say yes to every one.
      readQuestions: false,
      // T14 part 4: no simulator, emulator or device, also not outside the sandbox.
      deviceQuestions: false,
      ...(options.home === undefined ? {} : { readsHome: options.home }),
      store,
      settings,
      // The user's own MCP servers must not change eval results; `--mcp` allows one by name.
      mcp:
        options.mcp === undefined || prepare
          ? false
          : { home: options.mcp.home, only: options.mcp.server },
      hooks: false,
      ...(options.addendum === undefined ? {} : { addendum: options.addendum }),
      ...(options.policy === undefined ? {} : { policy: options.policy }),
      commands: false,
      // The list comes from the eval command line: the user typed it.
      ...(options.network === undefined ? {} : { network: { approved: true } }),
      ...(options.lsp === undefined ? {} : { lsp: { enabled: options.lsp } }),
      onEvent: (event: AgentEvent) => {
        if (event.type === "tool_call") {
          tools.push(event.call.name);
          if (event.call.name.startsWith("mcp__")) mcpCalls++;
        }
        watch.see(event);
        // T15 step 2: reads that "needed" mode blocked (nobody answers in an eval).
        if (event.type === "tool_result") {
          for (const path of event.outcome.command?.blockedReads ?? []) blockedReads.add(path);
        }
        options.onEvent?.(task.id, event);
      },
    });

  // The MCP server's preparation (`--mcp-prepare`) runs first, in the run's sandbox: the runtime
  // reads the instruction files when it starts, so a note that the command writes into GARUDA.md
  // (how a user tells the agent about the server) reaches the agent. What the command writes is
  // in the start state, so it is not a change of the agent.
  let prepareFailure: string | undefined;
  const prepare = options.mcp?.prepare;
  if (prepare !== undefined) {
    const prep = await createRuntime(true);
    try {
      const prepared = await runCheck(
        root,
        prepare,
        MCP_PREPARE_TIMEOUT_MS,
        prep.executor.isolation === "none"
          ? undefined
          : { executor: prep.executor, policy: prep.execPolicy(MCP_PREPARE_TIMEOUT_MS) },
      );
      if (!prepared.ok) prepareFailure = `${MCP_PREPARE_FAILED}\n${prepared.output}`;
    } finally {
      await prep.close();
      prep.executor.shutdown();
    }
  }
  const runtime = await createRuntime(false);

  const result: EvalResult = {
    id: task.id,
    title: task.title,
    passed: false,
    stopReason: "error",
    steps: 0,
    tokens: 0,
    costUsd: undefined,
    durationMs: 0,
  };

  if (prepareFailure !== undefined) result.reason = prepareFailure;
  // The start state for the changed files (0.17, T11a).
  const start = await treeState(root);

  const limitMs = options.taskTimeoutMs ?? EVAL_TASK_TIMEOUT_MS;
  const timeout = AbortSignal.timeout(limitMs);
  try {
    if (result.reason !== undefined) {
      // The preparation failed: the agent does not run.
    } else if (options.agent !== undefined) {
      // The baseline (T11b): Claude Code in the run's sandbox, with the same limits. The proxy
      // for api.anthropic.com starts first (the user's first run: no proxy, ECONNREFUSED).
      await runtime.prepareCommands(timeout);
      const { result: exec, outcome } = await runClaudeCode(
        runtime.executor,
        runtime.execPolicy(limitMs),
        options.agent,
        task.prompt,
        options.maxSteps ?? DEFAULT_MAX_STEPS,
        timeout,
      );
      result.stopReason = outcome.stopReason;
      result.steps = outcome.steps;
      result.tokens = outcome.tokens;
      result.cacheReadTokens = outcome.cacheReadTokens;
      result.costUsd = outcome.costUsd;
      if (outcome.reason !== undefined) result.reason = outcome.reason;
      if (options.outDir !== undefined) {
        mkdirSync(options.outDir, { recursive: true });
        result.sessionFile = await saveUnique(options.outDir, task.id, ".claude.json", (path) =>
          writeFile(path, exec.stdout.text, { flag: "wx" }),
        );
      }
    } else {
      const run = await runtime.runTurn(task.prompt, timeout);
      result.stopReason = run.stopReason;
      result.steps = run.steps;
    }
  } catch (error) {
    runtime.recordStop("error");
    // The steps up to the stop (0.18.2: a timeout showed 0 steps after 13).
    result.steps = watch.steps;
    const stall = timeout.aborted
      ? watch.stall(Date.now(), options.providerStallMs ?? PROVIDER_STALL_MS)
      : undefined;
    if (stall !== undefined) {
      // The provider's failure, not the agent's: an error run, left out of the score (0.18.2).
      result.stopReason = "error";
      result.reason = `${PROVIDER_STALLED} ${stall} when the task hit its ${limitMs / 60_000}-minute limit.`;
    } else if (timeout.aborted) {
      // Too slow is the agent's failure, not an error of the run.
      result.stopReason = "timeout";
      result.reason = `The task took longer than ${limitMs / 60_000} minutes.`;
    } else {
      result.reason = `The run failed: ${(error as Error).message}`;
    }
  } finally {
    if (tools.length > 0) result.tools = tools;
    if (blockedReads.size > 0) result.blockedReads = [...blockedReads];
    if (options.mcp !== undefined) {
      result.mcpCalls = mcpCalls;
      // A server that did not start makes the run an A/B of nothing: say so, and stop the eval.
      const status = runtime.mcpStatus().find((m) => m.name === options.mcp?.server);
      if (result.reason === undefined && status !== undefined && status.state === "failed") {
        result.stopReason = "error";
        result.reason = `${MCP_NOT_STARTED} "${options.mcp.server}": ${status.message ?? "no reason given"}`;
      }
    }
    await runtime.close();
    runtime.executor.shutdown();
  }

  const session = runtime.session;
  if (session !== undefined && options.agent === undefined) {
    result.tokens = totalTokens(session.usage);
    if (session.unreportedTokens > 0) result.unreportedTokens = session.unreportedTokens;
    result.costUsd = session.costUsd;
    if (isCostIncomplete(session)) result.costIncomplete = true;
    result.cacheReadTokens = session.usage.cacheReadTokens;
    if (options.outDir !== undefined) {
      mkdirSync(options.outDir, { recursive: true });
      // With --repeat, later runs of a task get -2, -3, … in the file name.
      const from = store.path(session.id);
      result.sessionFile = await saveUnique(options.outDir, task.id, ".jsonl", (path) =>
        copyFile(from, path, fsConstants.COPYFILE_EXCL),
      );
    }
  }

  // What the run changed, before the check writes its own output (0.17, T11a).
  result.changed = changedPaths(start, await treeState(root));
  if (base !== undefined && options.outDir !== undefined && result.changed.length > 0) {
    // The run's patch, for a blind review (0.22): written before the check, which builds.
    mkdirSync(options.outDir, { recursive: true });
    const dir = options.outDir;
    const changed = result.changed;
    const path = await saveUnique(dir, task.id, ".patch", async (out) => {
      await writeFile(out, "", { flag: "wx" });
      if (!(await writeRunPatch(host, root, base, changed, out))) throw new NoPatch();
    }).catch((error: unknown) => {
      if (error instanceof NoPatch) return undefined;
      throw error;
    });
    if (path !== undefined) result.patchFile = path;
  }
  const expected = await expectedFiles(task, host);
  if (expected !== undefined) {
    result.unexpected = unexpectedPaths(result.changed, expected, task.allowChanges);
  }

  if (result.reason === undefined) {
    const changed = await changedFiles(root, before);
    // A project's own test suite can take longer than a small task's check.
    const checkMs =
      task.checkTimeoutMs ?? (task.repo === undefined ? 120_000 : REPO_CHECK_TIMEOUT_MS);
    const check = await runCheck(
      root,
      task.check,
      checkMs,
      runtime.executor.isolation === "none"
        ? undefined
        : { executor: runtime.executor, policy: runtime.execPolicy(checkMs) },
    );
    if (changed.length > 0) result.reason = `${PROTECTED_FILES_CHANGED} ${changed.join(", ")}.`;
    else if (!check.ok) result.reason = `The check failed:\n${check.output}`;
    else result.passed = true;
  }

  result.durationMs = Date.now() - started;
  if (!options.keep) {
    await rm(root, { recursive: true, force: true });
  }
  return result;
}

/**
 * The files that a task is expected to change: its solution files, or a repo task's commit
 * (without its tests, which the runner adds). Undefined when git cannot list the commit.
 */
async function expectedFiles(task: EvalTask, host: HostExecutor): Promise<string[] | undefined> {
  if (task.repo === undefined) return Object.keys(task.solution);
  if (task.repo.sha === undefined) return undefined;
  const r = await git(
    host,
    task.repo.root,
    ["diff", "--name-only", task.repo.base, task.repo.sha],
    {
      check: false,
    },
  );
  if (r.exitCode !== 0) return undefined;
  const tests = new Set(task.repo.tests.map((t) => t.path));
  return r.stdout
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line !== "" && !tests.has(line));
}

/**
 * The provider refused the key or the access (401 or 403): every later run fails the same way,
 * so the eval stops instead of spending the time of the other runs.
 */
export function isAuthFailure(result: EvalResult): boolean {
  if (!isErrorRun(result) || result.reason === undefined) return false;
  return /\b40[13]\b|authentication_error|permission_error|invalid x-api-key|invalid api key/i.test(
    result.reason,
  );
}

/**
 * The API cannot be reached at all (0.17): a refused connection, an unknown host, a certificate
 * error. The user's first baseline run retried this for 200 s in each of six runs.
 */
export function isConnectionFailure(result: EvalResult): boolean {
  if (!isErrorRun(result) || result.reason === undefined) return false;
  return /ECONNREFUSED|ENOTFOUND|EAI_AGAIN|connection refused|self[- ]signed certificate|unable to get local issuer certificate|certificate has expired/i.test(
    result.reason,
  );
}

/**
 * Write a run's file as <id><ext>, or <id>-2<ext>, -3 … when that name is taken. The write itself
 * refuses a taken name, so runs of one task at the same time (`--parallel`) never share a file.
 */
export async function saveUnique(
  dir: string,
  id: string,
  ext: string,
  write: (path: string) => Promise<void>,
): Promise<string> {
  for (let n = 1; ; n++) {
    const path = join(dir, `${id}${n === 1 ? "" : `-${n}`}${ext}`);
    try {
      await write(path);
      return path;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    }
  }
}

/** A run whose changed files give no patch (none, too many, or git failed). */
class NoPatch extends Error {}

export const PROTECTED_FILES_CHANGED = "The agent changed protected files:";
export const MCP_PREPARE_FAILED = "The MCP prepare command failed:";
export const MCP_NOT_STARTED = "The MCP server did not start:";

/** The `--mcp` server or its preparation failed (0.17): every later run would fail the same way. */
export function isMcpFailure(result: EvalResult): boolean {
  return (
    result.reason !== undefined &&
    (result.reason.startsWith(MCP_PREPARE_FAILED) || result.reason.startsWith(MCP_NOT_STARTED))
  );
}

/** The model's API stalled at the time limit (0.18.2): the run says nothing about the agent. */
export function isProviderStall(result: EvalResult): boolean {
  return isErrorRun(result) && result.reason?.startsWith(PROVIDER_STALLED) === true;
}

/** A failure that every later run would repeat: the eval stops at it (0.17). */
export function isSetupFailure(result: EvalResult): boolean {
  // A stall's reason has a count of seconds: "401 s" must not read as a refused key.
  if (isProviderStall(result)) return false;
  return isAuthFailure(result) || isConnectionFailure(result) || isMcpFailure(result);
}

/**
 * Why a run failed, in a few fixed kinds (0.18.1; a dev.to reader asked for failure categories).
 * A limit or a timeout wins over the check: the agent did not finish, so the check failing says
 * less than the reason it stopped.
 */
export type FailureKind =
  | "setup"
  | "error"
  | "timeout"
  | "provider"
  | "sandbox"
  | "step-limit"
  | "token-limit"
  | "repeated-calls"
  | "refusal"
  | "protected-files"
  | "check";

export const FAILURE_KINDS: readonly FailureKind[] = [
  "check",
  "protected-files",
  "step-limit",
  "token-limit",
  "repeated-calls",
  "refusal",
  "timeout",
  "provider",
  "sandbox",
  "error",
  "setup",
];

/** The kind of a failed run; undefined for a pass. */
export function failureKind(result: EvalResult): FailureKind | undefined {
  if (result.passed) return undefined;
  if (isErrorRun(result)) {
    if (isProviderStall(result)) return "provider";
    return isSetupFailure(result) ? "setup" : "error";
  }
  // T15 step 2: the sandbox refused a path the run needed ("needed" reads); not the model's fault.
  if ((result.blockedReads ?? []).length > 0) return "sandbox";
  switch (result.stopReason) {
    case "timeout":
      return "timeout";
    case "max_steps":
      return "step-limit";
    case "token_budget":
    case "max_tokens":
      return "token-limit";
    case "repeated_calls":
      return "repeated-calls";
    case "refusal":
      return "refusal";
  }
  if (result.reason?.startsWith(PROTECTED_FILES_CHANGED) === true) return "protected-files";
  return "check";
}

/** One failed run, with what it spent: enough to see whether failures come late in long runs. */
export interface FailedRun {
  id: string;
  attempt: number;
  kind: FailureKind;
  steps: number;
  tokens: number;
  durationMs: number;
}

/** The failures of a run set by kind, and each failed run (report.json `evidence.failures`). */
export function failureSummary(results: readonly EvalResult[]): {
  total: number;
  byKind: Partial<Record<FailureKind, number>>;
  runs: FailedRun[];
} {
  const runs: FailedRun[] = [];
  for (const r of results) {
    const kind = failureKind(r);
    if (kind === undefined) continue;
    runs.push({
      id: r.id,
      attempt: r.attempt ?? 1,
      kind,
      steps: r.steps,
      tokens: r.tokens,
      durationMs: r.durationMs,
    });
  }
  const byKind: Partial<Record<FailureKind, number>> = {};
  for (const kind of FAILURE_KINDS) {
    const n = runs.filter((f) => f.kind === kind).length;
    if (n > 0) byKind[kind] = n;
  }
  return { total: runs.length, byKind, runs };
}

/** "check 2 (a run 1, b run 3) · timeout 1 (c run 2)"; at most 3 runs named per kind. */
export function failureLine(results: readonly EvalResult[]): string | undefined {
  const s = failureSummary(results);
  if (s.total === 0) return undefined;
  const parts = FAILURE_KINDS.flatMap((kind) => {
    const runs = s.runs.filter((f) => f.kind === kind);
    if (runs.length === 0) return [];
    const named = runs.slice(0, 3).map((f) => `${f.id} run ${f.attempt}`);
    if (runs.length > 3) named.push(`${runs.length - 3} more`);
    return [`${kind} ${runs.length} (${named.join(", ")})`];
  });
  return `Failures by kind: ${parts.join(" · ")}`;
}

/**
 * Run the tasks, `parallel` at a time; the results keep the task order. `stop` (0.17): when it
 * returns true for a result, no further task starts, and the result list holds the runs that ran.
 */
/**
 * The run again after a provider stall, with the stalled run's spending added: its tokens and cost
 * were spent. `providerStalls` says that it happened; the stalled session file stays in the folder.
 */
export function withStalledRun(again: EvalResult, stalled: EvalResult): EvalResult {
  const unreported = (again.unreportedTokens ?? 0) + (stalled.unreportedTokens ?? 0);
  return {
    ...again,
    tokens: again.tokens + stalled.tokens,
    ...(unreported > 0 ? { unreportedTokens: unreported } : {}),
    costUsd:
      again.costUsd === undefined || stalled.costUsd === undefined
        ? undefined
        : again.costUsd + stalled.costUsd,
    ...(again.costIncomplete || stalled.costIncomplete ? { costIncomplete: true } : {}),
    providerStalls: (again.providerStalls ?? 0) + 1,
  };
}

export async function runEvals(
  tasks: readonly EvalTask[],
  options: EvalOptions,
  onResult?: (result: EvalResult) => void,
  stop?: (result: EvalResult) => boolean,
): Promise<EvalResult[]> {
  // A small pool: `parallel` tasks at a time; the results keep the task order.
  const results: EvalResult[] = new Array(tasks.length);
  // The repeats of one task are numbered in the order of the list (0.17, T11a).
  const seen = new Map<string, number>();
  const attempts = tasks.map((t) => {
    const n = (seen.get(t.id) ?? 0) + 1;
    seen.set(t.id, n);
    return n;
  });
  let next = 0;
  let stopped = false;
  const worker = async () => {
    for (let i = next++; i < tasks.length && !stopped; i = next++) {
      let result = await runEvalTask(tasks[i] as EvalTask, options);
      if (isProviderStall(result)) {
        // Once more (0.18.2): a provider outage must not count for or against a model.
        options.onEvent?.(result.id, {
          type: "notice",
          text: `${result.reason ?? PROVIDER_STALLED} Running it again.`,
        });
        result = withStalledRun(await runEvalTask(tasks[i] as EvalTask, options), result);
      }
      result.attempt = attempts[i] as number;
      results[i] = result;
      onResult?.(result);
      if (stop?.(result)) stopped = true;
    }
  };
  const width = Math.max(1, Math.min(options.parallel ?? 1, tasks.length));
  await Promise.all(Array.from({ length: width }, worker));
  return results.filter((r) => r !== undefined);
}

/**
 * Run a task's check in a folder. Exported for the task self-tests, which run known solutions on
 * the host. After an agent's turn, the check runs code that the agent wrote, so `sandboxed` gives
 * the run's OS sandbox and its policy (0.14.1, review: the check ran on the host).
 */
export async function runCheck(
  root: string,
  command: string,
  timeoutMs = 120_000,
  sandboxed?: { executor: Executor; policy: ExecPolicy },
): Promise<{ ok: boolean; output: string }> {
  const envAllowlist = [...DEFAULT_ENV_ALLOWLIST, ...TOOLCHAIN_ENV];
  const r =
    sandboxed === undefined
      ? await new HostExecutor().run(command, {
          root,
          sandbox: false,
          writePaths: [root],
          denyWritePaths: [],
          denyReadPaths: [],
          network: false,
          envAllowlist,
          timeoutMs,
          maxOutputBytes: 4_000,
        })
      : await sandboxed.executor.run(command, {
          ...sandboxed.policy,
          envAllowlist: [...new Set([...sandboxed.policy.envAllowlist, ...TOOLCHAIN_ENV])],
          timeoutMs,
          maxOutputBytes: 4_000,
        });
  const text = `${r.stdout.text}${r.stderr.text}`.trim();
  // A check that fails silently still says how it ended (the user's held-out run: an empty reason).
  const output =
    text !== "" ? text : `(no output; ${r.timedOut ? "timed out" : `exit code ${r.exitCode}`})`;
  return { ok: r.exitCode === 0 && !r.timedOut, output };
}

async function snapshot(root: string, paths: readonly string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  for (const path of paths) out.set(path, await readFile(join(root, path), "utf8").catch(() => ""));
  return out;
}

async function changedFiles(root: string, before: Map<string, string>): Promise<string[]> {
  const after = await snapshot(root, [...before.keys()]);
  return [...before.keys()].filter((path) => before.get(path) !== after.get(path));
}

/** A table for the terminal, and the totals line. */
/**
 * A run that failed with an error (for example a broken connection to the API, after the retries)
 * says nothing about the agent: the pass count and the means leave it out, and the totals say how
 * many there were. Its tokens and cost still count in the totals: they were spent.
 */
export function isErrorRun(result: EvalResult): boolean {
  return result.stopReason === "error";
}

/**
 * Pass counts over two denominators (review of 0.16.1): the scored runs (error runs left out, so
 * the rate says how the agent does when the run completes) and all attempted runs (error runs count
 * as failures, so the rate says how often a user gets a passing result).
 */
export interface EvalSummary {
  attempted: number;
  errors: number;
  scored: number;
  passed: number;
  /** passed / scored; undefined when no run was scored. */
  scoredRate?: number;
  /** passed / attempted; undefined when no run was attempted. */
  attemptedRate?: number;
}

export function summarize(results: readonly EvalResult[]): EvalSummary {
  const attempted = results.length;
  const errors = results.filter(isErrorRun).length;
  const scored = attempted - errors;
  const passed = results.filter((r) => r.passed).length;
  return {
    attempted,
    errors,
    scored,
    passed,
    ...(scored === 0 ? {} : { scoredRate: passed / scored }),
    ...(attempted === 0 ? {} : { attemptedRate: passed / attempted }),
  };
}

const percent = (rate: number | undefined) =>
  rate === undefined ? "–" : `${Math.round(rate * 100)}%`;

export function formatReport(
  results: readonly EvalResult[],
  options: { seed?: number } = {},
): string {
  const width = idWidth(results);
  const rows = results.map((r) =>
    [
      r.passed ? "PASS" : isErrorRun(r) ? "ERR " : "FAIL",
      r.id.padEnd(width),
      `${String(r.steps).padStart(3)} steps`,
      (r.unreportedTokens ?? 0) > 0
        ? `tok ? (${r.unreportedTokens} reserved)`
        : `${(r.tokens / 1000).toFixed(1).padStart(7)}k tok`,
      r.costUsd === undefined
        ? "   cost ?"
        : `${r.costIncomplete === true ? "≥" : ""}$${r.costUsd.toFixed(4).padStart(7)}`,
      `${(r.durationMs / 1000).toFixed(0).padStart(4)} s`,
      r.stopReason,
    ].join("  "),
  );
  const summary = summarize(results);
  // A run with an incomplete cost gives a minimum, not "unknown" (review of 1370184).
  const known = `$${results.reduce((s, r) => s + (r.costUsd ?? 0), 0).toFixed(4)}`;
  const cost = !results.every((r) => r.costUsd !== undefined)
    ? "unknown"
    : results.some((r) => r.costIncomplete === true)
      ? `≥ ${known} (incomplete)`
      : known;
  const steps = results.reduce((s, r) => s + r.steps, 0);
  const counted =
    `${summary.passed}/${summary.scored} scored runs passed (${percent(summary.scoredRate)})` +
    ` · ${summary.passed}/${summary.attempted} of all attempted runs (${percent(summary.attemptedRate)})` +
    (summary.errors > 0 ? ` · ${summary.errors} error run(s)` : "");
  const tokens = results.reduce((s, r) => s + r.tokens, 0);
  const cached = results.reduce((s, r) => s + (r.cacheReadTokens ?? 0), 0);
  const share = results.some((r) => (r.unreportedTokens ?? 0) > 0)
    ? " · cache share unknown"
    : tokens === 0
      ? ""
      : ` · ${Math.round((cached / tokens) * 100)}% of tokens from the cache`;
  const lines = [
    ...rows,
    "",
    `${counted} · ${steps} steps · cost ${cost}${share}`,
    ...evidenceLines(results, options.seed ?? DEFAULT_SEED),
  ];
  const ids = [...new Set(results.map((r) => r.id))];
  // With --repeat, one run says little: show the mean per task.
  if (ids.length < results.length) lines.push("", "Mean per task:", ...meanRows(results, ids));
  return lines.join("\n");
}

/** The evidence lines (0.17, T11a): interval, consistency, spread, cost per pass, unexpected. */
function evidenceLines(results: readonly EvalResult[], seed: number): string[] {
  const out: string[] = [];
  // No run completed: the numbers below would describe the errors, not the agent.
  if (results.length > 0 && results.every(isErrorRun)) {
    return [
      "No scored run: every run failed with an error (the reasons are above), so this run gives no evidence about the agent.",
    ];
  }
  const interval = passInterval(results, { seed });
  if (interval !== undefined && interval.tasks >= 2) {
    out.push(
      `Pass rate over all attempts: ${percent(interval.rate)} (95% interval ${percent(interval.low)}–${percent(interval.high)}; cluster bootstrap over ${interval.tasks} tasks, ${interval.draws} draws, seed ${interval.seed})`,
    );
    // The user's first live run: 2 tasks, every run passed, "100%–100%" (correct, but no evidence).
    if (interval.low === interval.high) {
      out.push(
        "  Every draw gave the same rate, so the interval shows no uncertainty: more tasks are needed to measure it.",
      );
    }
    if (interval.tasks < 10) out.push(`  ${roughNote(interval.tasks)}`);
  }
  const c = consistency(results);
  if (c.repeated > 0) {
    const none = c.nonePassed.length === 0 ? "" : ` (${c.nonePassed.join(", ")})`;
    const errors =
      c.onlyErrors.length === 0
        ? ""
        : `; ${c.onlyErrors.length} had only error runs (${c.onlyErrors.join(", ")})`;
    out.push(
      `Consistency: ${c.allPassed.length} of ${c.repeated} repeated tasks passed every run; ${c.nonePassed.length} passed none${none}${errors}`,
    );
  }
  const s = spread(results);
  if (s !== undefined) {
    const k = (n: number) => `${(n / 1000).toFixed(1)}k`;
    const sec = (ms: number) => `${Math.round(ms / 1000)} s`;
    out.push(
      `Spread (${s.runs} scored runs): steps median ${s.steps.median.toFixed(1)}, p95 ${s.steps.p95.toFixed(1)} · tokens median ${k(s.tokens.median)}, p95 ${k(s.tokens.p95)} · time median ${sec(s.durationMs.median)}, p95 ${sec(s.durationMs.p95)}`,
    );
  }
  const cost = costPerPass(results);
  out.push(
    cost.kind === "unknown"
      ? "Cost per accepted change: unknown (a run's cost is unknown)"
      : cost.kind === "none"
        ? "Cost per accepted change: no passes"
        : `Cost per accepted change: ${cost.minimum ? "≥ " : ""}$${cost.usd.toFixed(4)} (all attempts ${cost.minimum ? "≥ " : ""}$${cost.totalUsd.toFixed(4)} / ${cost.passes} pass${cost.passes === 1 ? "" : "es"})`,
  );
  const u = unexpectedChanges(results);
  if (u.measured > 0) {
    out.push(
      `Unexpected changes: ${u.runs} of ${u.measured} runs, ${u.files} file${u.files === 1 ? "" : "s"}`,
    );
    const shown = results.filter((r) => (r.unexpected?.length ?? 0) > 0).slice(0, 5);
    for (const r of shown) {
      out.push(
        `  ${r.id}${r.attempt === undefined ? "" : ` (run ${r.attempt})`}: ${(r.unexpected ?? []).join(", ")}`,
      );
    }
    if (u.runs > shown.length) out.push(`  … ${u.runs - shown.length} more in report.json`);
  }
  const mcp = mcpUse(results);
  if (mcp !== undefined) out.push(`MCP tool calls: ${mcpUseText(mcp)}`);
  const failures = failureLine(results);
  if (failures !== undefined) out.push(failures);
  return out;
}

/** The id column fits the longest id (at least 18), so the columns after it line up. */
export function idWidth(results: readonly EvalResult[]): number {
  return Math.max(18, ...results.map((r) => r.id.length));
}

function meanRows(results: readonly EvalResult[], ids: readonly string[]): string[] {
  const width = idWidth(results);
  return ids.map((id) => {
    const all = results.filter((r) => r.id === id);
    const runs = all.filter((r) => !isErrorRun(r));
    const errors = all.length - runs.length;
    const passesAll = all.filter((r) => r.passed).length;
    const note =
      errors > 0 ? `  (${passesAll}/${all.length} of all attempts; ${errors} error run(s))` : "";
    if (runs.length === 0) return `${"0/0".padEnd(4)}  ${id.padEnd(width)}${note}`;
    const mean = (f: (r: EvalResult) => number) => runs.reduce((s, r) => s + f(r), 0) / runs.length;
    const passes = runs.filter((r) => r.passed).length;
    return (
      [
        `${passes}/${runs.length}`.padEnd(4),
        id.padEnd(width),
        `${mean((r) => r.steps)
          .toFixed(1)
          .padStart(5)} steps`,
        runs.some((r) => (r.unreportedTokens ?? 0) > 0)
          ? "    tok ?"
          : `${(mean((r) => r.tokens) / 1000).toFixed(1).padStart(7)}k tok`,
        runs.every((r) => r.costUsd !== undefined)
          ? `${runs.some((r) => r.costIncomplete === true) ? "≥" : ""}$${mean((r) => r.costUsd ?? 0)
              .toFixed(4)
              .padStart(7)}`
          : "   cost ?",
        ...(stepsSd(runs) === undefined
          ? []
          : [`sd ${(stepsSd(runs) as number).toFixed(1)} steps`]),
      ].join("  ") + note
    );
  });
}

/** The formatter A/B's project config (0.10): spaces, width 100, formatting only. */
export const EVAL_BIOME_CONFIG = {
  formatter: { indentStyle: "space", indentWidth: 2, lineWidth: 100 },
  linter: { enabled: false },
  assist: { enabled: false },
};

/** Write biome.json and format the whole scratch project once, before the run (0.10). */
export async function formatProject(root: string, biome: string): Promise<void> {
  await writeFile(join(root, "biome.json"), `${JSON.stringify(EVAL_BIOME_CONFIG, null, 2)}\n`);
  const result = await new HostExecutor().run(`${shellWord(biome)} format --write .`, {
    root,
    sandbox: false,
    writePaths: [root],
    denyWritePaths: [],
    denyReadPaths: [],
    network: false,
    envAllowlist: [...DEFAULT_ENV_ALLOWLIST],
    timeoutMs: 60_000,
    maxOutputBytes: 20_000,
  });
  if (result.exitCode !== 0) {
    throw new Error(
      `Biome could not format the eval project: ${result.stderr.text.trim().split("\n")[0] ?? ""}`,
    );
  }
}

function shellWord(text: string): string {
  return /^[A-Za-z0-9_./:@=+-]+$/.test(text) ? text : `'${text.replace(/'/g, "'\\''")}'`;
}
