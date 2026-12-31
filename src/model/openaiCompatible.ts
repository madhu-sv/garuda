import { extraContent, geminiSchema, isGemini, quotaProblem, reasoningEffort } from "./gemini.js";
import { withoutServerBlocks } from "./serverTools.js";
import { extractTextToolCalls, StreamHold, type TextToolCallMode } from "./textToolCalls.js";
import type {
  AttemptMeter,
  ContentBlock,
  Message,
  ModelClient,
  ModelEvent,
  ModelRequest,
  ModelResponse,
  StopReason,
  StreamOptions,
  TextBlock,
  ToolSpec,
  ToolUseBlock,
  Usage,
} from "./types.js";

/**
 * The OpenAI-compatible adapter (0.3): the Chat Completions API that Ollama, LM Studio,
 * llama.cpp, vLLM and OpenRouter serve. It uses fetch and server-sent events, with no SDK.
 * Mapping functions are pure and exported for tests.
 *
 * Differences from the Anthropic adapter:
 * - No cache breakpoints: the API has none. The system prompt and the tool list still keep the
 *   same bytes (N2), so servers with automatic prefix caching reuse them.
 * - Tool results become "tool" messages; the tool call id links them.
 * - Missing or incomplete usage gets a labelled estimate for context sizing. Its reservation stays spent.
 * - Some small models write a tool call as JSON text. Under the model's "textToolCalls" mode it
 *   becomes a real call (see textToolCalls.ts). While streamed text can still be one, the adapter
 *   holds it back from the screen.
 */

export interface OpenAICompatibleOptions {
  provider: string;
  baseUrl: string;
  model: string;
  apiKey?: string;
  /** How to read tool calls that the model writes as text. Default "whole". */
  textToolCalls?: TextToolCallMode;
  /** For tests. */
  fetch?: typeof fetch;
  /** Waits before retry 1 and 2, in ms. */
  retryDelaysMs?: readonly number[];
}

const RETRY_STATUS = new Set([408, 409, 429, 500, 502, 503, 504]);
const DEFAULT_RETRY_DELAYS = [1_000, 4_000];
const MAX_RETRY_AFTER_MS = 30_000;

export class OpenAICompatibleClient implements ModelClient {
  private readonly fetch: typeof fetch;
  private readonly delays: readonly number[];
  private readonly gemini: boolean;

  constructor(private readonly options: OpenAICompatibleOptions) {
    this.gemini = isGemini(options.baseUrl);
    this.fetch = options.fetch ?? fetch;
    this.delays = options.retryDelaysMs ?? DEFAULT_RETRY_DELAYS;
  }

  async *stream(request: ModelRequest, options?: StreamOptions): AsyncIterable<ModelEvent> {
    const http = await this.post(
      toWireBody(this.options.model, request, this.gemini),
      options?.signal,
      options?.meter,
    );
    const mode =
      request.tools.length === 0
        ? "off"
        : (this.options.textToolCalls ?? (this.gemini ? "off" : "whole"));
    const state = newStreamState();
    // Holds back text while it can still be a tool call written as text.
    const hold = new StreamHold(mode);
    for await (const data of sseData(http.body as ReadableStream<Uint8Array>, options?.signal)) {
      if (data === "[DONE]") break;
      let chunk: WireChunk;
      try {
        chunk = JSON.parse(data) as WireChunk;
      } catch {
        continue;
      }
      if (chunk.error !== undefined)
        throw new Error(`${this.options.provider}: ${errorText(chunk.error)}`);
      const shown = hold.push(applyChunk(state, chunk));
      if (shown !== "") yield { type: "text_delta", text: shown };
    }
    const response = finishResponse(state, request, mode, this.gemini);
    // Show the held text, without the parts that became tool calls.
    const held = hold.rest();
    if (held !== "") {
      const became = response.content.some((b) => b.type === "tool_use") && state.calls.size === 0;
      const shown = became
        ? (extractTextToolCalls(held, toolNames(request), mode)?.text ?? held)
        : held;
      if (shown.trim() !== "") yield { type: "text_delta", text: shown };
    }
    yield { type: "response", response };
  }

