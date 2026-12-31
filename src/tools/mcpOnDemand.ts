import { z } from "zod";
import { cleanText } from "../mcp/sanitize.js";
import type { ToolSpec, ToolUseBlock } from "../model/types.js";
import type { AnyTool, Tool } from "./types.js";

/**
 * MCP tools on demand (0.24, docs/lld/mcp-on-demand.md). Every request carries every tool
 * definition, so two servers with 54 tools added 58,000 tokens to each one. When the definitions
 * are large, the model gets two fixed tools instead: `mcp_find` returns the definitions it asks
 * for, and `mcp_call` runs one. The registry turns `mcp_call` into a call of the real tool before
 * any rule, hook, approval or audit line, so those never see `mcp_call`.
 */

export const MCP_FIND = "mcp_find";
export const MCP_CALL = "mcp_call";

/** More than this for all MCP definitions together: they load on demand. */
export const ON_DEMAND_TOKENS = 2_000;
/** Most definitions in one answer of mcp_find. */
export const MAX_FOUND = 5;
/** Most characters of one server's tool names in the index. */
export const MAX_INDEX_CHARS = 1_500;
/** Most characters of definitions in one answer (one schema may have 20,000). */
const MAX_FOUND_CHARS = 40_000;

/** What a server's config says about its tools. Default: by size. */
export type LoadMode = "always" | "on-demand";

export interface McpServerTools {
  server: string;
  load?: LoadMode | undefined;
  tools: readonly AnyTool[];
}

/** About how many tokens the definitions add to every request (characters / 4). */
export function definitionTokens(tools: readonly AnyTool[]): number {
  return Math.ceil(tools.reduce((sum, t) => sum + JSON.stringify(definition(t)).length, 0) / 4);
}

/** Which servers load on demand: as their config says, else all of them when they are large. */
export function onDemandServers(servers: readonly McpServerTools[]): Set<string> {
  const open = servers.filter((s) => s.load === undefined);
  const large = open.reduce((sum, s) => sum + definitionTokens(s.tools), 0) > ON_DEMAND_TOKENS;
  return new Set(
    servers
      .filter((s) => s.tools.length > 0 && (s.load === undefined ? large : s.load === "on-demand"))
      .map((s) => s.server),
  );
}

/** The two tools for these servers. Built once per session, so the tool list stays fixed (N2). */
export function onDemandTools(servers: readonly McpServerTools[]): AnyTool[] {
  return [findTool(servers), callTool()];
}

const findInput = z.strictObject({
  query: z
    .string()
    .min(1)
    .max(500)
    .describe("Tool names from the list (one or more), or words that say what the tool must do."),
});

function findTool(servers: readonly McpServerTools[]): Tool<z.infer<typeof findInput>, string> {
  const all = servers.flatMap((s) => s.tools.map((tool) => ({ server: s.server, tool })));
  return {
    name: MCP_FIND,
    description: [
      `Get the definitions (description and input schema) of tools from MCP servers. Then run one with ${MCP_CALL}.`,
      "Look a tool up before its first use: its input is not in this list. At most 5 per call.",
      "The tools, by server:",
      ...servers.map((s) => `- ${s.server} (full name: mcp__${s.server}__<name>): ${indexLine(s)}`),
    ].join("\n"),
    inputSchema: findInput,
    readOnly: true,
    async run({ query }) {
      const found = search(
        query,
        all.map((a) => a.tool),
      );
      if (found.length === 0) {
        return `No MCP tool matches "${cleanText(query)}". Try a name from the list, or other words.`;
      }
      const lines: string[] = [];
      let size = 0;
      const left: string[] = [];
      for (const tool of found) {
        const server = all.find((a) => a.tool === tool)?.server ?? "";
        const text = definitionText(server, tool);
        if (lines.length > 0 && size + text.length > MAX_FOUND_CHARS) {
          left.push(tool.name);
          continue;
        }
        size += text.length;
        lines.push(text);
      }
      if (left.length > 0) lines.push(`Also matching, too long to show here: ${left.join(", ")}.`);
      lines.push(`Run one with ${MCP_CALL}: { "tool": "<name>", "input": { … } }.`);
      return lines.join("\n");
    },
  };
}

const callInput = z.object({
  tool: z.string().describe("The full tool name, for example mcp__linear__get_issue."),
  input: z.record(z.string(), z.unknown()).describe(`The tool's input, as ${MCP_FIND} shows it.`),
});

/** The definition only: the registry resolves the call, so `run` is never reached. */
function callTool(): Tool<z.infer<typeof callInput>, string> {
  return {
    name: MCP_CALL,
    description: `Run one tool of an MCP server. Get its input schema with ${MCP_FIND} first.`,
    inputSchema: callInput,
    readOnly: false,
    async run() {
      throw new Error("mcp_call was not resolved to a tool.");
    },
  };
}

