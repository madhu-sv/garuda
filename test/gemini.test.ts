import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { type Choice, type SetupIO, setupCommand } from "../src/cli/setupCommand.js";
import { runAgent } from "../src/loop/runAgent.js";
import { geminiSchema, isGemini, NO_SIGNATURE } from "../src/model/gemini.js";
import { OpenAICompatibleClient } from "../src/model/openaiCompatible.js";
import { lookupGemini, responseCost } from "../src/model/pricing.js";
import { loadModelsConfig, resolveModel } from "../src/model/providers.js";
import { changeThinking, forAnotherModel, thinkingRequest } from "../src/model/thinking.js";
import type { ModelRequest, ModelResponse, ToolUseBlock } from "../src/model/types.js";
import { Redactor } from "../src/session/redact.js";
import { addUserMessage, createSession } from "../src/session/session.js";
import { MemoryJournal } from "../src/session/store.js";
import { defaultTools } from "../src/tools/index.js";
import { onDemandTools } from "../src/tools/mcpOnDemand.js";
import { ToolRegistry } from "../src/tools/registry.js";
import { allowAll, upperTool } from "./helpers.js";

const BASE = "https://generativelanguage.googleapis.com/v1beta/openai";
type Json = Record<string, unknown>;

/** The Schema fields in Google's API reference that Garuda may send. */
const KNOWN = new Set(
  "type title description nullable enum items minItems maxItems properties required minLength maxLength pattern minimum maximum anyOf".split(
    " ",
  ),
);

/** What Google's API refuses in a tool schema. */
function schemaProblem(schema: Json, path = "parameters"): string | undefined {
  for (const key of Object.keys(schema)) {
    if (!KNOWN.has(key)) return `Unknown name "${key}" at '${path}': Cannot find field.`;
  }
  if (typeof schema.type !== "string" && schema.anyOf === undefined) return `${path}: no type`;
  if (schema.enum !== undefined && schema.type !== "string") return `${path}.enum: only for STRING`;
  if (schema.type === "array" && schema.items === undefined) return `${path}.items: missing field`;
  const properties = (schema.properties ?? {}) as Record<string, Json>;
  for (const name of (schema.required ?? []) as string[]) {
    if (!(name in properties)) return `${path}.required: property ${name} is not defined`;
  }
  const inner: [string, Json][] = [
    ...Object.entries(properties),
    ...((schema.anyOf ?? []) as Json[]).map((s, i): [string, Json] => [`anyOf[${i}]`, s]),
    ...(schema.items === undefined ? [] : [["items", schema.items as Json] as [string, Json]]),
  ];
  for (const [name, child] of inner) {
    const problem = schemaProblem(child, `${path}.${name}`);
    if (problem !== undefined) return problem;
  }
  return undefined;
}

/** Google's endpoint by its documented rules: signatures, schemas, no Claude fields. */
class FakeGemini {
  readonly bodies: Json[] = [];
  constructor(private readonly replies: Json[][]) {}

  readonly fetch = (async (_url: string, init: { body: string }) => {
    const body = JSON.parse(init.body) as Json;
    this.bodies.push(body);
    const problem = this.problem(body);
    if (problem !== undefined) {
      return new Response(JSON.stringify([{ error: { code: 400, message: problem } }]), {
        status: 400,
      });
    }
    const chunks = this.replies.shift() ?? [];
    return new Response(
      [...chunks.map((c) => `data: ${JSON.stringify(c)}\n\n`), "data: [DONE]\n\n"].join(""),
    );
  }) as unknown as typeof fetch;

  private problem(body: Json): string | undefined {
    for (const tool of (body.tools ?? []) as { function: { parameters: Json } }[]) {
      const problem = schemaProblem(tool.function.parameters);
      if (problem !== undefined) return problem;
    }
    for (const m of body.messages as { tool_calls?: { extra_content?: unknown }[] }[]) {
      const first = m.tool_calls?.[0];
      if (first !== undefined && signatureOf(first) === undefined)
        return "Function call is missing a thought_signature in functionCall parts.";
    }
    return undefined;
  }
}

const signatureOf = (call: { extra_content?: unknown }) =>
  (call.extra_content as { google?: { thought_signature?: string } } | undefined)?.google
    ?.thought_signature;

const call = (id: string, name: string, args: unknown, signature?: string) => ({
  id,
  type: "function",
  function: { name, arguments: JSON.stringify(args) },
  ...(signature === undefined
    ? {}
    : { extra_content: { google: { thought_signature: signature } } }),
});
const chunk = (delta: Json, finish?: string) => ({
  choices: [{ index: 0, delta, ...(finish === undefined ? {} : { finish_reason: finish }) }],
});
const usage = (prompt: number, completion: number, total: number, cached = 0) => ({
  choices: [],
  usage: {
    prompt_tokens: prompt,
    completion_tokens: completion,
    total_tokens: total,
    prompt_tokens_details: { cached_tokens: cached },
  },
});