  private async post(
    body: unknown,
    signal: AbortSignal | undefined,
    meter: AttemptMeter | undefined,
  ): Promise<Response> {
    const url = `${this.options.baseUrl.replace(/\/+$/, "")}/chat/completions`;
    const headers: Record<string, string> = {
      "content-type": "application/json",
      accept: "text/event-stream",
    };
    if (this.options.apiKey !== undefined) headers.authorization = `Bearer ${this.options.apiKey}`;
    for (let attempt = 0; ; attempt++) {
      let response: Response;
      try {
        response = await this.fetch(url, {
          method: "POST",
          headers,
          body: JSON.stringify(body),
          ...(signal === undefined ? {} : { signal }),
        });
      } catch (error) {
        if (signal?.aborted) throw error;
        const cause = causeCode(error);
        if (attempt < this.delays.length && cause !== "ECONNREFUSED") {
          await sleep(this.delays[attempt] ?? 1_000, signal);
          // The token budget (0.17): the failed request keeps its reservation; the retry reserves.
          meter?.retry();
          continue;
        }
        throw new Error(
          cause === "ECONNREFUSED"
            ? `Cannot reach ${this.options.provider} at ${this.options.baseUrl}. Is the server running?`
            : networkErrorText(this.options.provider, url, error),
        );
      }
      if (response.ok && response.body !== null) return response;
      const text = httpErrorText(await response.text().catch(() => ""));
      const quota =
        this.gemini && response.status === 429 ? quotaProblem(this.options.model, text) : undefined;
      if (quota !== undefined) throw new Error(`${this.options.provider}: ${shorten(quota)}`);
      if (RETRY_STATUS.has(response.status) && attempt < this.delays.length) {
        const retryAfter = Number(response.headers.get("retry-after")) * 1_000;
        const wait =
          Number.isFinite(retryAfter) && retryAfter > 0
            ? Math.min(retryAfter, MAX_RETRY_AFTER_MS)
            : (this.delays[attempt] ?? 1_000);
        await sleep(wait, signal);
        meter?.retry();
        continue;
      }
      // Cut only here: half a JSON body cannot be read.
      throw new Error(`${this.options.provider} answered ${response.status}: ${shorten(text)}`);
    }
  }
}

// Wire types (the parts Garuda uses).

type WireMessage =
  | { role: "system" | "user"; content: string }
  | { role: "assistant"; content: string | null; tool_calls?: WireToolCall[] }
  | { role: "tool"; tool_call_id: string; content: string };

interface WireToolCall {
  id: string;
  type: "function";
  function: { name: string; arguments: string };
  /** Gemini's thought signature (0.25). */
  extra_content?: { google: { thought_signature: string } };
}

interface WireChunk {
  choices?: {
    delta?: {
      content?: string | null;
      refusal?: string | null;
      tool_calls?: {
        index?: number;
        id?: string;
        function?: { name?: string; arguments?: string };
        extra_content?: { google?: { thought_signature?: unknown } | null } | null;
      }[];
    };
    finish_reason?: string | null;
  }[];
  usage?: {
    prompt_tokens?: number;
    completion_tokens?: number;
    total_tokens?: number;
    prompt_tokens_details?: { cached_tokens?: number } | null;
  } | null;
  error?: unknown;
}

export function toWireBody(
  model: string,
  request: ModelRequest,
  gemini = false,
): Record<string, unknown> {
  return {
    model,
    messages: toWireMessages(request.system, request.messages, gemini),
    ...(request.tools.length === 0 ? {} : { tools: toWireTools(request.tools, gemini) }),
    ...(gemini ? reasoningEffort(request.thinking?.effort) : {}),
    max_tokens: request.maxTokens,
    stream: true,
    stream_options: { include_usage: true },
  };
}

