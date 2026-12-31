# Status and known limits

What each release added, and the known limits of this version.

## Status

| Milestone | State |
| --- | --- |
| M1 Skeleton and fake model | Done |
| M2 Read-only tools | Done |
| M3 Write tools and permissions | Done |
| M4 Limits, context, sessions | Done |
| M5 CLI polish and evals | Done |
| 0.2: OS sandbox, Ink chat, MCP client (stdio), web_fetch, hooks | Done |
| 0.3: open models (OpenAI-compatible), Java and Python profiles and evals, explore subagent (opt-in), stream retries | Done |
| 0.4: AGENTS.md/CLAUDE.md, custom slash commands, plan mode, todo tool (opt-in), LSP diagnostics (opt-in), undo, remote MCP with OAuth | Done |
| 0.5: `garuda init` (AGENTS.md, migrate from other agents), JSON output (Claude Code format), skills, custom agents, web search | Done |
| 0.6: chat UX (Esc, multi-line, $EDITOR; @file, !cmd, completion; sessions and models in the chat; focus-aware notifications, /diff), Claude's web search | Done |
| 0.7: scheduled jobs (plan now, build later with an approval list, own branch), launchd, Batch API (step limit, finish-by time) | Done |
| 0.8: chat UX from the second OpenCode comparison (`/compact`, argument completion, fuzzy @, session rename and delete, `/plan <task>`) | Done |
| 0.9: `/details`, `/thinking` (effort, show), Claude's thinking blocks kept, command palette (Ctrl-P) | Done |
| 0.10: formatters after edits (opt-in; measured: +14% cost, no gain) | Done |
| 0.11: night shift (a queue of overnight jobs, one digest, a launchd agent) and proof of work (tests before and after, risk flags, a principal-engineer review) | Done |
| 0.12: benchmark your repo (eval tasks from the repo's own git history), output-limit recovery | Done |
| 0.13: network allowlist for commands (W6): presets or hosts, through Garuda's proxy, off by default | Done |
| 0.14: sandbox launch probe, core modularization, background daemons (opt-in), interactive patch staging (W4) | Done (0.14.0) |
| 0.15: multi-language code intelligence (Python, Java, TS/JS, caller candidates, impact, /callers, /defs, /impact, ast_query) | Done (0.14.0) |
| 0.16: language plugins (Go and Rust built in, user plugins in ~/.garuda/languages, /languages; project plugins not loaded) | Done (0.14.0) |
| 0.17: Mixture-of-Experts subagents (opt-in), team policy and audit log (W5) | Done (0.14.0) |
| Editors over the Agent Client Protocol (`garuda acp`: VS Code with an extension, Zed, JetBrains, Neovim, Emacs) | Done (0.15.0) |
| `garuda setup` (model and stored key) and the editor sign-in (ACP Terminal Auth) | Done (0.16.0) |
| Bounded changes (staged commands, opt-in; job write scopes; the strict profile; the audit checkpoint; one token budget for the agent tree), the IPI suite, no escaped processes on macOS, Sonnet 5.5 and Haiku 5.5 with the account's model list, a fixed-Node floor and a dependency audit | Done (0.17.0) |
| Eval evidence (T11): repeated runs with intervals, cost per accepted change and unexpected changes, `eval compare`, the Claude Code baseline, a held-out set and a medium suite, an A/B of one MCP server, `eval tune` (the prompt-tuning loop), and few-steps rules in the system prompt | Done (0.18.0) |
| The UX of docs/lld/ux.md (receipts, the network question, `/rewind`, diffs, the morning brief, `/export --html`, `garuda advise`), and the sandbox's read rules for personal folders (a security fix) | Done (0.18.1) |
| Repo evals that work on macOS (`~/Library` and Vite caches), suite tasks checked as an eval runs them, provider stalls left out of the score, and a faster `garuda advise` (parallel runs, reuse, estimates from real requests) | Done (0.18.2) |
| The Anthropic SDK 1.6 (API version 2026-10-21, the key as a bearer token), undici 8 and the ACP SDK 2.4, and the `ant` CLI's stored keys unreadable in the sandbox (a security fix) | Done (0.19.0) |
| Publishing keys unreadable and the Linux session bus hidden in the sandbox (a security fix); the chat complete for screen readers, reduced motion, and the saffron accent (UX U12) | Done (0.19.1) |
| Commands read only where needed by default (T15): the project, toolchains and caches in the home folder; measured on six eval suites | Done (0.20.0) |
| Mobile publishing and device keys unreadable, and no iOS simulator from the sandbox (a security fix, T14 part 0); the read question starts on "No" | Done (0.20.1) |
| Gradle builds in the sandbox start their own daemons, never one outside it (a security fix); Gradle tests run in the sandbox | Done (0.20.2) |
| Android and iOS projects (T14): Android, Swift and Xcode profiles; simulators, emulators and devices only outside the sandbox, with a yes and a warning; a `mobile` eval suite (48 of 48 runs); no extglobs in `glob` and `grep` (a security fix) | Done (0.21.0) |
| Sandbox: no deputy over a Unix socket (the Docker socket, ssh-agent, gpg-agent, credential helpers); an adb-port block on recent macOS (best-effort; the command-word check is the guarantee) (a security fix) | Done (0.21.1) |
| A Flutter profile (T14 part 3) and an Xcode eval task; the chat redraws cleanly on resize; a blind review of patches (`garuda eval review`), the picocli benchmark against Claude Code, the third held-out set and the `advanced` suite | Done (0.22.0) |
| Jobs you can trust (wishlist P0): the claim and phases, `garuda jobs`, approved limits, a copy of `node_modules` per job, checks decide the verdict, a budget per job; memory keeps facts current; plan-mode notes; goal files and `garuda goals` (step 1); post-quantum TLS kept on | Done (0.23.0) |
| The Node minimums of December 2026: 22.24.0, 24.24.0 and 26.15.1 (a security fix) | Done (0.23.1) |
| Review of what a command changed, in the chat and editors; MCP tools on demand; Sonnet 5.6 recommended, and the 5.6 thinking check; `/undo`, `/redo`, `/diff`, `/compact` and "Build this plan?" in editors | Done (0.24.0) |
| `web_fetch`: a hostile page cannot freeze Garuda (a security fix); no `npm audit` findings for users | Done (0.24.1) |
| Gemini models (`google/<model>`); network errors that name the host and the reason | Done (0.25.0) |

The rows labelled 0.14–0.17 are branch labels, not versions: the "0.15" and "0.16" branches (code
intelligence, language plugins) shipped in 0.14.0. The last nineteen rows are versions 0.15.0,
0.16.0, 0.17.0, 0.18.0, 0.18.1, 0.18.2, 0.19.0, 0.19.1, 0.20.0, 0.20.1, 0.20.2, 0.21.0, 0.21.1,
0.22.0, 0.23.0, 0.23.1, 0.24.0, 0.24.1 and 0.25.0.

The 0.14–0.17 rows were built on stacked branches that were never released. They ship together as
0.14.0 after the merge gate: the high findings of the branch review are fixed (policy source, audit
log, hunk approval U0, daemons, MoE, project plugins), and features with no measured gain are off by
default (MoE, daemons). G02 to G08 are fixed too. The open gap G09 is listed in
[docs/quality-baseline/issue-register.md](../quality-baseline/issue-register.md). The section
headings in the user guide keep the branch labels (0.14–0.17).

Before 0.14.0, Garuda reviewed its own code with Fable 5.1, one area at a time (knowledge,
permissions, tools, sandbox, audit, loop, agents), in plan mode. 0.14.1 adds the cli and extensions
areas and fixes the open findings of all nine areas (see [CHANGELOG.md](../../CHANGELOG.md)). Known limits
in 0.25.0:

- G09: project language plugins are not loaded (no consent flow for their imports yet).
- Reads: outside the home folder and other volumes, a command in the sandbox reads everything except
  the listed secrets. MCP servers and language servers keep open reads in the home folder. A
  blocked read can fail with no read error (a tool that skips a folder it cannot read), so Garuda
  cannot always name it.
- Mobile apps (T14): iOS app tests, instrumented Android tests and anything else that drives a
  simulator, an emulator or a device run only outside the sandbox, with your yes. React Native has
  no profile yet, and Flutter has no eval tasks; Kotlin and Swift have no code index. See
  [Mobile apps](mobile.md).
- The device-command check (T14) reads the command's words, so a command that hides the program
  (a script, or `$(which adb)`) is not turned outside the sandbox by name. The sandbox's own rules
  still apply: on macOS no Unix socket and no adb port; on Linux its own network.
- Token budget: a call's reservation is an estimate (about 4 characters per token, plus the output
  limit), so a provider that counts more input tokens than the estimate can pass the cap by that
  difference.
