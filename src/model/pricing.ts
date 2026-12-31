import { EFFORTS, type Effort, type ModelResponse, type Usage } from "./types.js";

/** USD per million tokens. `cacheWrite` is the 5-minute cache write price. */
export interface Price {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
  /**
   * A higher price for a long prompt (Claude Haiku 5.5): a request whose prompt (input, cache reads
   * and cache writes) has more than `tokens` tokens pays `price` for all of its tokens.
   */
  over?: { tokens: number; price: Omit<Price, "over"> };
}

export interface ModelInfo {
  /** Undefined when Garuda does not know the model: cost then shows as unknown. */
  price?: Price;
  contextWindow: number;
  /**
   * Claude's thinking (0.9): "always" (the API refuses to turn it off) or "optional" (adaptive
   * thinking on request), and the effort levels. Undefined: /thinking does not apply.
   */
  thinking?: {
    mode: "always" | "optional";
    efforts: readonly Effort[];
    /** False: the thinking's text does not come (Gemini, 0.25), so /thinking show does not apply. */
    summaries?: false;
  };
}

export const DEFAULT_CONTEXT_WINDOW = 200_000;

const M = 1_000_000;

/**
 * Thinking by model (0.9). Source: platform.claude.com/docs/en/build-with-claude/thinking and
 * /effort (September 2026). The 5-series always thinks; Opus 4.6 to 4.8 and Sonnet 4.6 think on
 * request (4.6 has no "xhigh"). Older models use a token budget, which /thinking does not offer.
 */
const ALWAYS = { mode: "always", efforts: EFFORTS } as const;
const OPTIONAL = { mode: "optional", efforts: EFFORTS } as const;
const OPTIONAL_46 = {
  mode: "optional",
  efforts: EFFORTS.filter((e) => e !== "xhigh"),
} as const;

/**
 * Known Claude models, by model-id prefix. The longest matching prefix wins,
 * so "claude-opus-5-5" does not fall back to "claude-opus-5".
 * Source: platform.claude.com/docs/en/about-claude/pricing (September 2026; Sonnet 5.5 and
 * Haiku 5.5: October 2026). `scripts/check-models.mjs` compares this table with the Models API.
 * Settings can override both values (`model.price`, `model.contextWindow`).
 */
const KNOWN: ReadonlyArray<readonly [prefix: string, info: ModelInfo]> = [
  // December 2026. These models always think; their default effort is medium.
  ["claude-sonnet-5-6", { price: p(2, 10, 0.1, 2.5), contextWindow: M, thinking: ALWAYS }],
  ["claude-opus-5-6", { price: p(4, 20, 0.2, 5), contextWindow: M, thinking: ALWAYS }],
  ["claude-fable-5-2", { price: p(8, 40, 0.2, 10), contextWindow: M, thinking: ALWAYS }],
  // October 2026. Sonnet 5.5 turns thinking "off" with `between_tools`, Haiku 5.5 only at high
  // effort or below: Garuda does not offer off for them yet, so they are "always" here.
  ["claude-sonnet-5-5", { price: p(2, 10, 0.1, 2.5), contextWindow: M, thinking: ALWAYS }],
  [
    "claude-haiku-5-5",
    {
      price: {
        ...p(0.1, 0.5, 0.01, 0.125),
        over: { tokens: 100_000, price: p(0.5, 2.5, 0.05, 0.625) },
      },
      contextWindow: M,
      thinking: ALWAYS,
    },
  ],
  ["claude-fable-5-1", { price: p(10, 50, 0.25, 12.5), contextWindow: M, thinking: ALWAYS }],
  ["claude-fable-5", { price: p(10, 50, 1, 12.5), contextWindow: M, thinking: ALWAYS }],
  ["claude-opus-5-5", { price: p(4, 20, 0.2, 5), contextWindow: M, thinking: ALWAYS }],
  ["claude-opus-5", { price: p(5, 25, 0.5, 6.25), contextWindow: M, thinking: ALWAYS }],
  ["claude-opus-4-8", { price: p(5, 25, 0.5, 6.25), contextWindow: M, thinking: OPTIONAL }],
  ["claude-opus-4-7", { price: p(5, 25, 0.5, 6.25), contextWindow: M, thinking: OPTIONAL }],
  ["claude-opus-4-6", { price: p(5, 25, 0.5, 6.25), contextWindow: M, thinking: OPTIONAL_46 }],
  ["claude-opus-4-5", { price: p(5, 25, 0.5, 6.25), contextWindow: 200_000 }],
  ["claude-sonnet-5", { price: p(2, 10, 0.2, 2.5), contextWindow: M, thinking: ALWAYS }],
  ["claude-sonnet-4-6", { price: p(3, 15, 0.3, 3.75), contextWindow: M, thinking: OPTIONAL_46 }],
  ["claude-sonnet-4-5", { price: p(3, 15, 0.3, 3.75), contextWindow: 200_000 }],
  ["claude-haiku-4-5", { price: p(1, 5, 0.1, 1.25), contextWindow: 200_000 }],
];

/** Gemini always thinks here; its lowest level ("minimal") is not one of Garuda's efforts. */
const gemini = (efforts: readonly Effort[]) =>
  ({ mode: "always", efforts, summaries: false }) as const;
const TO_HIGH = gemini(["low", "medium", "high"]);
const TO_XHIGH = gemini(["low", "medium", "high", "xhigh"]);
/** Input and output share this window. */
export const GEMINI_WINDOW = 1_048_576;