export function toWireTools(tools: readonly ToolSpec[], gemini = false) {
  return tools.map((tool) => ({
    type: "function" as const,
    function: {
      name: tool.name,
      description: tool.description,
      parameters: gemini ? geminiSchema(tool.inputSchema) : tool.inputSchema,
    },
  }));
}

/**
 * Garuda's messages to Chat Completions messages. A user message with tool results becomes one
 * "tool" message per result (in order), then a user message with any text blocks.
 */
export function toWireMessages(
  system: string,
  messages: readonly Message[],
  gemini = false,
): WireMessage[] {
  const out: WireMessage[] = [{ role: "system", content: system }];
  for (const message of messages) {
    if (message.role === "assistant") {
      // Claude's web search blocks (after /models) become text: titles and URLs (0.6).
      const text = withoutServerBlocks(message.content)
        .filter((b): b is TextBlock => b.type === "text")
        .map((b) => b.text)
        .join("");
      const calls = message.content.filter((b): b is ToolUseBlock => b.type === "tool_use");
      out.push({
        role: "assistant",
        content: text === "" ? null : text,
        ...(calls.length === 0
          ? {}
          : {
              tool_calls: calls.map((c, index) => ({
                id: c.id,
                type: "function" as const,
                function: { name: c.name, arguments: JSON.stringify(c.input ?? {}) },
                ...(gemini ? extraContent(c, index) : {}),
              })),
            }),
      });
      continue;
    }
    const texts: string[] = [];
    for (const block of message.content) {
      if (block.type === "tool_result") {
        out.push({
          role: "tool",
          tool_call_id: block.toolUseId,
          content: block.isError
            ? `Error: ${block.content.replace(/^Error: /, "")}`
            : block.content,
        });
      } else if (block.type === "text") {
        texts.push(block.text);
      }
    }
    if (texts.length > 0) out.push({ role: "user", content: texts.join("\n\n") });
  }
  return out;
}

// Stream state.

interface StreamState {
  text: string;
  refusal: string;
  calls: Map<number, { id?: string; name: string; args: string; signature?: string }>;
  /** The provider's index of a call to its place in `calls`. */
  places: Map<number, number>;
  finish: string | undefined;
  usage: WireChunk["usage"];
}

function newStreamState(): StreamState {
  return {
    text: "",
    refusal: "",
    calls: new Map(),
    places: new Map(),
    finish: undefined,
    usage: undefined,
  };
}

/** Apply one chunk; return the new text for the live view. */
export function applyChunk(state: StreamState, chunk: WireChunk): string {
  if (chunk.usage) state.usage = chunk.usage;
  const choice = chunk.choices?.[0];
  if (choice === undefined) return "";
  if (choice.finish_reason) state.finish = choice.finish_reason;
  const delta = choice.delta ?? {};
  if (delta.refusal) state.refusal += delta.refusal;
  for (const [position, call] of (delta.tool_calls ?? []).entries()) {
    const index = call.index ?? position;
    // Gemini sends parallel calls in chunks of their own with no index, or all with index 0: a new
    // id is a new call (0.25). Before, two calls became one with both names.
    let place = state.places.get(index) ?? index;
    const open = state.calls.get(place);
    if (call.id && open?.id !== undefined && open.id !== call.id) {
      const known = [...state.calls].find(([, c]) => c.id === call.id)?.[0];
      place = known ?? Math.max(...state.calls.keys()) + 1;
    }
    state.places.set(index, place);
    const entry = state.calls.get(place) ?? { name: "", args: "" };
    if (call.id) entry.id = call.id;
    if (call.function?.name) entry.name += call.function.name;
    if (call.function?.arguments) entry.args += call.function.arguments;
    const signature = call.extra_content?.google?.thought_signature;
    if (typeof signature === "string" && signature !== "") entry.signature = signature;
    state.calls.set(place, entry);
  }
  const text = delta.content ?? "";
  state.text += text;
  return text;
}

