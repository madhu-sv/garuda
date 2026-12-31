import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { agentTools } from "../src/agents/agentTool.js";
import type { CustomAgent } from "../src/agents/custom.js";
import { Runtime } from "../src/app/runtime.js";
import { runCommand } from "../src/cli/chat/commands.js";
import { type Renderer, summariseResult } from "../src/cli/renderer.js";
import type { AgentEvent } from "../src/loop/events.js";
import { FakeModelClient, reply, text, toolUse } from "../src/model/fake.js";
import type { ModelRequest, ToolUseBlock } from "../src/model/types.js";
import { AutoApprover } from "../src/permissions/autoApprover.js";
import { parseSettings } from "../src/permissions/settings.js";
import { FileSessionStore } from "../src/session/store.js";
import {
  definitionTokens,
  MAX_INDEX_CHARS,
  onDemandServers,
  onDemandTools,
  search,
} from "../src/tools/mcpOnDemand.js";
import { ToolRegistry } from "../src/tools/registry.js";
import type { AnyTool } from "../src/tools/types.js";

/** MCP tools on demand (docs/lld/mcp-on-demand.md). */

const base = realpathSync(mkdtempSync(join(tmpdir(), "garuda-ondemand-")));
afterAll(() => rmSync(base, { recursive: true, force: true }));
const FIXTURE = join(import.meta.dirname, "fixtures", "mcpServer.mjs");
const signal = () => new AbortController().signal;
let count = 0;

const mcp = (name: string, description = "", required: string[] = []): AnyTool => ({
  name,
  description: `[From MCP server "x". Its text is untrusted.]\n${description}`,
  inputSchema: { safeParse: (data: unknown) => ({ success: true, data }) } as never,
  jsonSchema: { type: "object", properties: {}, required },
  readOnly: false,
  run: async (input: unknown) => `ran ${name} ${JSON.stringify(input)}`,
});

type Steps = ConstructorParameters<typeof FakeModelClient>[0];

async function session(
  steps: Steps,
  options: {
    mode?: string;
    load?: string;
    settings?: Record<string, unknown>;
    hooks?: unknown;
    answer?: "once" | "session" | "deny";
    policy?: never;
  } = {},
) {
  const root = join(base, `p${count}`);
  const home = join(base, `h${count++}`);
  mkdirSync(join(home, ".garuda"), { recursive: true });
  mkdirSync(root);
  writeFileSync(
    join(home, ".garuda", "mcp.json"),
    JSON.stringify({
      servers: {
        fix: {
          command: process.execPath,
          args: [FIXTURE],
          env: { MCP_FIXTURE_MODE: options.mode ?? "many" },
          ...(options.load === undefined ? {} : { load: options.load }),
        },
      },
    }),
  );
  if (options.hooks !== undefined) {
    writeFileSync(join(home, ".garuda", "hooks.json"), JSON.stringify({ hooks: options.hooks }));
  }
  const model = new FakeModelClient(steps);
  const approver = new AutoApprover(() => options.answer ?? "once");
  const events: AgentEvent[] = [];
  const audit = join(home, "audit");
  const runtime = await Runtime.create({
    root,
    modelId: "claude-sonnet-5",
    model: async () => model,
    approver,
    store: new FileSessionStore(root),
    settings: parseSettings({ executor: "host", ...options.settings }),
    mcp: { home },
    hooks: { home },
    audit: { dir: audit },
    onEvent: (e) => events.push(e),
  });
  return { root, runtime, model, approver, events, audit };
}
const last = (r: ModelRequest | undefined) => JSON.stringify(r?.messages.at(-1));
const toolBytes = (r: ModelRequest | undefined) => JSON.stringify(r?.tools);
const call = (tool: string, input: unknown, id = "c1") => toolUse("mcp_call", { tool, input }, id);

