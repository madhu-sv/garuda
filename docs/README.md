# Garuda documentation

Garuda is a terminal coding agent in TypeScript on Node. This folder describes how it is built.
The user guide (how to use Garuda) is in [guide/](guide/) and starts at the repository's
[README](../README.md).
The website shows these documents at https://madhu-sv.github.io/garuda/docs/design/ (generated from
this folder at each deploy).

| Document | What it answers |
| --- | --- |
| [Architecture](architecture.md) | What the parts are, how they depend on each other, where the trust boundaries are, and why. |
| [High-level design](hld.md) | How a task flows through the system: start, turns, tool calls, approvals, sandbox, sessions, extensions. |
| Low-level design | One document per component: its types, algorithms, limits and tests. |
| [Release](release.md) | How a version goes to npm (trusted publishing) and to the Homebrew tap. |
| [Unattended jobs: the wishlist](agent-wishlist.md) | What scheduled jobs and the night shift need next, against OpenCode and Codex, in priority order. |
| [Node and dependency security](security-deps.md) | The Node versions Garuda needs, the audit, Dependabot, and the advisory exceptions with their defences. |

Low-level design documents:

| Component | Source | Document |
| --- | --- | --- |
| CLI and chat | `src/cli/` | [cli.md](lld/cli.md) |
| Runtime and agent loop | `src/app/`, `src/loop/` | [runtime-and-loop.md](lld/runtime-and-loop.md) |
| Models and providers | `src/model/` | [model.md](lld/model.md) |
| Tools | `src/tools/` | [tools.md](lld/tools.md) |
| Permissions | `src/permissions/` | [permissions.md](lld/permissions.md) |
| Sandbox (Executor) | `src/sandbox/` | [sandbox.md](lld/sandbox.md) |
| Reads only where needed (T15, designed): the `sandbox.reads` mode, secrets that are not files | `src/sandbox/`, `src/permissions/sandboxPaths.ts` | [reads.md](lld/reads.md) |
| Sessions | `src/session/` | [session.md](lld/session.md) |
| Context (prompt, memory, compaction) | `src/context/` | [context.md](lld/context.md) |
| Code index | `src/knowledge/` | [knowledge.md](lld/knowledge.md) |
| MCP client | `src/mcp/` | [mcp.md](lld/mcp.md) |
| MCP tools on demand (designed): two fixed tools in place of every definition | `src/mcp/`, `src/tools/` | [mcp-on-demand.md](lld/mcp-on-demand.md) |
| Web fetch and web search | `src/web/`, `src/net/`, `src/tools/webFetch.ts`, `src/tools/webSearch.ts` | [web.md](lld/web.md) |
| Hooks | `src/hooks/` | [hooks.md](lld/hooks.md) |
| Language profiles | `src/lang/` | [languages.md](lld/languages.md) |
| Subagents (explore, custom agents, MoE language specialists) | `src/agents/` | [agents.md](lld/agents.md) |
| Custom slash commands | `src/commands/` | [commands.md](lld/commands.md) |
| LSP diagnostics | `src/lsp/` | [lsp.md](lld/lsp.md) |
| Undo | `src/undo/`, `src/session/undo.ts` | [undo.md](lld/undo.md) |
| Jobs you can trust (wishlist P0, designed): the claim and phases, approved limits, checks decide "ready", a budget for the whole job | `src/jobs/`, `src/cli/jobCommand.ts` | [jobs-p0.md](lld/jobs-p0.md) |
| Goals and SuperAgent mode (step 1 built): the `goals/` folder, the readiness check, the goals interview, SuperAgent runs, one core for every front end | `src/goals/` | [goals.md](lld/goals.md) |
| The desktop app (draft): reuse of the core, defaults and one settings schema, the layout with an editor | – | [desktop.md](lld/desktop.md) |
| Init and migration | `src/init/` | [init.md](lld/init.md) |
| Skills | `src/skills/` | [skills.md](lld/skills.md) |
| Evals | `src/evals/` | [evals.md](lld/evals.md) |
| Scheduled jobs (0.7), proof of work and the night shift (0.11) | `src/jobs/`, `src/cli/jobCommand.ts`, `src/cli/nightCommand.ts` | [jobs.md](lld/jobs.md) |
| Formatters (0.10) | `src/format/`, `afterWrite` in `src/tools/types.ts` | [format.md](lld/format.md) |
| Editors over ACP (0.15) | `src/acp/`, `src/cli/acpCommand.ts` | [acp.md](lld/acp.md) |
| Bounded changes: staged commands, job write scopes, strict profile, audit checkpoint, shared budget | `src/sandbox/`, `src/permissions/`, `src/jobs/`, `src/audit/`, `src/agents/`, `src/knowledge/` | [bounded-changes.md](lld/bounded-changes.md) |
| Setup and stored keys (0.16) | `src/model/credentials.ts`, `src/model/providers.ts`, `src/cli/setupCommand.ts` | [setup.md](lld/setup.md) |
| UX: receipts, network questions, the step-limit question, rewind, the morning brief, `advise` | `src/app/receipt.ts`, `src/cli/`, `src/net/`, `src/jobs/`, `src/evals/` | [ux.md](lld/ux.md) |

The requirements doc defines the IDs used here: F1–F26 (functional) and N1–N8 (non-functional).
The code, the tests and the commits use the same IDs. The documents describe Garuda as it is now; what each release changed is in
[CHANGELOG.md](../CHANGELOG.md).
