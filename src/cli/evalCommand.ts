import { existsSync, mkdirSync, realpathSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { homedir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import { BUILD_COMMIT } from "../buildInfo.js";
import type { ClaudeCodeAgent } from "../evals/agents/claudeCode.js";
import { compareReports, formatComparison, loadReport } from "../evals/compare.js";
import { garudaCommit, reportV2, staleBuildNote } from "../evals/report.js";
import {
  buildRepoSuite,
  DEFAULT_COMMITS,
  loadRepoSuite,
  type RepoSuite,
  repoEvalTasks,
  saveRepoSuite,
} from "../evals/repoTasks.js";
import {
  formatReport,
  isAuthFailure,
  isMcpFailure,
  isSetupFailure,
  runEvals,
  summarize,
} from "../evals/runner.js";
import { DEFAULT_SEED, shuffled } from "../evals/stats.js";
import { chooseTasks, EVAL_SUITES, HELD_OUT_TASKS, requiredToolchains } from "../evals/suites.js";
import { checkToolchains, prepareToolchain, TOOLCHAINS, toolchainId } from "../evals/toolchains.js";
import type { EvalTask } from "../evals/types.js";
import { git } from "../jobs/git.js";
import { detectTestCommand } from "../jobs/proof.js";
import {
  CODE_INDEX_MODES,
  type CodeIndexMode,
  DEFAULT_CODE_INDEX_MODE,
} from "../knowledge/mode.js";
import { detectProfiles } from "../lang/profiles.js";
import {
  chooseModel,
  keepProviderKeys,
  loadModelsConfig,
  NO_MODEL,
  providerKeyValue,
  type ResolvedModel,
  resolveModel,
} from "../model/providers.js";
import { expandAllowlist } from "../net/allowlist.js";
import { HostExecutor } from "../sandbox/host.js";
import { createExecutor, EXECUTOR_NAMES, type ExecutorName } from "../sandbox/index.js";
import { newSessionId } from "../session/store.js";

export interface EvalCommandOptions {
  model?: string;
  task?: string[];
  maxSteps?: number;
  keep?: boolean;
  list?: boolean;
  suite?: string;
  repeat?: number;
  /** --index off|lookup|all. */
  index?: string;
  /** --executor auto|os|host. */
  executor?: ExecutorName;
  /** --prepare java|python: fill the toolchain's caches (network), then exit. */
  prepare?: string;
  /** --subagents on|off: the explore subagent (0.3). */
  subagents?: string;
  /** --subagent-model <spec>. */
  subagentModel?: string;
  /** --todo on|off: the todo_write tool (0.4). */
  todo?: string;
  /** --lsp on|off: language server errors in edit results (0.4). */
  lsp?: string;
  /** --keep-thinking on|off: send Claude's thinking blocks back (0.9). */
  keepThinking?: string;
  /** --format on|off: the project's formatter after edits (0.10). */
  format?: string;
  /** --batch on|off: model calls through the Batch API (0.7, Anthropic only). */
  batch?: string;
  /** --parallel <n>: tasks at the same time. Default 1; with --batch on, all tasks (up to 20). */
  parallel?: number;
  /** --from-git: build the repo suite from this project's history (0.12), then exit. */
  fromGit?: boolean;
  /** --commits <n>: recent commits to look at. */
  commits?: number;
  /** --since <date>: only commits after this date (git's --since). */
  since?: string;
  /** --grep <regex> (0.22): only commits whose message matches (git's --grep, -E, -i). */
  grep?: string;
  /** --max-tasks <n>: stop when the suite has this many tasks. */
  maxTasks?: number;
  /** --test-command <cmd>: the project's test command (default: detected). */
  testCommand?: string;
  /** --network <entries...>: the network allowlist for sandboxed commands (0.13). */
  network?: string[];
  /** T15: the read mode for the tasks (repo tasks always use "needed"). Default "needed". */
  reads?: string;
  /** --shuffle: the task × repeat list in a random order from --seed (0.17, T11a). */
  shuffle?: boolean;
  /** --seed <n>: for --shuffle and the report's bootstrap interval. Default 1. */
  seed?: number;
  /** --agent garuda|claude-code (0.17, T11b): the Claude Code baseline on the same tasks. */
  agent?: string;
  /** --split dev|heldout|all (0.17, T11c). Default dev: the held-out set never runs by accident. */
  split?: string;
  /** --mcp <server> (0.17): allow this one server from ~/.garuda/mcp.json, for an MCP A/B. */
  mcp?: string;
  /** --mcp-prepare <command> (0.17): run in each scratch folder before the agent starts. */
  mcpPrepare?: string;
  /** --addendum <file> (0.17, T11d): a prompt addendum for every run (the text eval tune edits). */
  addendum?: string;
  /** UX U8: `garuda advise` picks the run folder; default .garuda/evals/<run-id>. */
  outDir?: string;
  /**
   * `garuda advise` (0.18.2): each result line starts with "[<label> 12/30]", and the tool-call
   * lines are left out (with runs in parallel, they mix).
   */
  progress?: string;
}

/** "[haiku 12/30] " before a result line for `garuda advise`; "" without a label. */
export const progressHead = (label: string | undefined, done: number, total: number): string =>
  label === undefined ? "" : `[${label} ${done}/${total}] `;

/** A batch step can wait up to 24 hours; a whole task gets 12 hours with --batch on. */
export const BATCH_TASK_TIMEOUT_MS = 12 * 60 * 60_000;

/** `garuda eval` (N5). Results go to .garuda/evals/<run-id>/ in the current folder. */
export async function runEvalCommand(options: EvalCommandOptions): Promise<number> {
  if (options.fromGit) return buildFromGit(options);
  // A wrong word fails before anything else (T15 step 3).
  if (options.reads !== undefined && options.reads !== "open" && options.reads !== "needed") {
    process.stderr.write(`--reads must be "open" or "needed", not "${options.reads}".\n`);
    return 1;
  }
  let repoTasks: EvalTask[] | undefined;
  if (options.list || options.suite === "repo") {
    const loaded = await repoSuite();
    if (typeof loaded === "string") {
      if (options.suite === "repo") {
        process.stderr.write(`${loaded}\n`);
        return 1;
      }
    } else repoTasks = repoEvalTasks(loaded);
  }
  if (options.list) {
    const suites: [string, readonly EvalTask[]][] = [
      ...Object.entries(EVAL_SUITES),
      ...(repoTasks === undefined ? [] : [["repo", repoTasks] as [string, EvalTask[]]]),
    ];
    for (const [suite, tasks] of suites) {
      const needs = requiredToolchains(tasks).map((id) => TOOLCHAINS[id].title);
      process.stdout.write(`${suite}:${needs.length > 0 ? ` (needs ${needs.join(", ")})` : ""}\n`);
      for (const task of tasks) process.stdout.write(`  ${task.id.padEnd(32)} ${task.title}\n`);
    }
    // The held-out split (T11c): listed so the user knows it is there; it runs only on request.
    const needs = requiredToolchains(HELD_OUT_TASKS).map((id) => TOOLCHAINS[id].title);
    process.stdout.write(
      `\nheld-out split (runs only with --split heldout or all; needs ${needs.join(", ")} for some):\n`,
    );
    for (const task of HELD_OUT_TASKS) {
      process.stdout.write(`  ${task.id.padEnd(32)} ${task.title}\n`);
    }
    return 0;
  }
  if (options.prepare !== undefined) return prepare(options.prepare);
  const models = await loadModelsConfig();
  if (models.problem !== undefined) {
    process.stderr.write(`${models.problem}\n`);
    return 1;
  }
  const modelId = chooseModel(models.config, options.model);
  if (!modelId) {
    process.stderr.write(`${NO_MODEL}\n`);
    return 1;
  }
  let resolved: ResolvedModel;
  try {
    resolved = resolveModel(modelId, models.config);
  } catch (error) {
    process.stderr.write(`${(error as Error).message}\n`);
    return 1;
  }
  for (const note of resolved.notes) process.stderr.write(`${note}\n`);
  const index = (options.index ?? DEFAULT_CODE_INDEX_MODE) as CodeIndexMode;
  if (!CODE_INDEX_MODES.includes(index)) {
    process.stderr.write(
      `Unknown index mode ${options.index}. Use: ${CODE_INDEX_MODES.join(", ")}.\n`,
    );
    return 1;
  }
  if (options.executor !== undefined && !EXECUTOR_NAMES.includes(options.executor)) {
    process.stderr.write(
      `Unknown executor ${options.executor}. Use: ${EXECUTOR_NAMES.join(", ")}.\n`,
    );
    return 1;
  }
  const subagentsMode = options.subagents ?? "off";
  if (subagentsMode !== "on" && subagentsMode !== "off") {
    process.stderr.write(`Unknown subagents mode ${options.subagents}. Use: on, off.\n`);
    return 1;
  }
  const todoMode = options.todo ?? "off";
  if (todoMode !== "on" && todoMode !== "off") {
    process.stderr.write(`Unknown todo mode ${options.todo}. Use: on, off.\n`);
    return 1;
  }
  const formatMode = options.format ?? "off";
  if (formatMode !== "on" && formatMode !== "off") {
    process.stderr.write(`Unknown format mode ${options.format}. Use: on, off.\n`);
    return 1;
  }
  // The formatter A/B (0.10) uses Garuda's own Biome on the JS suites.
  let biome: string | undefined;
  if (options.format !== undefined) {
    biome = garudaBiome();
    if (biome === undefined) {
      process.stderr.write(
        "--format needs Biome in Garuda's node_modules (a source checkout after pnpm install).\n",
      );
      return 1;
    }
    if (
      options.suite === "java" ||
      options.suite === "python" ||
      options.suite === "all" ||
      options.suite === "repo" ||
      (options.split !== undefined && options.split !== "dev")
    ) {
      process.stderr.write("--format works with the JS suites: basic and hard.\n");
      return 1;
    }
  }
  const thinkingMode = options.keepThinking ?? "on";
  if (thinkingMode !== "on" && thinkingMode !== "off") {
    process.stderr.write(`Unknown keep-thinking mode ${options.keepThinking}. Use: on, off.\n`);
    return 1;
  }
  const lspMode = options.lsp ?? "off";
  if (lspMode !== "on" && lspMode !== "off") {
    process.stderr.write(`Unknown lsp mode ${options.lsp}. Use: on, off.\n`);
    return 1;
  }
  let network: string[] | undefined;
  const readsMode = options.reads as "open" | "needed" | undefined;
  if (options.network !== undefined) {
    network = options.network.flatMap((e) => e.split(",")).filter((e) => e.trim() !== "");
    const { problems } = expandAllowlist(network);
    if (problems.length > 0) {
      process.stderr.write(`--network: ${problems.join(" ")}\n`);
      return 1;
    }
    if (network.length === 0) network = undefined;
  }
  const batchMode = options.batch ?? "off";
  if (batchMode !== "on" && batchMode !== "off") {
    process.stderr.write(`Unknown batch mode ${options.batch}. Use: on, off.\n`);
    return 1;
  }
  const createBatch = resolved.createBatch;
  if (batchMode === "on" && createBatch === undefined) {
    process.stderr.write(`--batch on needs an Anthropic model; ${resolved.spec} is not one.\n`);
    return 1;
  }
  let sub: ResolvedModel | undefined;
  if (options.subagentModel) {
    try {
      sub = resolveModel(options.subagentModel, models.config);
    } catch (error) {
      process.stderr.write(`${(error as Error).message}\n`);
      return 1;
    }
  }
  // Team policy (merge gate): eval runs spend money too, so they obey the same model list.
  const { assertModelAllowedByPolicy, loadTeamPolicy } = await import("../permissions/policy.js");
  let team: Awaited<ReturnType<typeof loadTeamPolicy>>;
  try {
    team = await loadTeamPolicy();
    assertModelAllowedByPolicy(team?.policy, resolved.spec);
    if (sub !== undefined) assertModelAllowedByPolicy(team?.policy, sub.spec);
  } catch (error) {
    process.stderr.write(`Team policy: ${(error as Error).message}\n`);
    return 1;
  }
  // As in the chat: the provider keys leave the environment, stored keys fill the rest (0.16).
  const credentialsWarning = await keepProviderKeys([
    resolved.def.apiKeyEnv,
    sub?.def.apiKeyEnv,
    "ANTHROPIC_API_KEY",
  ]);
  if (credentialsWarning !== undefined) process.stderr.write(`${credentialsWarning}\n`);
  const agentName = options.agent ?? "garuda";
  let baseline: ClaudeCodeAgent | undefined;
  if (agentName === "claude-code") {
    const made = await claudeCodeAgent(options, resolved);
    if (typeof made === "string") {
      process.stderr.write(`--agent claude-code: ${made}\n`);
      return 1;
    }
    baseline = made;
    // Only Anthropic's API, through Garuda's proxy: the baseline's commands have no other network.
    network = ["api.anthropic.com"];
  } else if (agentName !== "garuda") {
    process.stderr.write(`Unknown agent ${options.agent}. Use: garuda, claude-code.\n`);
    return 1;
  }
  const split = options.split ?? "dev";
  const suite = options.suite ?? (split === "dev" ? "basic" : split === "all" ? "all" : "heldout");
  const choice = chooseTasks({
    suite: options.suite,
    split,
    task: options.task,
    repoTasks,
  });
  if ("problem" in choice) {
    process.stderr.write(`${choice.problem}\n`);
    return 1;
  }
  const chosen = choice.tasks;
  const repeat = Math.max(1, options.repeat ?? 1);
  const seed = options.seed ?? DEFAULT_SEED;
  if (!Number.isInteger(seed) || seed < 0) {
    process.stderr.write("--seed must be a whole number, 0 or more.\n");
    return 1;
  }
  // Each task runs `repeat` times in a row, in a new scratch folder each time; --shuffle mixes the
  // list from the seed (0.17, T11a), so a slow period of the API does not hit one task only.
  const listed = chosen.flatMap((t) => Array.from({ length: repeat }, () => t));
  const tasks = options.shuffle ? shuffled(listed, seed) : listed;
  if (chosen.length === 0) {
    process.stderr.write("No task matches. Use --list to see the task ids.\n");
    return 1;
  }
  // Check the toolchains first: a missing one would fail every task and waste model calls.
  const missing = (await checkToolchains(requiredToolchains(chosen))).filter((s) => !s.ok);
  if (missing.length > 0) {
    for (const status of missing) {
      // The first lines name the problem (for Maven: the missing artifact).
      const detail = status.output
        .split("\n")
        .filter((line) => line.trim() !== "")
        .slice(0, 2)
        .join("\n    ");
      process.stderr.write(
        `${TOOLCHAINS[status.id].hint}\n${detail === "" ? "" : `    ${detail}\n`}`,
      );
    }
    return 1;
  }

  const mcp = await chooseMcp(options, homedir());
  if (typeof mcp === "string") {
    process.stderr.write(`${mcp}\n`);
    return 1;
  }
  let addendum: string | undefined;
  if (options.addendum !== undefined) {
    const { readAddendum } = await import("../evals/tune.js");
    const read = await readAddendum(options.addendum);
    if ("problem" in read) {
      process.stderr.write(`${read.problem}\n`);
      return 1;
    }
    addendum = read.text;
  }

  const { executor, notice } = createExecutor(options.executor ?? "auto");
  if (notice !== undefined) process.stderr.write(`${notice}\n`);
  // bypassPermissions is safe only inside Garuda's OS sandbox (T11b).
  if (baseline !== undefined && executor.isolation === "none") {
    process.stderr.write(
      "--agent claude-code needs the OS sandbox: Claude Code runs with every tool allowed, so Garuda runs it only inside the sandbox.\n",
    );
    return 1;
  }
  if (lspMode === "on") {
    // An A/B run with no server would compare nothing: check before any model call.
    if (executor.isolation === "none") {
      process.stderr.write("--lsp on needs the OS sandbox: language servers run only there.\n");
      return 1;
    }
    const { discoverServer, LSP_LANGUAGES } = await import("../lsp/servers.js");
    const found = LSP_LANGUAGES.map((l) => ({ l, s: discoverServer(l, { root: process.cwd() }) }));
    if (found.every((f) => f.s === undefined)) {
      process.stderr.write(
        "--lsp on: no language server found. Run: garuda lsp install typescript\n",
      );
      return 1;
    }
    for (const { l, s } of found) {
      process.stderr.write(
        `LSP ${l}: ${s === undefined ? "none" : `${s.spec.name} (${s.path})`}\n`,
      );
    }
  }
  const where =
    executor.isolation === "none"
      ? "commands run on this machine with no sandbox"
      : `commands and the checks run in the ${executor.name} sandbox`;
  const parallel = Math.max(
    1,
    options.parallel ?? (batchMode === "on" ? Math.min(tasks.length, 20) : 1),
  );
  const outDir = options.outDir ?? join(process.cwd(), ".garuda", "evals", newSessionId());
  mkdirSync(outDir, { recursive: true });
  // A build older than the checkout runs old tasks and code (the user's second held-out run).
  const stale = staleBuildNote(BUILD_COMMIT, await garudaCommit());
  if (stale !== undefined) process.stderr.write(`Warning: ${stale}\n\n`);
  process.stderr.write(
    `${baseline === undefined ? "" : `Baseline: Claude Code ${baseline.version ?? ""} (claude -p, every tool allowed, in the sandbox, network only to api.anthropic.com).\n`}Running ${chosen.length} task(s)${repeat > 1 ? ` × ${repeat}` : ""}${options.shuffle ? ` in a shuffled order (seed ${seed})` : ""} (suite ${options.task === undefined ? suite : "custom"}, code index ${index}, subagents ${subagentsMode}${sub === undefined ? "" : ` on ${sub.spec}`}, todo ${todoMode}, lsp ${lspMode}, keep-thinking ${thinkingMode}, format ${formatMode}, network ${network === undefined ? "off" : network.join(",")}, reads ${suite === "repo" ? "needed" : (readsMode ?? "needed")}, mcp ${mcp === undefined ? "off" : `${mcp.server}${mcp.prepare === undefined ? "" : `, prepared with \`${mcp.prepare}\``}`}, batch ${batchMode}${addendum === undefined ? "" : `, addendum ${options.addendum} (${addendum.length} characters)`}${parallel > 1 ? `, ${parallel} at a time` : ""}) with ${modelId}. Garuda approves every call except its deny rules;\n${where}, in scratch folders.\n\n`,
  );

  if (batchMode === "on") {
    process.stderr.write(
      "Batch API: each model call waits for its batch (minutes, sometimes more) at half the token price.\n\n",
    );
  }
  const started = Date.now();
  let done = 0;
  const results = await runEvals(
    tasks,
    {
      modelId: resolved.spec,
      ...(team === undefined ? {} : { policy: team.policy }),
      model: () =>
        batchMode === "on" && createBatch !== undefined ? createBatch() : resolved.create(),
      // Batch responses carry their own price factor (half): the price stays the model's.
      modelInfo: resolved.info,
      parallel,
      ...(batchMode === "on" ? { taskTimeoutMs: BATCH_TASK_TIMEOUT_MS } : {}),
      ...(resolved.maxTokens === undefined ? {} : { maxTokens: resolved.maxTokens }),
      outDir,
      ...(options.maxSteps === undefined ? {} : { maxSteps: options.maxSteps }),
      codeIndex: index,
      subagents: subagentsMode === "on",
      todo: todoMode === "on",
      lsp: lspMode === "on",
      keepThinking: thinkingMode === "on",
      ...(network === undefined ? {} : { network }),
      ...(readsMode === undefined ? {} : { reads: readsMode }),
      ...(baseline === undefined ? {} : { agent: baseline }),
      ...(mcp === undefined ? {} : { mcp }),
      ...(addendum === undefined ? {} : { addendum }),
      ...(biome === undefined ? {} : { format: { on: formatMode === "on", biome } }),
      ...(sub === undefined
        ? {}
        : { subagentModel: { spec: sub.spec, model: () => sub.create(), info: sub.info } }),
      executor: executor.name === "host" ? "host" : "os",
      ...(options.keep ? { keep: true } : {}),
      onEvent: (taskId, event) => {
        if (event.type === "tool_call" && options.progress === undefined) {
          process.stderr.write(`  [${taskId}] ${event.call.name}\n`);
        }
        // For example the output limit (0.12): shows when a run recovered from a cut-off response.
        if (event.type === "notice") process.stderr.write(`  [${taskId}] ${event.text}\n`);
        if (event.type === "model_retry")
          process.stderr.write(
            `  [${taskId}] retry ${event.attempt}/${event.maxRetries}: ${event.reason}\n`,
          );
      },
    },
    (r) => {
      done++;
      const head = progressHead(options.progress, done, tasks.length);
      process.stderr.write(
        `${head}${r.passed ? "✓" : "✗"} ${r.id}: ${r.passed ? "pass" : "fail"} (${r.steps} steps)${r.reason ? `\n    ${r.reason.split("\n").slice(0, 3).join("\n    ")}` : ""}\n`,
      );
    },
    // A refused key or an unreachable API fails every run: stop at the first one (0.17).
    isSetupFailure,
  );

  const wallMs = Date.now() - started;
  if (results.length < tasks.length) {
    const last = results[results.length - 1];
    process.stderr.write(
      last !== undefined && isAuthFailure(last)
        ? `\nStopped after ${results.length} of ${tasks.length} run(s): the provider refused the API key or the access. Check ANTHROPIC_API_KEY (it wins over the stored key) or run \`garuda setup\`.\n`
        : last !== undefined && isMcpFailure(last)
          ? `\nStopped after ${results.length} of ${tasks.length} run(s): the --mcp server or its prepare command failed (see the reason above), so every other run would fail the same way.\n`
          : `\nStopped after ${results.length} of ${tasks.length} run(s): the API could not be reached (see the reason above), so every other run would fail the same way.\n`,
    );
  }
  const report = `${formatReport(results, { seed })}\nWall time: ${Math.round(wallMs / 1000)} s${parallel > 1 ? ` (${parallel} tasks at a time)` : ""}.`;
  writeFileSync(
    join(outDir, "report.json"),
    `${JSON.stringify({ ...(await reportV2({ model: resolved.spec, provider: resolved.provider, executor: executor.name, isolation: executor.isolation, seed, shuffle: options.shuffle === true, split, ...(mcp === undefined ? {} : { mcp }), ...(addendum === undefined ? {} : { addendum: { file: options.addendum ?? "", text: addendum } }), agent: baseline === undefined ? { name: "garuda" } : { name: "claude-code", ...(baseline.version === undefined ? {} : { version: baseline.version }) } }, chosen, results)), model: modelId, suite, repeat, codeIndex: index, subagents: subagentsMode, subagentModel: sub?.spec, todo: todoMode, lsp: lspMode, keepThinking: thinkingMode, format: formatMode, network: network ?? "off", reads: suite === "repo" ? "needed" : (readsMode ?? "needed"), batch: batchMode, parallel, wallMs, executor: executor.name, summary: summarize(results), results }, null, 2)}\n`,
  );
  process.stdout.write(`\n${report}\n\nSession files and report.json: ${outDir}\n`);
  return results.every((r) => r.passed) ? 0 : 2;
}

/** The repo suite of the project in the current folder (0.12), or the text for the user. */
export async function repoSuite(): Promise<RepoSuite | string> {
  const root = await gitRoot(process.cwd());
  if (root === undefined) return "-s repo needs a git repository: run it in your project.";
  let suite: RepoSuite | undefined;
  try {
    suite = await loadRepoSuite(root);
  } catch (error) {
    return (error as Error).message;
  }
  if (suite === undefined) {
    return `No repo suite in ${root}. Build it first: garuda eval --from-git`;
  }
  if (suite.tasks.length === 0) {
    return `The repo suite has no tasks. Build it again with more commits: garuda eval --from-git --commits 500`;
  }
  // The project may have moved since the suite was built: its commits are still here.
  return { ...suite, root };
}

async function gitRoot(cwd: string): Promise<string | undefined> {
  const r = await git(new HostExecutor(), cwd, ["rev-parse", "--show-toplevel"], { check: false });
  return r.exitCode === 0 ? realpathSync(r.stdout.trim()) : undefined;
}

/**
 * `garuda eval --from-git` (0.12, W3): turn recent commits that changed code and tests into eval
 * tasks. It runs the project's tests twice per candidate (at the parent with the new tests, and at
 * the commit), on this machine, as `garuda eval` runs its checks.
 */
async function buildFromGit(options: EvalCommandOptions): Promise<number> {
  const root = await gitRoot(process.cwd());
  if (root === undefined) {
    process.stderr.write("--from-git needs a git repository: run it in your project.\n");
    return 1;
  }
  const testCommand = options.testCommand ?? detectTestCommand(root, detectProfiles(root));
  if (testCommand === undefined) {
    process.stderr.write(
      'No test command found. Give one: garuda eval --from-git --test-command "npm test"\n',
    );
    return 1;
  }
  for (const [name, value] of [
    ["--commits", options.commits],
    ["--max-tasks", options.maxTasks],
  ] as const) {
    if (value !== undefined && !(Number.isInteger(value) && value > 0)) {
      process.stderr.write(`${name} must be a whole number above 0.\n`);
      return 1;
    }
  }
  // The check as an eval runs it obeys the team policy too (its sandbox rules).
  const { loadTeamPolicy } = await import("../permissions/policy.js");
  let team: Awaited<ReturnType<typeof loadTeamPolicy>>;
  try {
    team = await loadTeamPolicy();
  } catch (error) {
    process.stderr.write(`Team policy: ${(error as Error).message}\n`);
    return 1;
  }
  const { checkAsEval } = await import("../evals/runner.js");
  process.stderr.write(
    `Building the repo suite from ${options.commits ?? DEFAULT_COMMITS} recent commits${options.since === undefined ? "" : ` since ${options.since}`}${options.grep === undefined ? "" : ` that match /${options.grep}/`} in ${root}.\nEach candidate runs its own test files with \`${testCommand}\` twice on this machine (no sandbox), in a git worktree; your checkout does not change. A kept one runs a third time as an eval runs it: in a copy, in the sandbox.\n\n`,
  );
  const { suite, checked, skipped, failure, evalFailure } = await buildRepoSuite(
    new HostExecutor(),
    root,
    {
      testCommand,
      evalCheck: (sha, check) =>
        checkAsEval(root, sha, check, team === undefined ? {} : { policy: team.policy }),
      ...(options.commits === undefined ? {} : { commits: options.commits }),
      ...(options.since === undefined ? {} : { since: options.since }),
      ...(options.grep === undefined ? {} : { grep: options.grep }),
      ...(options.maxTasks === undefined ? {} : { maxTasks: options.maxTasks }),
      onProgress: (line) => process.stderr.write(`  ${line}\n`),
    },
  );
  const file = await saveRepoSuite(suite);
  const reasons = Object.entries(skipped)
    .sort((a, b) => b[1] - a[1])
    .map(([why, n]) => `  ${String(n).padStart(4)}  ${why}`);
  process.stdout.write(
    `${[
      `\n${suite.tasks.length} task(s) kept; ${checked} candidate(s) checked with the tests.`,
      ...(reasons.length === 0 ? [] : ["Skipped:", ...reasons]),
      ...(failure === undefined
        ? []
        : [
            `The first failure at a commit (${failure.sha.slice(0, 7)}: \`${failure.command}\`):`,
            ...failure.tail.split("\n").map((line) => `  ${line}`),
            'If every commit fails like this, the tests do not run in a worktree on this machine; give a working command with --test-command ("{files}" takes the test files).',
          ]),
      ...(evalFailure === undefined
        ? []
        : [
            `The first commit whose tests pass here but fail as an eval runs them (${evalFailure.sha.slice(0, 7)}: \`${evalFailure.command}\`):`,
            ...evalFailure.tail.split("\n").map((line) => `  ${line}`),
            "No model could pass such a task, so it is left out. A test that needs the network, or starts its own sandbox, fails like this.",
          ]),
      `Suite: ${file}`,
      ...(suite.tasks.length === 0
        ? ["No task: try more commits (--commits 500) or an older --since."]
        : ["Run it: garuda eval -s repo -m <model> (add --list to see the tasks)"]),
    ].join("\n")}\n`,
  );
  return suite.tasks.length === 0 ? 2 : 0;
}

/** `garuda eval --prepare java|python|swift|android|xcode`. */
async function prepare(name: string): Promise<number> {
  const id = toolchainId(name);
  if (id === undefined) {
    process.stderr.write(`Unknown toolchain ${name}. Use: java, python, swift, android, xcode.\n`);
    return 1;
  }
  const toolchain = TOOLCHAINS[id];
  if (toolchain.prepare !== undefined) {
    process.stderr.write(
      `Preparing ${toolchain.title}: running \`${toolchain.prepare}\` in a scratch project (downloads with network)…\n`,
    );
    const r = await prepareToolchain(id);
    if (!r.ok) {
      process.stderr.write(`It failed:\n${r.output}\n`);
      return 1;
    }
  }
  const [status] = await checkToolchains([id]);
  if (status?.ok) {
    process.stderr.write(`${toolchain.title}: ready.\n`);
    return 0;
  }
  process.stderr.write(`${toolchain.hint}\n${status?.output ?? ""}\n`);
  return 1;
}