/**
 * Google's Gemini models (0.25), by exact id. Source: aistudio.google.com/docs/pricing, /openai and the
 * model pages (December 2026). The Flash prices are those from January 1, 2027. From January 12 a cache
 * write on Gemini 4 costs 1.25 times the input price, but the API does not report writes on this
 * endpoint, so Garuda's cost can then be a little low. The models with free use come first: a free key
 * gets "limit: 0" for the others.
 */
const GEMINI: ReadonlyArray<readonly [id: string, info: ModelInfo]> = [
  ["gemini-4-hydrogen", g(p(1.5, 7.5, 0.075, 1.875), TO_XHIGH)],
  ["gemini-helium", g(p(1.5, 7.5, 0.075, 1.5), TO_XHIGH)],
  ["gemini-4-neon", g(p(3, 15, 0.15, 3.75), TO_XHIGH)],
  ["gemini-4-carbon", g(p(4, 20, 0.2, 5), TO_HIGH)],
  // No official price found.
  ["gemini-4-argon", g(undefined, TO_HIGH)],
  ["gemini-3.8-flash", g(p(1.5, 7.5, 0.15, 1.5), TO_HIGH)],
  ["gemini-3.6-flash", g(p(1.5, 7.5, 0.15, 1.5), TO_HIGH)],
  ["gemini-3.5-flash-lite", g(p(0.3, 2.5, 0.03, 0.3), TO_HIGH)],
  [
    "gemini-3.1-pro-preview",
    g({ ...p(2, 12, 0.2, 2), over: { tokens: 200_000, price: p(4, 18, 0.4, 4) } }, TO_HIGH),
  ],
];

function g(price: Price | undefined, thinking: NonNullable<ModelInfo["thinking"]>): ModelInfo {
  return { contextWindow: GEMINI_WINDOW, thinking, ...(price === undefined ? {} : { price }) };
}

/** No free use, by Google's pricing page: these need a project with billing. */
export const GEMINI_PAID: ReadonlySet<string> = new Set([
  "gemini-4-neon",
  "gemini-4-carbon",
  "gemini-3.1-pro-preview",
]);

export function geminiModels(): { id: string; info: ModelInfo }[] {
  return GEMINI.map(([id, info]) => ({ id, info }));
}

/** A Gemini model that the table does not have: the window that they share, and no price. */
export function lookupGemini(id: string): ModelInfo {
  return GEMINI.find(([known]) => known === id)?.[1] ?? { contextWindow: GEMINI_WINDOW };
}

function p(input: number, output: number, cacheRead: number, cacheWrite: number): Price {
  return { input, output, cacheRead, cacheWrite };
}

/** The model that `garuda setup` offers first (0.24). Setup writes the user's choice as the default. */
export const RECOMMENDED_MODEL = "claude-sonnet-5-6";

/**
 * The newest known model id of a family: haiku, sonnet, opus or fable (0.5, for `model: sonnet` in
 * an agent file, as in Claude Code). Undefined for other names.
 */
export function aliasModel(alias: string): string | undefined {
  if (!/^(haiku|sonnet|opus|fable)$/.test(alias)) return undefined;
  return KNOWN.find(([prefix]) => prefix.startsWith(`claude-${alias}-`))?.[0];
}

/** The Claude models that Garuda knows, newest first (for /models, 0.6). */
export function knownModels(): { id: string; info: ModelInfo }[] {
  return KNOWN.map(([id, info]) => ({ id, info }));
}

export function lookupModel(modelId: string): ModelInfo {
  let best: { prefix: string; info: ModelInfo } | undefined;
  for (const [prefix, info] of KNOWN) {
    if (modelId.startsWith(prefix) && prefix.length > (best?.prefix.length ?? 0)) {
      best = { prefix, info };
    }
  }
  return best?.info ?? { contextWindow: DEFAULT_CONTEXT_WINDOW };
}

/** Claude's web search (0.6): USD per search ($10 per 1,000), on top of the tokens. */
export const WEB_SEARCH_USD = 0.01;

/**
 * Cost in USD, server web searches included. `factor` scales the token price (0.5 for the Batch
 * API); searches cost the same either way.
 */
export function costOf(usage: Usage, price: Price, factor = 1): number {
  // A price with a long-prompt level applies per request: call it with one response's usage.
  const prompt = usage.inputTokens + usage.cacheReadTokens + usage.cacheWriteTokens;
  const at = price.over !== undefined && prompt > price.over.tokens ? price.over.price : price;
  return (
    ((usage.inputTokens * at.input +
      usage.outputTokens * at.output +
      usage.cacheReadTokens * at.cacheRead +
      usage.cacheWriteTokens * at.cacheWrite) /
      M) *
      factor +
    (usage.webSearches ?? 0) * WEB_SEARCH_USD
  );
}

/** The cost of one model response: its tokens at its own price factor (0.7). */
export function responseCost(response: ModelResponse, price: Price): number | undefined {
  if (response.usageReported === false) return undefined;
  return costOf(response.usage, price, response.priceFactor ?? 1);
}

/** All tokens that one response processed. The token budget (F6) counts these. */
export function totalTokens(usage: Usage): number {
  return usage.inputTokens + usage.outputTokens + usage.cacheReadTokens + usage.cacheWriteTokens;
}

/** The size of the context after a response: the next request is at least this large. */
export function contextSize(usage: Usage): number {
  return totalTokens(usage);
}
