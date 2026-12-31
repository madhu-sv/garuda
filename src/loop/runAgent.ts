import type { AuditLogger } from "../audit/logger.js";
import { compactIfNeeded, compactionDue, SUMMARY_MAX_TOKENS } from "../context/compact.js";
import type { KnowledgeIndex } from "../knowledge/index.js";
import { isBoundThinkingError } from "../model/errors.js";
import { type Price, responseCost } from "../model/pricing.js";
import { hasThinking, withoutThinking } from "../model/thinking.js";
import {
  addUsage,
  type ModelClient,
  type ModelRequest,
  type ModelResponse,
  reportedUsage,
  type ServerToolResultBlock,
  type ServerToolSpec,
  type StopReason,
  type ThinkingRequest,
  type ToolUseBlock,
  type Usage,
  ZERO_USAGE,
} from "../model/types.js";
import type { PermissionGate } from "../permissions/types.js";
import type { Executor } from "../sandbox/types.js";
import {
  addAssistantResponse,
  addChildDebit,
  addChildReport,
  addContinuation,
  addToolResults,
  addUnreported,
  budgetSpent,
  closeOpenToolCalls,
  type Session,
} from "../session/session.js";
import { LIMITS } from "../tools/limits.js";
import type {
  CommandReviewer,
  DiagnosticsSource,
  FormatSource,
  ToolContext,
  ToolHooks,
  ToolRunner,
} from "../tools/types.js";
import { type Budget, BudgetExhausted, requestTokens, TokenBudget } from "./budget.js";
import { callModelWithRetry, MODEL_RETRY_DELAYS_MS } from "./callModel.js";
import type { AgentEvent } from "./events.js";
import {
  type AgentStopReason,
  continuationNote,
  DEFAULT_MAX_STEPS,
  DEFAULT_MAX_TOKENS,
  DEFAULT_TOKEN_BUDGET,
  finalReason,
  MAX_OUTPUT_RECOVERIES,
  RECOVERY_MAX_TOKENS,
  thinkingMaxTokens,
  usableServerTools,
} from "./limits.js";
import { repeated, signature } from "./loopDetector.js";
import { runTools } from "./toolRunner.js";

// Re-export for public API and backwards compatibility:
export type { AgentEvent } from "./events.js";
export {
  type AgentStopReason,
  continuationNote,
  DEFAULT_MAX_STEPS,
  DEFAULT_MAX_TOKENS,
  DEFAULT_TOKEN_BUDGET,
  MAX_OUTPUT_RECOVERIES,
  RECOVERY_MAX_TOKENS,
  thinkingMaxTokens,
  usableServerTools,
} from "./limits.js";
export { REPEAT_LIMIT, signature } from "./loopDetector.js";

export interface AgentDeps {
  model: ModelClient;
  tools: ToolRunner;
  system: string;
  /** Every tool call passes this check (F17–F20). Tests use an AutoApprover. */
  permissions: PermissionGate;
  /** Runs bash commands (N8). Without it, bash calls fail. */
  executor?: Executor;
  /** The local code index for the code tools. Without it, those tools fail. */
  knowledge?: KnowledgeIndex;
  /** The user's hooks around tool calls (0.2). */
  hooks?: ToolHooks;
  /** Language server diagnostics after edits (0.4). */
  diagnostics?: DiagnosticsSource;
  /** Review mode: the user reviews the project files that a command changed. */
  review?: CommandReviewer;
  /** The project's formatter after edits (0.10). */
  format?: FormatSource;
  /** Structured audit logger (0.17). */
  audit?: AuditLogger;
  maxTokens?: number;
  /** Stop after this many model calls in one run (F6). */
  maxSteps?: number;
  /** Stop when the session has used this many tokens in total (F6). */
  tokenBudget?: number;
  /**
   * The shared budget of the agent tree (0.17, T9). A child run gets a view of its parent's. Absent:
   * the run makes its own, with what is left of `tokenBudget` in the session.
   */
  budget?: Budget;
  /** Context window of the model. Compaction starts at 80% of it (F23). */
  contextWindow?: number;
  /** Model price. Without it, cost stays unknown. */
  price?: Price;
  signal?: AbortSignal;
  onEvent?: (event: AgentEvent) => void;
  /** Waits before each retry of a broken model stream. Default: 1 s, then 4 s. */
  retryDelaysMs?: readonly number[];
  /** Tools that the provider runs (0.6: Claude's web search). */
  serverTools?: readonly ServerToolSpec[];
  /** Keep Claude's thinking blocks in the conversation (0.9, default true). */
  keepThinking?: boolean;
  /** What each request asks of Claude's thinking (0.9, /thinking). */
  thinking?: ThinkingRequest;
  /**
   * Write the "end" record when the run stops (default true). A subagent run writes its own
   * single end record after its wrap-up call (0.14.1, review: there were two).
   */
  endRecord?: boolean;
}

