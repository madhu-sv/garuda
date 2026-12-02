import { BudgetExhausted, fullRequestTokens } from "../loop/budget.js";
import { costOf, type Price } from "../model/pricing.js";
import type { ModelClient, ModelEvent, ModelRequest, StreamOptions } from "../model/types.js";

/**
 * A budget for the whole job (wishlist P0 4, docs/lld/jobs-p0.md): tokens, minutes and cost, approved
 * with the job. Tokens become the session's token budget (the turn, its subagents and the review).
 * Minutes stop the turn as Ctrl-C does. Cost refuses a model call that could pass the limit. At a
 * limit, the work so far is committed and checked, and the verdict is "saved on a branch".
 */

export type BudgetLimit = "tokens" | "minutes" | "cost";

/**
 * The most a request can cost: its whole input at the input price, the largest answer at the
 * output price. Cache reads are cheaper, so this is an upper bound.
 */
export function maxRequestCost(request: ModelRequest, price: Price): number {
  return costOf(
    {
      inputTokens: fullRequestTokens(request),
      outputTokens: request.maxTokens,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
    },
    price,
  );
}

/**
 * A model client that refuses a call that could take the job past its cost limit. The refusal is a
 * `BudgetExhausted`, so the agent loop ends with its usual budget stop, and `stopped` says why.
 * `spent` is the session's cost so far; with no price, the limit cannot be kept, and `unpriced` says
 * so for the report (it never counts as $0 spent).
 */
export class CostGuard implements ModelClient {
  readonly serverTools?: NonNullable<ModelClient["serverTools"]>;
  stopped = false;
  readonly unpriced: boolean;

  constructor(
    private readonly inner: ModelClient,
    private readonly limitUsd: number,
    private readonly spent: () => number,
    private readonly price: Price | undefined,
  ) {
    if (inner.serverTools !== undefined) this.serverTools = inner.serverTools;
    this.unpriced = price === undefined;
  }

  async *stream(request: ModelRequest, options?: StreamOptions): AsyncIterable<ModelEvent> {
    if (this.price !== undefined) {
      const next = maxRequestCost(request, this.price);
      if (this.spent() + next > this.limitUsd) {
        this.stopped = true;
        throw new BudgetExhausted(
          `The job's cost limit ($${this.limitUsd.toFixed(2)}) has no room for the next model call (up to $${next.toFixed(4)}).`,
        );
      }
    }
    yield* this.inner.stream(request, options);
  }
}

/** The stop reason a job records at a limit. */
export function budgetStopReason(limit: BudgetLimit): string {
  return `budget: ${limit}`;
}