export function finishResponse(
  state: StreamState,
  request: ModelRequest,
  mode: TextToolCallMode = "whole",
  gemini = false,
): ModelResponse {
  const content: (TextBlock | ToolUseBlock)[] = [];
  const text = state.text + (state.refusal === "" ? "" : state.refusal);
  // Some local servers send no id: make one, so results can refer to it.
  const newId = (n: number) => `call_${Date.now().toString(36)}_${n}`;
  const fromText =
    state.calls.size === 0 && state.refusal === "" && state.finish !== "length"
      ? extractTextToolCalls(text, toolNames(request), mode)
      : undefined;
  if (fromText !== undefined) {
    if (fromText.text !== "") content.push({ type: "text", text: fromText.text });
    for (const [i, call] of fromText.calls.entries())
      content.push({ type: "tool_use", id: newId(i + 1), name: call.name, input: call.input });
  } else if (text !== "") {
    content.push({ type: "text", text });
  }
  let n = 0;
  for (const [, call] of [...state.calls.entries()].sort(([a], [b]) => a - b)) {
    if (call.name === "") continue;
    n++;
    content.push({
      type: "tool_use",
      id: call.id ?? newId(n),
      name: call.name,
      input: parseArguments(call.args),
      ...(call.signature === undefined ? {} : { signature: call.signature }),
    });
  }
  const reported = providerUsage(state.usage, gemini);
  return {
    content,
    stopReason: stopReason(state, content),
    usage: reported ?? estimatedUsage(request, content),
    ...(reported === undefined ? { usageReported: false } : {}),
  };
}

function toolNames(request: ModelRequest): Set<string> {
  return new Set(request.tools.map((t) => t.name));
}

/**
 * Tool arguments as JSON. Broken JSON (common with small models) stays a string, so the
 * tool's input check rejects it and the model sees why and can try again.
 */
export function parseArguments(args: string): unknown {
  if (args.trim() === "") return {};
  try {
    return JSON.parse(args);
  } catch {
    return args;
  }
}

function stopReason(state: StreamState, content: readonly ContentBlock[]): StopReason {
  if (state.refusal !== "" || state.finish === "content_filter") return "refusal";
  if (content.some((b) => b.type === "tool_use")) return "tool_use";
  if (state.finish === "length") return "max_tokens";
  if (state.finish === "stop" || state.finish === undefined || state.finish === "tool_calls")
    return "end_turn";
  return "other";
}

/** Both totals must be present and valid before a reservation can be released. */
function providerUsage(u: WireChunk["usage"], gemini: boolean): Usage | undefined {
  const input = u?.prompt_tokens;
  let output = u?.completion_tokens;
  // Gemini leaves its thinking out of completion_tokens; the total has it.
  if (gemini && tokenCount(input) && tokenCount(output) && tokenCount(u?.total_tokens))
    output = Math.max(output, u.total_tokens - input);
  const cached = u?.prompt_tokens_details?.cached_tokens ?? 0;
  if (!tokenCount(input) || !tokenCount(output) || !tokenCount(cached) || cached > input)
    return undefined;
  return {
    inputTokens: input - cached,
    outputTokens: output,
    cacheReadTokens: cached,
    cacheWriteTokens: 0,
  };
}

