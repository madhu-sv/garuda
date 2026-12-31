import type { KnowledgeIndex } from "../knowledge/index.js";
import { BudgetExhausted, requestTokens, TokenBudget } from "../loop/budget.js";
import { callModelWithRetry } from "../loop/callModel.js";
import {
  type AgentEvent,
  type AgentStopReason,
  runAgent,
  usableServerTools,
} from "../loop/runAgent.js";
import { type Price, responseCost } from "../model/pricing.js";
import { serverCallText } from "../model/serverTools.js";
import type {
  ModelClient,
  ModelRequest,
  ModelResponse,
  ServerToolSpec,
  TextBlock,
  ToolUseBlock,
} from "../model/types.js";
import type { PermissionGate } from "../permissions/types.js";
import type { Executor } from "../sandbox/types.js";
import type { SubagentReport } from "../session/records.js";
import {
  addAssistantResponse,
  addUnreported,
  addUserMessage,
  budgetSpent,
  createSession,
  isCostIncomplete,
} from "../session/session.js";
import type { Journal } from "../session/store.js";
import { LIMITS } from "../tools/limits.js";
import {
  SubagentFailure,
  type ToolContext,
  type ToolHooks,
  type ToolRunner,
} from "../tools/types.js";
import { VERSION } from "../version.js";

/**
 * One child run (0.3, shared since 0.5 by explore and custom agents): a new session with its own
 * system prompt and tools, through the same permission engine, hooks and executor as the main
 * agent. It returns the child's last text, a line per tool call and a usage report. When the run
 * stops at a limit, one more call with no tools asks for the answer.
 */

export interface ChildModel {
  /** The model spec, for the session file and the report. */
  spec: string;
  client: () => Promise<ModelClient>;
  contextWindow: number;
  price?: Price;
}

export interface ChildLimits {
  /** Model calls per run. */
  maxSteps: number;
  /** Tokens per run (input, output and cache). */
  tokenBudget: number;
}

export interface ChildRun {
  /** Child session id, for example explore-x1 or agent-reviewer-x2. */
  id: string;
  system: string;
  prompt: string;
  tools: ToolRunner;
  model: ChildModel;
  permissions: PermissionGate;
  limits: ChildLimits;
  maxTokens: number;
  knowledge?: KnowledgeIndex;
  hooks?: ToolHooks;
  /** Runs bash for the child (custom agents with bash). */
  executor?: Executor;
  journal?: Journal;
  /** Executor name and isolation, for the child's start record. */
  executorInfo?: { name: string; isolation: string };
  /** Tools the provider runs (0.6: Claude's web search), when the child's model can. */
  serverTools?: readonly ServerToolSpec[];
}

export interface ChildResult {
  answer: string;
  /** One short line per tool call of the child, in order. */
  calls: string[];
  report: SubagentReport;
}

const WRAP_UP =
  "You reached the limit of this run. Do not call tools. Answer now with what you found and did, and say what is still open.";

const NO_ROOM =
  "The subagent stopped at its limit with no room in its token budget for a final answer. Give it a narrower task or a larger budget.";