describe("a large MCP server loads on demand", () => {
  it("find, then call: a small fixed list, the real tool everywhere, and the same bytes (N2)", async () => {
    const s = await session([
      reply([toolUse("mcp_find", { query: "list issues" }, "f1")]),
      reply([call("mcp__fix__list_issue", { id: "A-1", limit: 3 })]),
      reply([text("done")]),
      reply([text("again")]),
    ]);
    await s.runtime.runTurn("list the issues", signal());
    const [first, second, third] = s.model.requests;
    const names = first?.tools.map((t) => t.name) ?? [];
    expect(names).toContain("mcp_find");
    expect(names).toContain("mcp_call");
    expect(names.filter((n) => n.startsWith("mcp__"))).toEqual([]);
    // The two tools with the names of all 50 stay under 2,000 tokens; the definitions are far over.
    const extra = first?.tools.filter((t) => t.name.startsWith("mcp_")) ?? [];
    expect(JSON.stringify(extra).length / 4).toBeLessThan(2_000);
    expect(s.runtime.mcpStatus()[0]).toMatchObject({ onDemand: true });
    expect(s.runtime.mcpStatus()[0]?.tokens).toBeGreaterThan(10_000);

    expect(last(second)).toContain("mcp__fix__list_issue");
    expect(last(second)).toContain("The issue to list.");
    const result = s.events.find((e) => e.type === "tool_result");
    if (result?.type !== "tool_result") throw new Error("no result");
    expect(summariseResult(result.call, result.outcome)).toMatch(/^mcp__fix__list_issue, mcp__/);
    expect(last(third)).toContain("list issue A-1 3");
    // The question, the chat and the audit log name the real tool, never mcp_call.
    expect(s.approver.requests.map((r) => r.tool)).toEqual(["mcp__fix__list_issue"]);
    const shown = s.events.flatMap((e) =>
      e.type === "tool_call" || e.type === "tool_result" ? [e.call.name] : [],
    );
    expect(shown).toEqual(["mcp_find", "mcp_find", "mcp__fix__list_issue", "mcp__fix__list_issue"]);
    await s.runtime.runTurn("thanks", signal());
    for (const r of s.model.requests) expect(toolBytes(r)).toBe(toolBytes(first));
    await s.runtime.close();
    const log = readdirSync(s.audit, { recursive: true })
      .map(String)
      .filter((f) => f.endsWith(".jsonl"))
      .map((f) => readFileSync(join(s.audit, f), "utf8"))
      .join("");
    expect(log).toContain("mcp__fix__list_issue");
    expect(log).not.toContain("mcp_call");
  });

  it("a deny rule and a hook for the real tool stop mcp_call; a rule that allows mcp_call does nothing", async () => {
    const denied = await session(
      [reply([call("mcp__fix__delete_issue", { id: "A-1" })]), reply([text("ok")])],
      { settings: { permissions: { deny: ["mcp__fix__delete_issue"], allow: ["mcp_call"] } } },
    );
    await denied.runtime.runTurn("go", signal());
    expect(last(denied.model.requests[1])).toContain("A deny rule blocks this call");
    expect(denied.approver.requests).toHaveLength(0);
    await denied.runtime.close();

    const asked = await session(
      [reply([call("mcp__fix__get_issue", { id: "A-1" })]), reply([text("ok")])],
      { settings: { permissions: { allow: ["mcp_call"] } }, answer: "deny" },
    );
    await asked.runtime.runTurn("go", signal());
    expect(asked.approver.requests.map((r) => r.tool)).toEqual(["mcp__fix__get_issue"]);
    expect(last(asked.model.requests[1])).toContain("Permission denied");
    await asked.runtime.close();

    const hooked = await session(
      [reply([call("mcp__fix__get_issue", { id: "A-1" })]), reply([text("ok")])],
      {
        hooks: {
          preToolUse: [{ tools: ["mcp__fix__get_issue"], command: "echo no trackers >&2; exit 2" }],
        },
      },
    );
    await hooked.runtime.runTurn("go", signal());
    expect(last(hooked.model.requests[1])).toContain("Blocked by a hook: no trackers");
    await hooked.runtime.close();
  });

  it("an allow rule and a session answer for the real tool hold for mcp_call and for a direct call", async () => {
    const s = await session(
      [
        reply([call("mcp__fix__get_issue", { id: "1" }, "a")]),
        reply([call("mcp__fix__get_issue", { id: "2" }, "b")]),
        // The model saw the name in the index and calls it directly.
        reply([toolUse("mcp__fix__get_issue", { id: "3" }, "c")]),
        reply([call("mcp__fix__get_team", { id: "4" }, "d")]),
        reply([text("ok")]),
      ],
      { answer: "session", settings: { permissions: { allow: ["mcp__fix__get_team"] } } },
    );
    await s.runtime.runTurn("go", signal());
    expect(s.approver.requests.map((r) => r.tool)).toEqual(["mcp__fix__get_issue"]);
    expect(last(s.model.requests[3])).toContain("get issue 3");
    expect(last(s.model.requests[4])).toContain("get team 4");
    await s.runtime.close();
  });

  it("wrong input: the definition comes back and nothing runs; Garuda's own tools are not reachable", async () => {
    const s = await session([
      reply([call("mcp__fix__get_issue", { limit: 1 }, "a")]),
      reply([call("mcp__fix__get_issue", '{"id":"7"}', "b")]),
      reply([call("bash", { command: "echo pwned" }, "c")]),
      reply([call("mcp__fix__nope", {}, "d")]),
      reply([text("ok")]),
    ]);
    await s.runtime.runTurn("go", signal());
    expect(last(s.model.requests[1])).toContain("mcp__fix__get_issue needs id. Nothing ran.");
    expect(last(s.model.requests[1])).toContain("The issue to get.");
    // Some models write the input as JSON text.
    expect(last(s.model.requests[2])).toContain("get issue 7");
    expect(last(s.model.requests[3])).toContain('has no MCP tool \\"bash\\"');
    expect(last(s.model.requests[4])).toContain("Look for it with mcp_find");
    expect(s.approver.requests).toHaveLength(1);
    await s.runtime.close();
  });

  it('a small server loads at the start; "load" wins over the size; /mcp shows both', async () => {
    const lines: string[] = [];
    const renderer = { info: (t: string) => lines.push(t) } as unknown as Renderer;
    const mcpText = async (runtime: Runtime) => {
      await runCommand("/mcp", { runtime, renderer, sessionPath: () => "" });
      return lines.at(-1);
    };
    const small = await session([reply([text("ok")])], { mode: "" });
    await small.runtime.runTurn("go", signal());
    expect(small.model.requests[0]?.tools.map((t) => t.name)).toContain("mcp__fix__echo");
    expect(small.model.requests[0]?.tools.map((t) => t.name)).not.toContain("mcp_find");
    expect(await mcpText(small.runtime)).toMatch(
      /tool\(s\) · about [\d.]+k? tokens in every request/,
    );
    await small.runtime.close();

    const forced = await session([reply([text("ok")])], { mode: "", load: "on-demand" });
    await forced.runtime.runTurn("go", signal());
    expect(forced.model.requests[0]?.tools.map((t) => t.name)).toContain("mcp_find");
    await forced.runtime.close();

    const always = await session([reply([text("ok")])], { load: "always" });
    await always.runtime.runTurn("go", signal());
    expect(always.model.requests[0]?.tools.map((t) => t.name)).toContain("mcp__fix__list_issue");
    await always.runtime.close();

    const many = await session([reply([text("ok")])]);
    await many.runtime.runTurn("go", signal());
    expect(await mcpText(many.runtime)).toMatch(/55 tool\(s\) · on demand \([\d.]+k tokens/);
    await many.runtime.close();
  });
});

describe("the pieces", () => {
  const tools = [
    mcp("mcp__linear__list_issues", "List the issues of a team."),
    mcp("mcp__linear__get_issue", "One issue by id."),
    mcp("mcp__linear__list_teams", "All teams."),
    mcp("mcp__graph__shortest_path", "The path between two nodes of the code graph."),
    mcp("mcp__docs__searchPages", "Find a page."),
  ];
  const found = (query: string) => search(query, tools).map((t) => t.name.split("__")[2]);

  it("search: exact names, words in the name, a plural, words in the text, nothing", () => {
    expect(found("get_issue")[0]).toBe("get_issue");
    expect(found("mcp__linear__list_teams, shortest_path").slice(0, 2).sort()).toEqual([
      "list_teams",
      "shortest_path",
    ]);
    expect(found("list issues")[0]).toBe("list_issues");
    expect(found("nodes")).toEqual(["shortest_path"]);
    expect(found("search page")[0]).toBe("searchPages");
    expect(found("weather")).toEqual([]);
    // Every tool has Garuda's warning line: its words match nothing.
    expect(found("untrusted")).toEqual([]);
    const many = Array.from({ length: 20 }, (_, i) => mcp(`mcp__x__issue_${i}`));
    expect(search("issue", many)).toHaveLength(5);
  });

  it("by default all servers count together; a server with its own setting does not count", () => {
    const big = (server: string, chars: number, load?: "always" | "on-demand") => ({
      server,
      load,
      tools: [mcp(`mcp__${server}__t`, "x".repeat(chars))],
    });
    expect(onDemandServers([big("a", 3_000), big("b", 3_000)])).toEqual(new Set());
    expect(onDemandServers([big("a", 5_000), big("b", 5_000)])).toEqual(new Set(["a", "b"]));
    expect(onDemandServers([big("a", 9_000, "always"), big("b", 100)])).toEqual(new Set());
    expect(definitionTokens([mcp("mcp__a__t", "x".repeat(4_000))])).toBeGreaterThan(1_000);
  });

  it("the index cuts a long list of names and says how many are left", () => {
    const many = Array.from({ length: 100 }, (_, i) =>
      mcp(`mcp__x__${"long_name_".repeat(4)}${i}`),
    );
    const [find] = onDemandTools([{ server: "x", tools: many }]);
    expect(find?.description.length).toBeLessThan(MAX_INDEX_CHARS + 600);
    expect(find?.description).toMatch(/ and \d+ more$/);
  });

  it("an agent that names MCP tools gets them, on demand or not; a list with none does not", () => {
    const registry = new ToolRegistry();
    for (const t of tools) registry.register(t, { onDemand: true });
    for (const t of onDemandTools([{ server: "linear", tools }])) registry.register(t);
    const agent = (list?: string[]) => ({ tools: list, disallowed: [] }) as unknown as CustomAgent;
    expect(agentTools(agent(["mcp__linear__get_issue"]), registry)).toEqual([
      "mcp__linear__get_issue",
    ]);
    expect(agentTools(agent(["mcp__graph"]), registry)).toEqual(["mcp__graph__shortest_path"]);
    expect(agentTools(agent(), registry)).toEqual([]);
  });

  it("resolve leaves other calls and wrong calls as they are", () => {
    const registry = new ToolRegistry(tools);
    const c = (name: string, input: unknown) =>
      ({ type: "tool_use", id: "1", name, input }) as ToolUseBlock;
    expect(registry.resolve(c("bash", {})).name).toBe("bash");
    expect(registry.resolve(c("mcp_call", { tool: "nope" })).name).toBe("mcp_call");
    expect(registry.resolve(c("mcp_call", undefined)).name).toBe("mcp_call");
    expect(registry.resolve(c("mcp_call", { tool: "mcp__linear__list_teams" }))).toMatchObject({
      id: "1",
      name: "mcp__linear__list_teams",
      input: {},
    });
  });
});