function tokenCount(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

/** Kept on the response for context tracking, never used as provider-reported expenditure. */
function estimatedUsage(request: ModelRequest, content: readonly ContentBlock[]): Usage {
  const chars = (value: unknown) => JSON.stringify(value).length;
  return {
    inputTokens: Math.ceil(
      (request.system.length + chars(request.messages) + chars(request.tools)) / 4,
    ),
    outputTokens: Math.ceil(chars(content) / 4),
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
  };
}

/** The "data:" payloads of a server-sent event stream. */
export async function* sseData(
  body: ReadableStream<Uint8Array>,
  signal?: AbortSignal,
): AsyncIterable<string> {
  const decoder = new TextDecoder();
  let buffer = "";
  let data: string[] = [];
  const reader = body.getReader();
  const onAbort = () => void reader.cancel().catch(() => {});
  signal?.addEventListener("abort", onAbort, { once: true });
  try {
    for (;;) {
      signal?.throwIfAborted();
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let newline = buffer.indexOf("\n");
      while (newline !== -1) {
        const line = buffer.slice(0, newline).replace(/\r$/, "");
        buffer = buffer.slice(newline + 1);
        if (line === "") {
          if (data.length > 0) yield data.join("\n");
          data = [];
        } else if (line.startsWith("data:")) {
          data.push(line.slice(5).replace(/^ /, ""));
        }
        newline = buffer.indexOf("\n");
      }
    }
    if (data.length > 0) yield data.join("\n");
  } finally {
    signal?.removeEventListener("abort", onAbort);
    signal?.throwIfAborted();
  }
}

/** The network error code; with IPv4 and IPv6 tried, undici wraps the codes in an AggregateError. */
function causeCode(error: unknown): string | undefined {
  const cause = (error as { cause?: { code?: string; errors?: { code?: string }[] } }).cause;
  return cause?.code ?? cause?.errors?.find((e) => e.code !== undefined)?.code;
}

const shorten = (text: string) => (text.length <= 700 ? text : `${text.slice(0, 699)}…`);

const NETWORK_REASONS: Readonly<Record<string, string>> = {
  ENOTFOUND: "the name does not resolve",
  EAI_AGAIN: "the name does not resolve right now",
  ETIMEDOUT: "no answer in time",
  UND_ERR_CONNECT_TIMEOUT: "no answer in time",
  UND_ERR_HEADERS_TIMEOUT: "no answer in time",
  ECONNRESET: "the other side ended it",
  UND_ERR_SOCKET: "the other side ended it",
  EHOSTUNREACH: "there is no route to it",
  ENETUNREACH: "there is no route to it",
};

/**
 * fetch says only "fetch failed"; its cause has the reason (0.25). The code tells a DNS problem from
 * a firewall or a certificate that a proxy replaced.
 */
function networkErrorText(provider: string, url: string, error: unknown): string {
  const code = causeCode(error);
  const { cause, message } = error as { cause?: { message?: string }; message: string };
  if (code === undefined && cause === undefined) return `${provider}: ${message}`;
  const known = code === undefined ? undefined : NETWORK_REASONS[code];
  const why = known ?? (cause?.message ?? message).replace(/\s+/g, " ").trim().slice(0, 200);
  return `Cannot reach ${provider} at ${new URL(url).host}: ${why}${code === undefined ? "" : ` (${code})`}. Check your network, VPN, proxy or firewall.`;
}

function errorText(error: unknown): string {
  if (typeof error === "string") return error;
  const message = (error as { message?: unknown })?.message;
  return typeof message === "string" ? message : JSON.stringify(error).slice(0, 300);
}

/** A readable error; hint at the context window when the server says the prompt is too long. */
function httpErrorText(body: string): string {
  let message = body;
  try {
    // Gemini wraps the error in a list.
    const parsed = JSON.parse(body) as { error?: unknown } | { error?: unknown }[];
    message = errorText((Array.isArray(parsed) ? parsed[0] : parsed)?.error ?? body);
  } catch {
    // Not JSON: keep the text.
  }
  const hint = /context|too long|maximum.*tokens|num_ctx/i.test(message)
    ? " (The conversation may be larger than the model's context window. Set contextWindow for this model in ~/.garuda/models.json.)"
    : "";
  return `${message.replace(/\s+/g, " ").trim()}${hint}`;
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(resolve, ms);
    signal?.addEventListener(
      "abort",
      () => {
        clearTimeout(timer);
        reject(signal.reason);
      },
      { once: true },
    );
  });
}
