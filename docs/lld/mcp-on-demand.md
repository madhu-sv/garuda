# MCP tools on demand

Status: steps 1 and 2 are built (0.24, 2026-12-31); the measurement (step 3) is open. It changes how MCP tools reach the model
([mcp.md](mcp.md)); servers, consent, sign-in and the sandbox stay as they are.

## The problem

Each request carries the full definition of every MCP tool: name, description, schema. A live session
on the author's Mac (Sonnet 5, a project with one file, two servers with 44 and 10 tools):

| | Tokens per request | Session start (cache write) | Each step (cache read) |
|---|---|---|---|
| As it was | 61,500 | $0.154 | $0.012 |
| Garuda's own prompt and tools | about 3,000 | $0.008 | under $0.001 |

The session cost $0.22; about $0.20 of it was for tools that it never called. The cache lasts 5
minutes, so a longer pause pays the start again. A local model with a 32k context cannot hold the list
at all. Claude's documentation adds that models choose worse from more than 30 to 50 tools.

## Goals

- A session that uses no MCP tool pays almost nothing for its servers: at most 2,000 tokens for both
  servers above.
- A session that uses one pays for that tool, not for its neighbours, and for at most one more step.
- N2 holds: the tool list and the system prompt stay the same bytes for the session.
- It works with every model that Garuda runs, and a session can switch models with `/models`.
- Permissions, hooks, the audit log and the approval question see the real tool, as today.
- No setting to find: it is on when it pays.

## Design: two fixed tools

When the MCP tools are large, the model gets two tools in place of all of them:

| Tool | Input | What it does |
|---|---|---|
| `mcp_find` | `query`: tool names, or words | Returns the full definition (description and schema) of the best matches, at most 5. Read only, no question. |
| `mcp_call` | `tool`: the full name; `input`: an object | Runs the MCP tool, with the usual approval. |

```mermaid
sequenceDiagram
  participant M as Model
  participant G as Garuda
  participant S as MCP server
  Note over M,G: The request holds mcp_find (with the list of tool names) and mcp_call
  M->>G: mcp_find("list issues")
  G-->>M: mcp__linear__list_issues: description, schema
  M->>G: mcp_call(mcp__linear__list_issues, {...})
  G->>G: deny rules, policy, hooks, approval for mcp__linear__list_issues
  G->>S: tools/call list_issues
  S-->>G: result
  G-->>M: <mcp_result ...>
```

- **The index.** The description of `mcp_find` names each server and its tools (names only, cleaned, at
  most 1,500 characters per server, then "and N more"). Names are short and say most of what a model
  needs to know to look further. The index is built once, when the servers have started and before the
  first request, so N2 holds.
- **The search** runs in Garuda, with no model: exact names first, then words in the name, then words in
  the description. No match returns the names that come closest, not an error.
- **The real tool.** The registry resolves `mcp_call` to the named tool before anything else. So a rule
  such as `mcp__linear__*`, a hook, the audit log, the approval question and the chat's tool row all
  see `mcp__linear__list_issues`. `mcp_call` itself cannot be allowed by a rule: that would allow every
  server.
- **A direct call.** A model may call `mcp__linear__list_issues` by its name, because it saw it in the
  index. Garuda runs that too, with the same checks.
- **Wrong input.** When required fields are missing, Garuda answers with the tool's schema and calls
  nothing, so a model that skipped `mcp_find` can correct itself in one step.

## When

| Case | How the tools load |
|---|---|
| All MCP definitions together are at most 2,000 tokens (characters / 4) | All at the start, as today: a search would cost more than it saves |
| More than that | On demand |
| `"load": "always"` or `"load": "on-demand"` on a server in `mcp.json` | That server, as it says |
| A custom agent whose file names MCP tools | Those tools at the start: the author chose them |

`"load"` in a project's file is no risk: it changes no permission.

`/mcp` shows for each server what it adds: `linear [user] connected · 44 tool(s) · on demand (50.0k tokens of definitions, not sent)`.

## As built

- `src/tools/mcpOnDemand.ts`: the size, the choice (`onDemandServers`), the two tools, the search and
  `resolveMcpCall`. `McpManager.onDemand()` decides once, after all servers started.
- `ToolRegistry.register(tool, { onDemand: true })`: the tool can run, but `specs()` leaves it out.
  `execute` resolves `mcp_call` first, before validation, rules, hooks, the approval and the audit log.
- `ToolRunner.resolve`: the loop's events, the receipt and the session's call records name the real tool.
  The conversation keeps `mcp_call`, as the model wrote it.
- `mcp_call` reaches only MCP tools: Garuda's own tools answer "no MCP tool". An input that is JSON text is
  read as an object, because some models write it so.
- Custom agents choose from `ToolRegistry.names()`, so one that names `mcp__linear__get_issue` gets that
  definition in its own list.
- With names like those of the two servers above, the index is about 500 tokens (estimate).

## Security

- **Less untrusted text.** A server's descriptions are untrusted (a poisoned description is a known
  attack). On demand, only the names and the few definitions that the model asks for reach it.
- The definitions come back inside `<mcp_result>` with the same warning as today, cleaned and with
  Garuda's markers neutralized.
- Tool names are a new place for server text in the index. They already must match
  `^[a-zA-Z0-9_-]{1,64}$`, so they hold no sentences.
- Consent and the pins of the tool list do not change: Garuda still checks the whole list at the start.

## The alternative: Claude's own tool search

The Claude API can hold back tools (`defer_loading: true`) and load one when a search returns a
`tool_reference`; a client can do that search itself. The prefix stays cached, and the model calls the
tool natively, so the API guides its input by the schema
([tool search](https://platform.claude.com/docs/en/agents-and-tools/tool-use/tool-search-tool)).

Not first, for three reasons:

- It works for Claude 4.5 and later only. Local models need this most, and they would need the two
  fixed tools anyway.
- A session would hold blocks that another provider does not know, so `/models` would have to
  translate them.
- It is a second path to test and to keep safe.

It stays open as a better path for Claude alone. The measurement below decides: if Claude makes more
wrong calls through `mcp_call` than with all tools loaded, build it.

## Order of work

| # | Step | Done when |
|---|---|---|
| 1 | Built. `/mcp` shows what each server costs. | The two servers above show their tokens. |
| 2 | Built. `mcp_find`, `mcp_call`, the index, the threshold, `"load"`. | With a server of 50 tools, the first request is at most 2,000 tokens larger than with none; rules, hooks and the audit log name the real tool; the bytes of the tool list do not change in a session. |
| 3 | The measurement: `garuda eval --mcp` with a fixture server of 50 tools, tasks that need one tool, two tools and none; Haiku 5.5, Sonnet 5.5 and one local model; all at the start against on demand. | Published here, also when it shows no gain. On demand stays the default only if as many runs pass. |

## Tests

- The registry: `mcp_call` with a deny rule, an allow rule, a session answer and a hook for the real
  tool; an unknown tool; a rule for `mcp_call`; a missing required field; a direct call.
- The index: a server with 100 long names is cut; a name with markers is refused, as today.
- N2: the tool list has the same bytes before and after a find, a call, a server that stops, and
  `/models`.
- The threshold: one small server loads at the start; `"load"` wins over it.
- A mutation check: without the resolution step, the deny-rule test must fail.