- Jobs: each job's copy of `node_modules` and the venvs is a copy-on-write clone (APFS on macOS,
  a reflink file system on Linux). Elsewhere, for example on ext4, the job links to your
  checkout's folder as before, and jobs that run at the same time share it; the job says so.
- Jobs: a cost limit needs a model with a known price; with none, the report says the limit was
  not kept.
- Goals: goal files and `garuda goals` work; goal runs and SuperAgent mode are not built yet.
- Audit log: without the checkpoint (`"audit": { "checkpoint": true }`, off by default), lines cut
  from the end of a file, or a removed file, are not detected.
- On macOS, secret-named variables other than the provider API keys stay in Garuda's own environment.
- Build tool caches that the sandbox may write (`~/.gradle/wrapper`, `jdks`, `native`, `caches`,
  `~/.m2/wrapper`) hold programs that a build runs later outside the sandbox. They stay writable, because
  `./gradlew` needs them in the sandbox; a sandboxed command could change them.
- Sandboxed commands may write the shared package caches (`~/.npm`, `~/.cache`, pnpm's store), so a
  command can change a cached package that a later install outside the sandbox uses (IPI-03 in
  [the IPI suite](../quality-baseline/ipi-suite.md)).
- On macOS, the helper `garuda-reap` (in the npm package) stops processes that leave a command's
  process group. Without it (a source checkout without the Command Line Tools, the standalone
  binary) such a process can outlive the command, inside the sandbox; Garuda warns, and the strict
  profile refuses sandboxed commands.
- The review of what commands change (0.24) comes after the command, not before it. It does not see
  ignored files, submodules or background processes, and "Put the files back" does not undo a commit.
- Staged commands do not stage MCP servers or language servers; a hook that writes asks like a
  command; deletions of ignored files are not shown.
- The jdtls download is checked against the `.sha256` file of the same server, not a pinned hash.
- Editors (`garuda acp`): Garuda's session history is not in the editor (no `session/load`), the
  editor's MCP servers are not started, Garuda reads saved files (not unsaved buffers), most of the terminal's
  own commands are not available (`/undo`, `/redo`, `/diff` and `/compact` are), and an edit is approved as a whole (no hunks).
- Stored keys are in a file (`~/.garuda/credentials`, mode 0600, hidden from the sandbox), not in the
  OS keychain yet: a sandboxed command runs as you and could read a keychain item back, so the
  keychain waits for sandbox rules that block that. Keep the file out of backups and dotfile sync.
- Gemini (0.25): the thinking's text does not come, cache writes are not in the cost, and Garuda's evals
  have not measured it yet.
- Native Windows is not supported; use WSL.
- Evals: the held-out set has 10 tasks, and the dev suites 26 (plus Java and Python). Current models
  pass nearly all of them, so pass rates do not yet tell two agents or two prompts apart; the cost
  per accepted change does. `eval tune` tunes only on the built-in dev suites.
