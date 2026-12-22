import type { ApprovalChoice, ApprovalRequest, Approver } from "../permissions/types.js";
import type { Isolation } from "../sandbox/types.js";

/**
 * Offers (goals step 2a, 2026-12): a question that the core asks the user, with the core's own
 * choices. The core builds every offer: what to ask, the choices, the default and what each answer
 * does. A front end (the terminal, ACP, later the desktop app) only shows it and returns the chosen
 * id. Architecture rule 8: `src/cli/` and `src/acp/` build no offer.
 */
export interface OfferChoice<Id extends string = string> {
  id: Id;
  label: string;
}

export interface Offer<Id extends string = string> {
  /** A stable name, for tests and logs, for example "plan.build". */
  id: string;
  title: string;
  question: string;
  /** What the user needs to know to answer. */
  preview: string;
  /**
   * Two or three choices, in the order to show. The LAST choice is the safe one: a front end that
   * cannot ask, a question that is stopped, or an answer that is not a choice gives it.
   */
  choices:
    | readonly [OfferChoice<Id>, OfferChoice<Id>]
    | readonly [OfferChoice<Id>, OfferChoice<Id>, OfferChoice<Id>];
  /** The choice under the cursor when the question opens. Default: the first. */
  defaultChoice?: Id;
}

/** Shows an offer and returns the chosen id. */
export interface Asker {
  choose<Id extends string>(offer: Offer<Id>, signal: AbortSignal): Promise<Id>;
}

/** The approval slots that carry an offer's choices, by the number of choices. */
const SLOTS: Readonly<Record<2 | 3, readonly ApprovalChoice[]>> = {
  2: ["once", "deny"],
  3: ["once", "session", "deny"],
};

/**
 * An Asker on top of an Approver. Each front end already shows approval questions with labels (the
 * terminal's prompt, ACP's `session/request_permission`), so offers work in both with no change
 * there. The last choice sits on "deny", which every approver gives for a stop or no answer.
 */
export function askerFromApprover(approver: Approver, isolation: Isolation): Asker {
  return {
    async choose<Id extends string>(offer: Offer<Id>, signal: AbortSignal): Promise<Id> {
      const slots = SLOTS[offer.choices.length as 2 | 3];
      const labels: Partial<Record<ApprovalChoice, string>> = {};
      offer.choices.forEach((choice, i) => {
        labels[slots[i] as ApprovalChoice] = choice.label;
      });
      const at = offer.choices.findIndex((c) => c.id === offer.defaultChoice);
      const request: ApprovalRequest = {
        tool: "offer",
        target: { kind: "input", json: "{}" },
        preview: offer.preview,
        isolation,
        title: offer.title,
        question: offer.question,
        choices: slots,
        labels,
        ...(at > 0 ? { defaultChoice: slots[at] as ApprovalChoice } : {}),
      };
      const answer = await approver.ask(request, signal);
      const index = slots.indexOf(answer);
      const last = offer.choices[offer.choices.length - 1] as OfferChoice<Id>;
      return (offer.choices[index] ?? last).id;
    },
  };
}