/** Biome from Garuda's own dev dependencies, or undefined (an npm install or the single binary). */
function garudaBiome(): string | undefined {
  try {
    const pkg = createRequire(import.meta.url).resolve("@biomejs/biome/package.json");
    const bin = join(dirname(pkg), "bin", "biome");
    return existsSync(bin) ? bin : undefined;
  } catch {
    return undefined;
  }
}

/** `garuda eval compare <a> <b>` (0.17, T11a): two reports of the same tasks. */
export async function runEvalCompare(
  pathA: string,
  pathB: string,
  options: { seed?: number } = {},
): Promise<number> {
  const seed = options.seed ?? DEFAULT_SEED;
  if (!Number.isInteger(seed) || seed < 0) {
    process.stderr.write("--seed must be a whole number, 0 or more.\n");
    return 1;
  }
  let a: Awaited<ReturnType<typeof loadReport>>;
  let b: Awaited<ReturnType<typeof loadReport>>;
  try {
    [a, b] = await Promise.all([loadReport(pathA), loadReport(pathB)]);
  } catch (error) {
    process.stderr.write(`garuda eval compare: ${(error as Error).message}\n`);
    return 1;
  }
  const result = compareReports(a, b, { seed });
  if ("problems" in result) {
    process.stderr.write(
      `garuda eval compare: these reports cannot be compared.\n${result.problems.map((p) => `  ${p}`).join("\n")}\n`,
    );
    return 1;
  }
  process.stdout.write(`${formatComparison(a, b, result.comparison)}\n`);
  return 0;
}