const client = (server: FakeGemini) =>
  new OpenAICompatibleClient({
    provider: "google",
    baseUrl: BASE,
    model: "gemini-4-hydrogen",
    apiKey: "k",
    fetch: server.fetch,
    retryDelaysMs: [],
  });

async function ask(server: FakeGemini, request: Partial<ModelRequest>): Promise<ModelResponse> {
  const full = { system: "s", messages: [], tools: [], maxTokens: 100, ...request };
  for await (const event of client(server).stream(full)) {
    if (event.type === "response") return event.response;
  }
  throw new Error("no response");
}

describe("Gemini (0.25)", () => {
  it("a run with tools: signatures go back as they came, two parallel calls stay two", async () => {
    const server = new FakeGemini([
      // Parallel calls: a chunk each, no index, the signature only on the first.
      [
        chunk({ role: "assistant", content: "Two at once." }),
        chunk({ tool_calls: [call("a1", "upper", { text: "x" }, "SIG+a/1==")] }),
        chunk({ tool_calls: [call("a2", "upper", { text: "y" })] }, "stop"),
        usage(100, 10, 150),
      ],
      // The same, but every call says index 0.
      [
        chunk({ tool_calls: [{ index: 0, ...call("b1", "upper", { text: "p" }, "SIG-b") }] }),
        chunk({ tool_calls: [{ index: 0, ...call("b2", "upper", { text: "q" }) }] }, "tool_calls"),
        usage(200, 10, 210),
      ],
      [chunk({ content: "Done." }, "stop"), usage(300, 5, 305)],
    ]);
    const session = createSession("/tmp/p", "s", new MemoryJournal());
    addUserMessage(session, "go");
    const result = await runAgent(session, {
      model: client(server),
      tools: new ToolRegistry([upperTool()]),
      system: "s",
      permissions: allowAll(),
    });
    expect(result.stopReason).toBe("done");
    const last = server.bodies[2]?.messages as {
      role: string;
      content?: string;
      tool_calls?: Json[];
    }[];
    const steps = last.filter((m) => m.tool_calls !== undefined).map((m) => m.tool_calls);
    expect(steps.map((calls) => calls?.map((c) => signatureOf(c)))).toEqual([
      ["SIG+a/1==", undefined],
      ["SIG-b", undefined],
    ]);
    expect(last.filter((m) => m.role === "tool").map((m) => m.content)).toEqual([
      "X",
      "Y",
      "P",
      "Q",
    ]);
  });

  it("history from another model: its calls get Google's skip value, not a foreign signature", async () => {
    const written: ToolUseBlock = {
      type: "tool_use",
      id: "t1",
      name: "upper",
      input: {},
      signature: "OTHER",
    };
    const messages = forAnotherModel([
      { role: "user", content: [{ type: "text", text: "hi" }] },
      { role: "assistant", content: [written] },
      {
        role: "user",
        content: [{ type: "tool_result", toolUseId: "t1", content: "r", isError: false }],
      },
    ]);
    const server = new FakeGemini([[chunk({ content: "ok" }, "stop"), usage(1, 1, 2)]]);
    await ask(server, { messages });
    const sent = server.bodies[0]?.messages as { tool_calls?: Json[] }[];
    expect(signatureOf(sent[2]?.tool_calls?.[0] ?? {})).toBe(NO_SIGNATURE);
  });

  it("a session file keeps the signature byte for byte, also when it looks like a secret", () => {
    const signature = `sk-${"A1b2C3d4".repeat(6)}`;
    const text = new Redactor({}).value({ signature, note: signature });
    expect(text).toMatchObject({ signature });
    expect(JSON.stringify(text)).toContain("[REDACTED]");
  });

  it("takes every tool of Garuda", async () => {
    const tools = new ToolRegistry([
      ...defaultTools({ codeIndex: "all", todo: true, daemons: true, web: {} as never }),
      ...onDemandTools([]),
    ]).specs();
    expect(tools.length).toBeGreaterThan(12);
    const server = new FakeGemini([[chunk({ content: "ok" }, "stop"), usage(1, 1, 2)]]);
    await ask(server, { tools });
    expect(JSON.stringify(server.bodies[0])).not.toContain("$schema");
  });

  it("puts any MCP schema in Gemini's part of JSON Schema", () => {
    const out = geminiSchema({
      $schema: "https://json-schema.org/draft/2020-12/schema",
      type: "object",
      additionalProperties: false,
      required: ["filter", "gone"],
      properties: {
        filter: { $ref: "#/$defs/Filter", description: "What to list" },
        state: { anyOf: [{ type: "string", format: "uuid" }, { type: "null" }] },
        limit: { type: ["integer", "null"], exclusiveMinimum: 0, default: 50 },
        order: { oneOf: [{ const: "asc" }, { const: "desc" }] },
        level: { enum: [1, 2, 3] },
        tags: { type: "array" },
        both: {
          allOf: [
            { type: "object", properties: { a: { type: "string" } }, required: ["a"] },
            { properties: { b: { type: "number" } } },
          ],
        },
        any: {},
      },
      $defs: {
        Filter: {
          type: "object",
          properties: { and: { type: "array", items: { $ref: "#/$defs/Filter" } } },
        },
      },
    });
    expect(schemaProblem(out)).toBeUndefined();
    expect(out).toMatchObject({
      type: "object",
      required: ["filter"],
      properties: {
        filter: {
          type: "object",
          description: "What to list",
          properties: { and: { type: "array", items: { type: "object" } } },
        },
        state: { type: "string", nullable: true },
        limit: { type: "integer", nullable: true },
        order: { anyOf: [{ enum: ["asc"] }, { enum: ["desc"] }] },
        level: { type: "number" },
        both: { type: "object", required: ["a"], properties: { a: {}, b: { type: "number" } } },
      },
    });
    expect(geminiSchema({})).toEqual({ type: "object" });
  });

  it("schemas that refer to each other stay small", () => {
    const names = Array.from({ length: 12 }, (_, i) => `F${i}`);
    const $defs = Object.fromEntries(
      names.map((name) => [
        name,
        {
          type: "object",
          properties: Object.fromEntries(names.map((n) => [n, { $ref: `#/$defs/${n}` }])),
        },
      ]),
    );
    const out = geminiSchema({ type: "object", properties: { f: { $ref: "#/$defs/F0" } }, $defs });
    expect(schemaProblem(out)).toBeUndefined();
    expect(JSON.stringify(out).length).toBeLessThan(100_000);
  });

  it("counts the thinking, which Google leaves out of completion_tokens", async () => {
    const server = new FakeGemini([
      [chunk({ content: "ok" }, "stop"), usage(1_000, 100, 3_100, 400)],
    ]);
    const response = await ask(server, {});
    expect(response.usage).toMatchObject({
      inputTokens: 600,
      cacheReadTokens: 400,
      outputTokens: 2_100,
    });
    const price = lookupGemini("gemini-4-hydrogen").price;
    expect(price && responseCost(response, price)).toBeCloseTo(
      (600 * 1.5 + 400 * 0.075 + 2_100 * 7.5) / 1e6,
    );
  });

  it("sends the effort that the model has, and no thinking text option", async () => {
    const caps = lookupGemini("gemini-4-neon").thinking;
    expect(changeThinking({}, "xhigh", caps, "google/gemini-4-neon")).toMatchObject({ ok: true });
    expect(changeThinking({}, "max", caps, "google/gemini-4-neon").ok).toBe(false);
    expect(changeThinking({}, "show", caps, "google/gemini-4-neon").ok).toBe(false);
    expect(
      changeThinking({}, "xhigh", lookupGemini("gemini-3.8-flash").thinking, "google/x").ok,
    ).toBe(false);
    const thinking = thinkingRequest({ effort: "high" }, caps);
    expect(thinking).toEqual({ effort: "high" });
    const server = new FakeGemini([
      [chunk({ content: "ok" }, "stop"), usage(1, 1, 2)],
      [chunk({ content: "ok" }, "stop"), usage(1, 1, 2)],
    ]);
    await ask(server, thinking === undefined ? {} : { thinking });
    await ask(server, {});
    expect(server.bodies.map((b) => b.reasoning_effort)).toEqual(["high", undefined]);
  });

  it("shows Google's error text, which comes in a list", async () => {
    const messages = [{ role: "assistant" as const, content: [] }];
    const bad = new OpenAICompatibleClient({
      provider: "google",
      baseUrl: BASE,
      model: "m",
      retryDelaysMs: [],
      fetch: (async () =>
        new Response('[{"error":{"code":400,"message":"API key not valid."}}]', {
          status: 400,
        })) as unknown as typeof fetch,
    });
    await expect(async () => {
      for await (const _ of bad.stream({ system: "", messages, tools: [], maxTokens: 1 }));
    }).rejects.toThrow("google answered 400: API key not valid.");
  });

  it.each([
    [
      { code: "ENOTFOUND" },
      "Cannot reach google at generativelanguage.googleapis.com: the name does not resolve (ENOTFOUND). Check your network, VPN, proxy or firewall.",
    ],
    // IPv4 and IPv6 both tried.
    [{ errors: [{ code: "ETIMEDOUT" }, { code: "ENETUNREACH" }] }, "no answer in time (ETIMEDOUT)"],
    [
      {
        code: "SELF_SIGNED_CERT_IN_CHAIN",
        message: "self-signed certificate in certificate chain",
      },
      "self-signed certificate in certificate chain (SELF_SIGNED_CERT_IN_CHAIN)",
    ],
  ])('says why it cannot reach the server, not only "fetch failed": %j', async (cause, text) => {
    const offline = new OpenAICompatibleClient({
      provider: "google",
      baseUrl: BASE,
      model: "m",
      retryDelaysMs: [],
      fetch: (async () => {
        throw new TypeError("fetch failed", { cause });
      }) as unknown as typeof fetch,
    });
    await expect(async () => {
      for await (const _ of offline.stream({ system: "", messages: [], tools: [], maxTokens: 1 }));
    }).rejects.toThrow(text);
  });

  it("a free key and a paid model: says so at once, with no retry", async () => {
    const quota = (limit: number, per: string) =>
      JSON.stringify([
        {
          error: {
            code: 429,
            message: `You exceeded your current quota, please check your plan and billing details. ${"For more information, read the docs. ".repeat(12)}\n* Quota exceeded for metric: generativelanguage.googleapis.com/generate_content_free_tier_input_token_count, limit: ${limit}, model: gemini-4-neon, description: Generate content input tokens per ${per} limit exceeded`,
          },
        },
      ]);
    const run = async (body: string) => {
      let calls = 0;
      const limited = new OpenAICompatibleClient({
        provider: "google",
        baseUrl: BASE,
        model: "gemini-4-neon",
        retryDelaysMs: [0, 0],
        fetch: (async () => {
          calls++;
          return new Response(body, { status: 429 });
        }) as unknown as typeof fetch,
      });
      try {
        for await (const _ of limited.stream({
          system: "",
          messages: [],
          tools: [],
          maxTokens: 1,
        }));
      } catch (error) {
        return { calls, text: (error as Error).message };
      }
      throw new Error("no error");
    };
    const none = await run(quota(0, "day"));
    expect(none.calls).toBe(1);
    expect(none.text).toMatch(/^google: Your key is on Google's free tier, .* gemini-4-neon\./);
    expect(none.text).toContain("google/gemini-4-hydrogen");
    expect(none.text).not.toContain("google/gemini-4-carbon");
    // A limit per minute passes: it is tried again.
    const minute = await run(quota(250_000, "minute"));
    expect(minute.calls).toBe(3);
    expect(minute.text).toMatch(/^google answered 429: You exceeded your current quota/);
  });

  it("setup lists the models with prices and warns about free keys", async () => {
    const home = mkdtempSync(join(tmpdir(), "garuda-gemini-"));
    const printed: string[] = [];
    const asked: string[] = [];
    const answers: unknown[] = ["google", "gemini-4-hydrogen", false];
    let models: { value: string; description?: string }[] = [];
    const io: SetupIO = {
      interactive: true,
      select: async <T>(question: string, list: Choice<T>[]) => {
        if (question === "Model") models = list as unknown as typeof models;
        return answers.shift() as T;
      },
      input: async () => "",
      secret: async (question: string) => {
        asked.push(question);
        return "AQ.test-key-1234567890";
      },
      confirm: async () => answers.shift() as boolean,
      print: (text: string) => void printed.push(text),
    };
    expect(await setupCommand({}, { io, home, env: {} })).toBe(0);
    expect(asked[0]).toContain("GEMINI_API_KEY");
    expect(models.find((m) => m.value === "gemini-4-hydrogen")?.description).toBe(
      "$1.5 in, $7.5 out per million tokens",
    );
    // The first one works with a free key; the paid ones say so.
    expect(models[0]?.value).toBe("gemini-4-hydrogen");
    expect(models.find((m) => m.value === "gemini-4-neon")?.description).toMatch(
      /needs a paid key/,
    );
    expect(printed.join("\n")).toMatch(/free key/);
    expect((await loadModelsConfig(home)).config.default).toBe("google/gemini-4-hydrogen");
  });

  it("resolves google/<model>; another provider gets none of these rules", () => {
    const model = resolveModel("google/gemini-4-hydrogen");
    expect(model).toMatchObject({ provider: "google", model: "gemini-4-hydrogen", notes: [] });
    expect(model.info).toMatchObject({ contextWindow: 1_048_576, price: { input: 1.5 } });
    // A model that Garuda does not know: the window, no price.
    expect(resolveModel("google/gemini-9").info).toEqual({ contextWindow: 1_048_576 });
    expect(isGemini(BASE)).toBe(true);
    expect(isGemini("https://openrouter.ai/api/v1")).toBe(false);
    expect(isGemini(`https://evil.example/${new URL(BASE).host}`)).toBe(false);
  });
});
