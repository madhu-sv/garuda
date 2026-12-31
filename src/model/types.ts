/**
 * Provider-neutral model types (N1).
 * The loop, the session and the tools use only these types.
 * An adapter maps them to and from one provider's wire format.
 */

export interface TextBlock {
  type: "text";
  text: string;
  /**
   * The provider's citations of server tool results (0.6: Claude's web search), sent back
   * unchanged. Garuda reads only `url` and `title` from them.
   */
  citations?: unknown[];
}

export interface ToolUseBlock {
  type: "tool_use";
  id: string;
  name: string;
  input: unknown;
  /** Gemini's thought signature (0.25): it goes back unchanged, or the API refuses the request. */
  signature?: string;
}

export interface ToolResultBlock {
  type: "tool_result";
  toolUseId: string;
  content: string;
  isError: boolean;
}

/**
 * A tool call that the provider runs on its own servers (0.6: Claude's web search). Garuda does
 * not run it; it shows it and sends `wire` (the provider's block) back unchanged.
 */
export interface ServerToolUseBlock {
  type: "server_tool_use";
  id: string;
  name: string;
  input: unknown;
  wire: unknown;
}

/** The result of a server tool call. `wire` holds encrypted content that must go back unchanged. */
export interface ServerToolResultBlock {
  type: "server_tool_result";
  toolUseId: string;
  name: string;
  /** For the user and for other providers: the pages found. */
  results: { title: string; url: string; age?: string }[];
  /** An error code from the provider, for example "max_uses_exceeded". */
  error?: string;
  wire: unknown;
}

/**
 * The model's thinking (0.9), from Claude models that think. `wire` is the provider's block (a
 * `thinking` block with its signature, or a `redacted_thinking` block): it goes back unchanged, as
 * the API requires within a tool-use turn. `text` is the readable thinking; empty when the model
 * omits it (the default for Claude 4.7 and later) or the block is redacted.
 */
export interface ThinkingBlock {
  type: "thinking";
  text: string;
  wire: unknown;
}

export type AssistantBlock =
  | TextBlock
  | ToolUseBlock
  | ServerToolUseBlock
  | ServerToolResultBlock
  | ThinkingBlock;

export type ContentBlock = AssistantBlock | ToolResultBlock;

export interface Message {
  role: "user" | "assistant";
  content: ContentBlock[];
}

/** A tool definition as the model sees it. */
export interface ToolSpec {
  name: string;
  description: string;
  /** JSON Schema for the tool input. */
  inputSchema: Record<string, unknown>;
}

/** A tool that the provider runs itself (0.6). Clients that cannot run it ignore it. */
export interface ServerToolSpec {
  type: "web_search";
  /** At most this many searches per request. */
  maxUses: number;
  /** Only these domains, or never these domains (not both). */
  allowedDomains?: readonly string[];
  blockedDomains?: readonly string[];
}

/** Claude's effort levels (0.9): how readily and how deeply the model thinks. */
export type Effort = "low" | "medium" | "high" | "xhigh" | "max";
export const EFFORTS: readonly Effort[] = ["low", "medium", "high", "xhigh", "max"];

/**
 * What the request asks of Claude's thinking (0.9, /thinking). Absent fields: the model's default.
 * `adaptive` turns on adaptive thinking (models where it is optional); `display` asks for readable
 * ("summarized") or empty ("omitted") thinking; `effort` goes to `output_config.effort`.
 */
export interface ThinkingRequest {
  adaptive?: boolean;
  display?: "summarized" | "omitted";
  effort?: Effort;
  /**
   * The summaries stream but Garuda does not show or keep their text (0.14). With "omitted" no data
   * came while the model thought, and Node closed the stream after 5 minutes of silence
   * (UND_ERR_BODY_TIMEOUT): a long Fable review lost its answer three times.
   */
  hide?: boolean;
}

export interface ModelRequest {
  system: string;
  messages: readonly Message[];
  tools: readonly ToolSpec[];
  /** Tools that the provider runs (0.6). Only for clients that list them in `serverTools`. */
  serverTools?: readonly ServerToolSpec[];
  maxTokens: number;
  /** Claude's thinking (0.9). Only clients that know thinking use it. */
  thinking?: ThinkingRequest;
}

/** "pause_turn" (0.6): a long server tool call paused; send the conversation again to go on. */
export type StopReason =
  | "end_turn"
  | "tool_use"
  | "max_tokens"
  | "refusal"
  | "pause_turn"
  | "other";

export interface Usage {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  /** Server web searches (0.6), billed per search. */
  webSearches?: number;
}

export interface ModelResponse {
  content: AssistantBlock[];
  stopReason: StopReason;
  usage: Usage;
  /** False when `usage` is an estimate, not a complete provider report. Absent: reported (legacy). */
  usageReported?: boolean;
  /** The share of the token price that this response costs (0.7: 0.5 through the Batch API). */
  priceFactor?: number;
}

/** Events that a model client streams while it generates one response. */
export type ModelEvent =
  | { type: "text_delta"; text: string }
  /** Readable thinking as it streams (0.9, only when the request asks for it). */
  | { type: "thinking_delta"; text: string }
  | { type: "response"; response: ModelResponse };

export interface StreamOptions {
  signal?: AbortSignal;
  /**
   * The token budget's meter for this call (0.17, T9). A client that sends the request again on its
   * own (an HTTP retry, a batch job's switch to the normal API) calls `retry()` first: it reserves
   * for the new request, or throws when the budget has no room.
   */
  meter?: AttemptMeter;
}

export interface AttemptMeter {
  retry(): void;
}

/**
 * The one interface to a model provider (N1).
 * `stream` yields zero or more `text_delta` events and then exactly one `response` event.
 */
export interface ModelClient {
  /** The server tools this client can send (0.6). Absent: none. */
  readonly serverTools?: readonly ServerToolSpec["type"][];
  stream(request: ModelRequest, options?: StreamOptions): AsyncIterable<ModelEvent>;
}

export const ZERO_USAGE: Usage = {
  inputTokens: 0,
  outputTokens: 0,
  cacheReadTokens: 0,
  cacheWriteTokens: 0,
};

/** Only provider-reported usage belongs in session totals; estimates still size the context. */
export function reportedUsage(response: ModelResponse): Usage {
  return response.usageReported === false ? ZERO_USAGE : response.usage;
}

export function addUsage(a: Usage, b: Usage): Usage {
  const searches = (a.webSearches ?? 0) + (b.webSearches ?? 0);
  return {
    inputTokens: a.inputTokens + b.inputTokens,
    outputTokens: a.outputTokens + b.outputTokens,
    cacheReadTokens: a.cacheReadTokens + b.cacheReadTokens,
    cacheWriteTokens: a.cacheWriteTokens + b.cacheWriteTokens,
    ...(searches === 0 ? {} : { webSearches: searches }),
  };
}