/**
 * The Claude Code baseline (0.17, T11b): a Claude model, the `claude` program on PATH, and
 * ANTHROPIC_API_KEY. Options that change only Garuda are refused, so both arms differ in the agent
 * only. Returns the agent or the reason.
 */
export async function claudeCodeAgent(
  options: EvalCommandOptions,
  resolved: ResolvedModel,
): Promise<ClaudeCodeAgent | string> {
  if (resolved.provider !== "anthropic") {
    return `the baseline needs a Claude model; ${resolved.spec} is not one.`;
  }
  const garudaOnly: [string, unknown][] = [
    ["--index", options.index],
    ["--subagents", options.subagents],
    ["--subagent-model", options.subagentModel],
    ["--todo", options.todo],
    ["--lsp", options.lsp],
    ["--keep-thinking", options.keepThinking],
    ["--format", options.format],
    ["--batch", options.batch],
    ["--network", options.network],
    ["--mcp", options.mcp],
    ["--mcp-prepare", options.mcpPrepare],
    ["--addendum", options.addendum],
  ];
  const set = garudaOnly.filter(([, value]) => value !== undefined).map(([name]) => name);
  if (set.length > 0) {
    return `${set.join(", ")} change${set.length === 1 ? "s" : ""} Garuda only; leave ${set.length === 1 ? "it" : "them"} out of the baseline run.`;
  }
  const key = providerKeyValue("ANTHROPIC_API_KEY");
  if (key === undefined || key === "") {
    return "set ANTHROPIC_API_KEY (or store a key with `garuda setup`). A Claude subscription login is not used: the sandbox keeps the Keychain closed.";
  }
  const command = onPath("claude");
  if (command === undefined) {
    return "the `claude` program is not on PATH. Install Claude Code: npm install -g @anthropic-ai/claude-code";
  }
  const probe = await new HostExecutor().run(`'${command.replace(/'/g, "'\\''")}' --version`, {
    root: process.cwd(),
    sandbox: false,
    writePaths: [],
    denyWritePaths: [],
    denyReadPaths: [],
    network: false,
    envAllowlist: ["PATH", "HOME"],
    timeoutMs: 20_000,
    maxOutputBytes: 2_000,
  });
  const version = probe.exitCode === 0 ? probe.stdout.text.trim().split("\n")[0] : undefined;
  return {
    name: "claude-code",
    command,
    model: resolved.model,
    ...(version === undefined || version === "" ? {} : { version }),
    env: { ANTHROPIC_API_KEY: key },
  };
}

