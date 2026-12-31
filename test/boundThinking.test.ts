import { describe, expect, it } from "vitest";
import { compactIfNeeded, compactNow } from "../src/context/compact.js";
import { TokenBudget } from "../src/loop/budget.js";
import { runAgent } from "../src/loop/runAgent.js";
import { FakeModelClient, reply, text, toolUse } from "../src/model/fake.js";
import { hasThinking } from "../src/model/thinking.js";
import type { Message, ModelClient, ModelRequest, ThinkingBlock } from "../src/model/types.js";
import { addUserMessage, createSession, type Session } from "../src/session/session.js";
import { MemoryJournal } from "../src/session/store.js";
import { ToolRegistry } from "../src/tools/registry.js";
import { allowAll, upperTool } from "./helpers.js";

/**
 * Claude 5.6 binds each thinking block to all content before it (0.24): a request that changed
 * something before a block is refused (400).
 */
const signal = new AbortController().signal;

const thinking = (i: number): ThinkingBlock => ({
  type: "thinking",
  text: "",
  wire: { type: "thinking", thinking: "", signature: `s${i}` },
});

/** Finished tool steps, each with a thinking block and an output of `size(i)` characters. */
function session(steps: number, size: (i: number) => number = () => 5_000): Session {
  const s = createSession("/tmp/p", "s", new MemoryJournal());
  addUserMessage(s, "Fix the bug");
  for (let i = 0; i < steps; i++) {
    s.messages.push({
      role: "assistant",
      content: [thinking(i), toolUse("read_file", { path: `f${i}.ts` }, `c${i}`)],
    });
    s.messages.push({
      role: "user",
      content: [
        { type: "tool_result", toolUseId: `c${i}`, content: "x".repeat(size(i)), isError: false },
      ],
    });
  }
  return s;
}

const signatures = (messages: readonly Message[]) =>
  messages.flatMap((m) =>
    m.content.flatMap((b) =>
      b.type === "thinking" ? [(b.wire as { signature: string }).signature] : [],
    ),
  );

const BOUND =
  "400 messages.1.content.0: Invalid `signature` in `thinking` block. The block is bound to a different conversation. Remove the block, or set …";

/** Refuses each request that holds one of the `stale` signatures, as the API does. */
class BindingModel implements ModelClient {
  /** The signatures in each request, read when it came (the session's list grows later). */
  readonly sent: string[][] = [];
  constructor(
    private readonly inner: FakeModelClient,
    private readonly stale: ReadonlySet<string>,
  ) {}
  stream(request: ModelRequest) {
    const found = signatures(request.messages);
    this.sent.push(found);
    if (found.some((s) => this.stale.has(s))) {
      throw Object.assign(new Error(BOUND), { status: 400 });
    }
    return this.inner.stream(request);
  }
}

describe("compaction and bound thinking", () => {
  it("a trim keeps the thinking before the first cut output and leaves out the rest", async () => {
    // The first output is short, so it is not cut; the second one is.
    const s = session(6, (i) => (i === 0 ? 100 : 5_000));
    s.contextTokens = 10_000;
    const options = { contextWindow: 11_000, target: 0.95 };
    const result = await compactIfNeeded(s, new FakeModelClient([]), options, signal);
    expect(result?.stage).toBe("trim");
    expect(signatures(s.messages)).toEqual(["s0", "s1"]);
    // The record holds the same messages, so a resume sends the same.
    const record = (s.journal as MemoryJournal).records.at(-1);
    expect(record?.type === "compaction" && signatures(record.messages)).toEqual(["s0", "s1"]);
  });

  it("a summary changes the first message: no thinking stays, the tool calls do", async () => {
    const s = session(8);
    await compactNow(s, new FakeModelClient([reply([text("summary")])]), {}, signal);
    expect(hasThinking(s.messages)).toBe(false);
    expect(s.messages.flatMap((m) => m.content.filter((b) => b.type === "tool_use"))).toHaveLength(
      4,
    );
  });
});

describe("a refused thinking block", () => {
  const run = (s: Session, model: ModelClient, notices: string[], budget?: TokenBudget) =>
    runAgent(s, {
      model,
      tools: new ToolRegistry([upperTool()]),
      system: "changed since the last session",
      permissions: allowAll(),
      ...(budget === undefined ? {} : { budget }),
      onEvent: (e) => {
        if (e.type === "notice") notices.push(e.text);
      },
    });

  it("goes out once more without the old thinking; the next step keeps the new thinking", async () => {
    const s = session(2);
    const inner = new FakeModelClient([
      reply([thinking(9), toolUse("upper", { text: "a" })]),
      reply([text("done")]),
    ]);
    const model = new BindingModel(inner, new Set(["s0", "s1"]));
    const notices: string[] = [];
    const budget = new TokenBudget(10_000_000);
    const result = await run(s, model, notices, budget);
    // The refused request used no tokens: only the two real answers count.
    expect(budget.spent).toBeLessThan(1_000);
    expect(result.stopReason).toBe("done");
    expect(model.sent).toEqual([["s0", "s1"], [], ["s9"]]);
    expect(notices).toHaveLength(1);
    expect(notices[0]).toContain("cannot use its earlier thinking");
  });

  it("is an error when there is no thinking to leave out, and when it comes twice", async () => {
    const refuse: ModelClient & { calls: number } = {
      calls: 0,
      stream() {
        this.calls++;
        throw Object.assign(new Error(BOUND), { status: 400 });
      },
    };
    await expect(run(session(0), refuse, [])).rejects.toThrow("bound to a different");
    expect(refuse.calls).toBe(1);
    await expect(run(session(2), refuse, [])).rejects.toThrow("bound to a different");
    expect(refuse.calls).toBe(3);
  });
});