export async function runChild(run: ChildRun, context: ToolContext): Promise<ChildResult> {
  const { journal, limits } = run;
  const session = createSession(context.root, run.id, journal);
  journal?.write({
    type: "start",
    sessionId: run.id,
    root: context.root,
    version: VERSION,
    model: run.model.spec,
    executor: run.executorInfo?.name ?? "none",
    isolation: run.executorInfo?.isolation ?? "none",
    limits: { ...limits, contextWindow: run.model.contextWindow },
  });
  addUserMessage(session, run.prompt);

  const model = await run.model.client();
  const calls: string[] = [];
  const onEvent = (event: AgentEvent) => {
    if (event.type !== "tool_call" && event.type !== "server_tool") return;
    const line =
      event.type === "tool_call"
        ? describeCall(event.call)
        : `${event.call.name} (Claude) ${serverCallText(event.call)}`;
    calls.push(line);
    context.progress?.(`step ${calls.length} · ${line}`);
  };
  const { diagnostics, format } = context;
  // Steps so far: one per assistant message (also when the run fails part way).
  const stepsSoFar = () => session.messages.filter((m) => m.role === "assistant").length;
  // The report counts the child session's whole usage: its responses, its compaction summaries and
  // the wrap-up call (0.14.1, review: compaction was missing).
  const report = (stopReason: string, steps: number): SubagentReport => {
    const costUsd = run.model.price === undefined ? undefined : session.costUsd;
    return {
      sessionId: run.id,
      model: run.model.spec,
      steps,
      stopReason,
      usage: session.usage,
      ...(costUsd === undefined ? {} : { costUsd }),
      ...(isCostIncomplete(session) ? { costIncomplete: true } : {}),
    };
  };
  // The child reserves in the turn's shared budget (0.17, T9): its own cap, inside what the parent
  // has left, never into the parent's room for its final answer.
  const budget = context.budget?.child(limits.tokenBudget, run.id);
  try {
    const result = await runAgent(session, {
      model,
      ...(budget === undefined ? {} : { budget }),
      tools: run.tools,
      system: run.system,
      permissions: run.permissions,
      ...(run.knowledge === undefined ? {} : { knowledge: run.knowledge }),
      ...(run.hooks === undefined ? {} : { hooks: run.hooks }),
      ...(run.executor === undefined ? {} : { executor: run.executor }),
      ...(run.serverTools === undefined ? {} : { serverTools: run.serverTools }),
      // Edits of a child get the same diagnostics and formatters as the parent's (0.14.1, review).
      ...(diagnostics === undefined ? {} : { diagnostics }),
      ...(format === undefined ? {} : { format }),
      // The user reviews what a child's commands changed, as for the parent's.
      ...(context.review === undefined ? {} : { review: context.review }),
      // The child's tool calls go to the parent's audit log (G07, 0.14 review).
      ...(context.audit === undefined ? {} : { audit: context.audit }),
      maxSteps: limits.maxSteps,
      tokenBudget: limits.tokenBudget,
      maxTokens: run.maxTokens,
      contextWindow: run.model.contextWindow,
      ...(run.model.price === undefined ? {} : { price: run.model.price }),
      signal: context.signal,
      onEvent,
      // One end record per child run: written below, after a possible wrap-up call.
      endRecord: false,
    });

    let steps = result.steps;
    let answer = lastText(session.messages);
    let end: string = result.stopReason;
    // G06: the wrap-up call is one more request, so it must fit in the budget that is left. It
    // costs at least the context of the last response plus its output limit. No room: no call.
    if (stoppedEarly(result.stopReason)) {
      // The wrap-up request is built first, and reserved like a main call (third review of 0.17):
      // the system prompt, the tool list, the conversation and the wrap-up note, plus maxTokens.
      const request = wrapUpRequest(model, run, [
        ...session.messages,
        { role: "user", content: [{ type: "text", text: WRAP_UP }] },
      ]);
      const reserve = requestTokens(session, request) + run.maxTokens;
      const fits = budgetSpent(session) + reserve <= limits.tokenBudget;
      let response: ModelResponse | undefined;
      if (fits) {
        try {
          // A view of the shared budget, or (no parent budget) the child's own: either way the
          // request reserves first, and with no reported usage its reservation stays spent.
          response = await callModelWithRetry(model, request, context.signal, () => {}, [], {
            budget:
              budget ??
              new TokenBudget(
                Math.max(0, limits.tokenBudget - budgetSpent(session)),
                undefined,
                (tokens) => addUnreported(session, tokens),
              ),
            tokens: reserve,
          });
        } catch (error) {
          if (!(error instanceof BudgetExhausted)) throw error;
        }
      }
      if (response === undefined) {
        answer = answer || NO_ROOM;
        end = "no_wrap_up";
      } else {
        context.progress?.("writing the answer");
        addUserMessage(session, WRAP_UP);
        steps++;
        const price = run.model.price;
        addAssistantResponse(
          session,
          response,
          steps,
          price === undefined ? undefined : responseCost(response, price),
        );
        answer = textOf(response.content) || answer;
        end = "wrap_up";
      }
    }
    // A subagent's answer has a bound (0.17, T9): the parent's budget keeps room for it.
    answer = capAnswer(answer);
    journal?.write({ type: "end", stopReason: end, steps });
    return { answer: answer.trim(), calls, report: report(result.stopReason, steps) };
  } catch (error) {
    const steps = stepsSoFar();
    const aborted = context.signal.aborted;
    journal?.write({ type: "end", stopReason: aborted ? "interrupted" : "error", steps });
    if (aborted) throw error;
    // The usage so far still counts for the parent session (0.14.1, review: it was lost).
    throw new SubagentFailure(
      error instanceof Error ? error.message : String(error),
      report("error", steps),
    );
  }
}

export function stoppedEarly(reason: AgentStopReason): boolean {
  return reason === "max_steps" || reason === "token_budget" || reason === "repeated_calls";
}

/** The text of the last assistant message that has text. */
function lastText(messages: readonly { role: string; content: readonly { type: string }[] }[]) {
  for (let i = messages.length - 1; i >= 0; i--) {
    const message = messages[i];
    if (message?.role !== "assistant") continue;
    const text = textOf(message.content);
    if (text !== "") return text;
  }
  return "";
}

function textOf(content: readonly { type: string }[]): string {
  return content
    .filter((b): b is TextBlock => b.type === "text")
    .map((b) => b.text)
    .join("")
    .trim();
}

/** One model call; tool calls in the response are ignored. */
/** The wrap-up request: the same system prompt and tool list as before (the API needs the tools
 * when the history holds tool calls; N2 too). */
function wrapUpRequest(
  model: ModelClient,
  run: ChildRun,
  messages: ModelRequest["messages"],
): ModelRequest {
  const serverTools = usableServerTools(model, run.serverTools);
  return {
    system: run.system,
    messages,
    tools: run.tools.specs().filter((t) => !serverTools.some((s) => s.type === t.name)),
    ...(serverTools.length === 0 ? {} : { serverTools }),
    maxTokens: run.maxTokens,
  };
}

/** Cut a subagent's answer to LIMITS.childAnswerChars, with a note. */
export function capAnswer(answer: string): string {
  const max = LIMITS.childAnswerChars;
  if (answer.length <= max) return answer;
  return `${answer.slice(0, max - 120)}\n[… the answer was cut: a subagent's answer is at most ${max} characters]`;
}

/** A short line for one child call: `grep /Coupon/ in src`. */
export function describeCall(call: ToolUseBlock): string {
  const input = (call.input ?? {}) as Record<string, unknown>;
  const str = (key: string) => (typeof input[key] === "string" ? (input[key] as string) : "");
  const cut = (text: string) => (text.length <= 80 ? text : `${text.slice(0, 79)}…`);
  switch (call.name) {
    case "read_file":
      return `read_file ${cut(str("path"))}`;
    case "glob":
      return `glob ${cut(str("pattern"))}`;
    case "grep":
      return `grep /${cut(str("pattern"))}/${str("path") ? ` in ${cut(str("path"))}` : ""}`;
    case "bash":
      return `bash ${cut(str("command"))}`;
    case "edit_file":
    case "write_file":
      return `${call.name} ${cut(str("path"))}`;
    default:
      return `${call.name} ${cut(JSON.stringify(call.input))}`;
  }
}