function onPath(program: string): string | undefined {
  for (const dir of (process.env.PATH ?? "").split(delimiter)) {
    const path = join(dir, program);
    if (dir !== "" && existsSync(path)) return path;
  }
  return undefined;
}

/**
 * The `--mcp` server (0.17): a server in the user's own ~/.garuda/mcp.json, enabled. A project's
 * servers are not offered: the A/B is of a server the user chose. Returns undefined without
 * `--mcp`, or the reason it cannot run.
 */
export async function chooseMcp(
  options: Pick<EvalCommandOptions, "mcp" | "mcpPrepare">,
  home: string,
): Promise<{ server: string; home: string; prepare?: string } | string | undefined> {
  if (options.mcp === undefined) {
    return options.mcpPrepare === undefined ? undefined : "--mcp-prepare needs --mcp <server>.";
  }
  const { loadMcpConfig } = await import("../mcp/config.js");
  const { servers, problems } = await loadMcpConfig({ home, root: home });
  const own = servers.filter((s) => s.source === "user");
  const server = own.find((s) => s.name === options.mcp);
  if (server === undefined) {
    const names = own.map((s) => s.name);
    return `--mcp ${options.mcp}: no server of that name in ~/.garuda/mcp.json${names.length === 0 ? "" : ` (yours: ${names.join(", ")})`}.${problems.length === 0 ? "" : `\n${problems.join("\n")}`}`;
  }
  if (!server.def.enabled) {
    return `--mcp ${options.mcp}: the server is disabled ("enabled": false) in ~/.garuda/mcp.json.`;
  }
  return {
    server: server.name,
    home,
    ...(options.mcpPrepare === undefined ? {} : { prepare: options.mcpPrepare }),
  };
}
