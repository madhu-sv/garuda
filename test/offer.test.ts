import { describe, expect, it } from "vitest";
import { BUILD_PROMPT, PLAN_BUILD_OFFER, planHandoff } from "../src/app/handoff.js";
import { askerFromApprover, type Offer } from "../src/app/offer.js";
import type { ApprovalChoice, ApprovalRequest, Approver } from "../src/permissions/types.js";

/** Offers (goals step 2a): the core's questions, shown through any front end's approver. */

class Fixed implements Approver {
  readonly requests: ApprovalRequest[] = [];
  constructor(private readonly answer: ApprovalChoice) {}
  async ask(request: ApprovalRequest): Promise<ApprovalChoice> {
    this.requests.push(request);
    return this.answer;
  }
}

const two: Offer<"yes" | "no"> = {
  id: "test.two",
  title: "A title",
  question: "Go on?",
  preview: "What it does.",
  choices: [
    { id: "yes", label: "Yes, go on" },
    { id: "no", label: "No" },
  ],
  defaultChoice: "no",
};

describe("offers", () => {
  it("two choices sit on once and deny, with their labels, title, question and default", async () => {
    const approver = new Fixed("once");
    const signal = new AbortController().signal;
    expect(await askerFromApprover(approver, "os").choose(two, signal)).toBe("yes");
    expect(approver.requests[0]).toMatchObject({
      tool: "offer",
      title: "A title",
      question: "Go on?",
      preview: "What it does.",
      isolation: "os",
      choices: ["once", "deny"],
      labels: { once: "Yes, go on", deny: "No" },
      defaultChoice: "deny",
    });
  });

  it("a deny (a stop, no answer) or an answer that is not a slot gives the last, safe choice", async () => {
    const signal = new AbortController().signal;
    expect(await askerFromApprover(new Fixed("deny"), "none").choose(two, signal)).toBe("no");
    expect(await askerFromApprover(new Fixed("session"), "none").choose(two, signal)).toBe("no");
  });

  it("the plan handoff is a core offer: three choices, 'stay' last; now and later switch to build", async () => {
    expect(PLAN_BUILD_OFFER.choices.map((c) => c.id)).toEqual(["now", "later", "stay"]);
    expect(BUILD_PROMPT).toBe("Carry out the plan above.");
    let mode = "plan";
    const runtime = { setMode: (m: string) => (mode = m) };
    expect(await planHandoff(runtime, askerFromApprover(new Fixed("deny"), "none"))).toBe("stay");
    expect(mode).toBe("plan");
    expect(await planHandoff(runtime, askerFromApprover(new Fixed("session"), "none"))).toBe(
      "later",
    );
    expect(mode).toBe("build");
  });
});