/**
 * `mcp_call` as a call of the tool that it names. `call` is what the chat, the rules, the hooks
 * and the audit log see. An error is for the model, and nothing ran.
 */
export function resolveMcpCall(
  call: ToolUseBlock,
  get: (name: string) => AnyTool | undefined,
): { call: ToolUseBlock } | { error: string } {
  const outer = (call.input ?? {}) as { tool?: unknown; input?: unknown };
  const name = typeof outer.tool === "string" ? outer.tool.trim() : "";
  // Only MCP tools: Garuda's own tools are in the list, with their own names.
  const tool = name.startsWith("mcp__") ? get(name) : undefined;
  if (tool === undefined) {
    return {
      error: `Error: ${MCP_CALL} has no MCP tool "${cleanText(name).slice(0, 100)}". Look for it with ${MCP_FIND}.`,
    };
  }
  let input = outer.input ?? {};
  // Some models write a nested object as JSON text.
  if (typeof input === "string") {
    try {
      input = JSON.parse(input);
    } catch {
      input = undefined as unknown as object;
    }
  }
  const required = (tool.jsonSchema?.required ?? []) as unknown[];
  const isObject = typeof input === "object" && input !== null && !Array.isArray(input);
  const missing = isObject
    ? required.filter((key) => typeof key === "string" && !Object.hasOwn(input as object, key))
    : [];
  if (!isObject || missing.length > 0) {
    const why = isObject ? `needs ${missing.join(", ")}` : "needs an object as its input";
    return {
      error: `Error: ${name} ${why}. Nothing ran. Its definition:\n${definitionText(serverOf(name), tool)}`,
    };
  }
  return { call: { ...call, name, input } };
}

/** The best matches: exact names first, then words in the name, then words in the description. */
export function search(query: string, tools: readonly AnyTool[]): AnyTool[] {
  const words = tokens(query);
  const named = new Set(query.split(/[\s,"'`]+/).map((w) => w.toLowerCase()));
  const scored = tools.map((tool) => {
    const name = tool.name.toLowerCase();
    if (named.has(name) || named.has(shortName(name))) return { tool, score: 1_000 };
    const inName = tokens(name);
    const inText = new Set(tokens(ownText(tool)));
    let score = 0;
    for (const word of words) {
      if (inName.some((n) => same(n, word))) score += 10;
      else if ([...inText].some((t) => same(t, word))) score += 1;
    }
    return { tool, score };
  });
  return scored
    .filter((s) => s.score > 0)
    .sort((a, b) => b.score - a.score || a.tool.name.localeCompare(b.tool.name))
    .slice(0, MAX_FOUND)
    .map((s) => s.tool);
}

const tokens = (text: string) =>
  text
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length > 1 && w !== "mcp");

/** The same word, or a plural or other ending of it ("issue", "issues"). */
const same = (a: string, b: string) =>
  a === b ||
  (Math.min(a.length, b.length) >= 4 &&
    Math.abs(a.length - b.length) <= 3 &&
    (a.startsWith(b) || b.startsWith(a)));

/** mcp__linear__get_issue → get_issue. */
const shortName = (name: string) => name.split("__").slice(2).join("__") || name;
const serverOf = (name: string) => name.split("__")[1] ?? "";
/** The description without Garuda's warning line, which every tool has. */
const ownText = (tool: AnyTool) => tool.description.replace(/^\[From MCP server [^\n]*\n/, "");

function indexLine({ server, tools }: McpServerTools): string {
  const prefix = `mcp__${server}__`;
  const names = tools.map((t) => t.name).sort((a, b) => a.localeCompare(b));
  const shown: string[] = [];
  let size = 0;
  for (const name of names) {
    // The prefix is said once per server, not 44 times.
    const short = name.startsWith(prefix) ? name.slice(prefix.length) : name;
    if (size + short.length + 2 > MAX_INDEX_CHARS) break;
    size += short.length + 2;
    shown.push(short);
  }
  const more = names.length - shown.length;
  return `${shown.join(", ")}${more > 0 ? ` and ${more} more` : ""}`;
}

function definition(tool: AnyTool): ToolSpec {
  return {
    name: tool.name,
    description: tool.description,
    inputSchema: tool.jsonSchema ?? {},
  };
}

/** Server text, so it comes in the marker of MCP output. It was cleaned when the server started. */
function definitionText(server: string, tool: AnyTool): string {
  return `<mcp_result server="${server}" tool="${tool.name}" kind="definition">\n${JSON.stringify(definition(tool))}\n</mcp_result>`;
}