export interface AgentResult {
  stopReason: AgentStopReason;
  steps: number;
  /** Provider-reported token use for this run only; unknown reservations are separate. */
  usage: Usage;
  /** Time spent in model calls in this run, retries included (0.5). */
  apiMs: number;
  /** The stop reason of the last model response (0.5). */
  modelStopReason?: StopReason;
  /** Full reservations charged in this run without provider-reported usage; separate from `usage`. */
  unreportedTokens?: number;
}

/**
 * The agent loop (F5). Rule: the loop receives all dependencies as arguments
 * and never imports the CLI. Tests, evals and replay run it with a fake model.
 */
export async function runAgent(session: Session, deps: AgentDeps): Promise<AgentResult> {
  const maxSteps = deps.maxSteps ?? DEFAULT_MAX_STEPS;
  const budget = deps.tokenBudget ?? DEFAULT_TOKEN_BUDGET;
  const signal = deps.signal ?? new AbortController().signal;
  const emit = deps.onEvent ?? (() => {});
  const price = deps.price;
  const cost = (r: ModelResponse) => (price === undefined ? undefined : responseCost(r, price));
  // Compute the tool list once, so every request in the run sends the same bytes (N2).
  const serverTools = usableServerTools(deps.model, deps.serverTools);
  // A server tool replaces a client tool of the same name (0.6: Claude's web_search over Tavily's).
  const tools = deps.tools.specs().filter((t) => !serverTools.some((s) => s.type === t.name));
  // One budget for this run and its children (0.17, T9): every model call reserves in it first.
  const shared: Budget =
    deps.budget ??
    new TokenBudget(Math.max(0, budget - budgetSpent(session)), undefined, (tokens) =>
      addUnreported(session, tokens),
    );
  const stopTrackingChildren = shared.onChildSpend((id, tokens) =>
    addChildDebit(session, id, tokens),
  );
  const initialSpend = shared.spent;
  const initialReported = budgetSpent(session) - session.unreportedTokens;
  const recent: string[] = [];
  let usage = ZERO_USAGE;
  let steps = 0;
  let apiMs = 0;
  let modelStopReason: StopReason | undefined;
  let outputLimit = thinkingMaxTokens(deps.maxTokens ?? DEFAULT_MAX_TOKENS, deps.thinking);
  let recoveries = 0;

  const finish = (stopReason: AgentStopReason): AgentResult => {
    if (deps.endRecord !== false) session.journal?.write({ type: "end", stopReason, steps });
    const reported = budgetSpent(session) - session.unreportedTokens - initialReported;
    const unreportedTokens = Math.max(0, shared.spent - initialSpend - reported);
    return {
      stopReason,
      steps,
      usage,
      apiMs,
      ...(unreportedTokens > 0 ? { unreportedTokens } : {}),
      ...(modelStopReason === undefined ? {} : { modelStopReason }),
    };
  };

  // True while a main model call waits for its reservation: a refused call is not a step.
  let calling = false;
  try {
    closeOpenToolCalls(session);
    return await loop();
  } catch (error) {
    if (!(error instanceof BudgetExhausted)) throw error;
    if (calling) steps--;
    return finish("token_budget");
  } finally {
    stopTrackingChildren();
  }

  async function loop(): Promise<AgentResult> {
    while (steps < maxSteps) {
      signal.throwIfAborted();
      if (budgetSpent(session) >= budget) return finish("token_budget");

      if (deps.contextWindow !== undefined) {
        const result = await compactIfNeeded(
          session,
          deps.model,
          {
            contextWindow: deps.contextWindow,
            costOf: cost,
            ...(deps.retryDelaysMs === undefined ? {} : { retryDelaysMs: deps.retryDelaysMs }),
            budget: shared,
          },
          signal,
        );
        if (result !== undefined) emit({ type: "compaction", result });
      }

      steps++;
      let request: ModelRequest = {
        system: deps.system,
        messages: session.messages,
        tools,
        ...(serverTools.length === 0 ? {} : { serverTools }),
        maxTokens: outputLimit,
        ...(deps.thinking === undefined ? {} : { thinking: deps.thinking }),
      };
      const started = performance.now();
      const reserve = requestTokens(session, request) + outputLimit;
      calling = true;
      const send = () =>
        callModelWithRetry(
          deps.model,
          request,
          signal,
          emit,
          deps.retryDelaysMs ?? MODEL_RETRY_DELAYS_MS,
          { budget: shared, tokens: reserve },
        );
      const received = await send()
        .catch((error: unknown) => {
          // The instructions or the tool list changed since the model thought (0.24), for example
          // a resume after an edit of AGENTS.md: go on without the old thinking.
          if (!isBoundThinkingError(error) || !hasThinking(session.messages)) throw error;
          session.messages = withoutThinking(session.messages);
          request = { ...request, messages: session.messages };
          emit({
            type: "notice",
            text: "The instructions, the tools or older messages changed, so the model cannot use its earlier thinking. Garuda goes on without it.",
          });
          return send();
        })
        .finally(() => {
          apiMs += performance.now() - started;
        });
      calling = false;
      const kept =
        deps.keepThinking === false
          ? { ...received, content: received.content.filter((b) => b.type !== "thinking") }
          : received;
      // Output limit (0.12): a cut-off response keeps its text only; the model is asked to go on
      // with more room.
      const cutOff = kept.stopReason === "max_tokens" && recoveries < MAX_OUTPUT_RECOVERIES;
      const response = cutOff
        ? {
            ...kept,
            content: kept.content.filter((b) => b.type === "text" && b.text.trim() !== ""),
          }
        : kept;
      modelStopReason = response.stopReason;
      usage = addUsage(usage, reportedUsage(response));
      addAssistantResponse(session, response, steps, cost(response));
      emit({ type: "step_end", step: steps, usage: reportedUsage(response), response });
      for (const call of response.content) {
        if (call.type !== "server_tool_use") continue;
        const result = response.content.find(
          (b): b is ServerToolResultBlock =>
            b.type === "server_tool_result" && b.toolUseId === call.id,
        );
        emit({ type: "server_tool", call, ...(result === undefined ? {} : { result }) });
      }

      if (cutOff) {
        recoveries++;
        const limit = outputLimit;
        outputLimit = Math.max(outputLimit, RECOVERY_MAX_TOKENS);
        const dropped = kept.content.some((b) => b.type === "tool_use");
        addContinuation(session, continuationNote(limit, dropped), outputLimit);
        emit({
          type: "notice",
          text: `The response hit the output limit (${limit} tokens); Garuda asks the model to go on with ${outputLimit}.`,
        });
        continue;
      }

      const calls = response.content.filter((b): b is ToolUseBlock => b.type === "tool_use");
      if (calls.length === 0 && response.stopReason === "pause_turn") continue;
      if (calls.length === 0) return finish(finalReason(response));

      const context: ToolContext = {
        root: session.root,
        signal,
        permissions: deps.permissions,
        files: session.files,
        ...(deps.executor === undefined ? {} : { executor: deps.executor }),
        ...(deps.knowledge === undefined ? {} : { knowledge: deps.knowledge }),
        ...(deps.hooks === undefined ? {} : { hooks: deps.hooks }),
        ...(deps.diagnostics === undefined ? {} : { diagnostics: deps.diagnostics }),
        ...(deps.review === undefined ? {} : { review: deps.review }),
        ...(deps.format === undefined ? {} : { format: deps.format }),
        ...(deps.audit === undefined ? {} : { audit: deps.audit }),
        budget: shared,
      };
      // Protect the next request's own estimate: the current reported context, a full result
      // message (ids and JSON structure included), worst-case JSON escaping, and its output limit.
      const resultMessage = [
        {
          role: "user",
          content: calls.map((call) => ({
            type: "tool_result",
            toolUseId: call.id,
            content: "",
            isError: false,
          })),
        },
      ];
      const resultChars =
        JSON.stringify(resultMessage).length +
        calls.reduce((sum, call) => sum + 6 * resultBound(deps.tools, call), 0);
      const next = requestTokens(session, request) + Math.ceil(resultChars / 4);
      // A compaction that is due runs first, and its summary request reserves at least the whole
      // conversation plus its output limit (Codex review of 1370184: before, the floor left it out).
      const summary =
        deps.contextWindow !== undefined && compactionDue(session, deps.contextWindow)
          ? next + SUMMARY_MAX_TOKENS
          : 0;
      shared.setFloor(next + outputLimit + summary);
      const { results, meta } = await runTools(calls, deps, context, emit).finally(() =>
        shared.setFloor(0),
      );
      addToolResults(session, results, meta);
      for (const { subagent } of meta) {
        if (subagent === undefined) continue;
        addChildReport(session, subagent);
        usage = addUsage(usage, subagent.usage);
      }

      for (const call of calls) recent.push(signature(call));
      if (repeated(recent)) return finish("repeated_calls");
    }

    return finish("max_steps");
  }
}

/** Raw character cap of the complete result, matching the registry's final cap. */
function resultBound(tools: ToolRunner, call: ToolUseBlock): number {
  const subagent = tools.runsSubagent?.(call.name) === true;
  return subagent ? LIMITS.childAnswerChars : LIMITS.resultChars;
}
