# Unattended jobs: the wishlist

Garuda can already do coding work while nobody watches. A scheduled job (`/schedule`,
`garuda run`) or the night shift (`garuda night`) takes an approved plan into its own worktree.
It makes a branch, runs the tests before and after, and writes a review. This document lists what
these unattended jobs need next, most important first.

The first goal: a job must survive a crash, prove its result, and be easy to review. Today a job
that stops in the middle can need a hand edit of its JSON file, and its "ready" verdict is not
tied to the checks that ran.

This comparison covers Garuda [v0.21.1](https://github.com/madhu-sv/garuda/tree/v0.21.1),
OpenCode V2, and Codex (CLI, desktop and platform), as their documents were on 26 November 2026.

## How the three compare

| Area | Garuda | OpenCode | Codex |
| --- | --- | --- | --- |
| Interactive coding | Plan and build modes, terminal chat, ACP for editors, a code index, LSP errors (off by default), session resume and replay. [Chat guide](guide/chat.md), [LSP design](lld/lsp.md) | Build and plan agents, your own agents, terminal and ACP, a shared background service. [Agents](https://opencode.ai/docs/agents/), [CLI](https://opencode.ai/docs/cli/commands) | Interactive coding, Goals that last across sessions, and hand-off between worktrees on the desktop. [Goals](https://developers.openai.com/cookbook/examples/codex/using_goals_in_codex), [Worktrees](https://learn.chatgpt.com/docs/environments/git-worktrees) |
| Permissions | OS sandbox, strict profile, team policy, audit log, staged commands, and a write scope per job. A job needs the sandbox. Its write scope is optional: without one, its commands may write anywhere in the worktree. [Safety guide](guide/safety.md), [Jobs guide](guide/jobs.md) | Allow, ask and deny rules per action and resource, set per agent. In V2, access outside the project is allowed unless a rule narrows it. [Permissions (V2)](https://opencode.ai/v2/docs/permissions/) | Sandbox and approvals are set apart, with a workspace-write mode and an automatic review of some approvals. [Approvals and security](https://learn.chatgpt.com/docs/agent-approvals-security) |
| Without a person | One-shot JSON and streaming JSON, approved background jobs, a night queue that runs jobs in parallel, and a morning brief. Jobs are run from the CLI and kept in files. [CLI](../src/cli/index.ts), [Jobs guide](guide/jobs.md) | `opencode run` for one task or CI, and a server with an API. [CLI](https://opencode.ai/docs/cli/commands), [Service](https://opencode.ai/docs/troubleshooting/) | `codex exec` with JSON events, a structured final answer, and resume. An SDK and an app server for programs. Scheduled tasks on the desktop run in background worktrees. [Non-interactive mode](https://learn.chatgpt.com/docs/non-interactive-mode), [Platform](https://developers.openai.com/blog/codex-as-a-platform), [Worktrees](https://learn.chatgpt.com/docs/environments/git-worktrees) |
| Recovery and review | In the chat: a snapshot per turn, undo and redo, rewind and fork. A job gives a branch, test runs before and after, risk flags, and a review by the same model in a second role. A job that stopped while "running" must be reset by a hand edit of its JSON. [Chat guide](guide/chat.md), [Job runner](../src/cli/jobCommand.ts), [Proof](../src/jobs/proof.ts) | A snapshot per step undoes recent messages and file changes together. [Snapshots](https://opencode.ai/docs/snapshots) | Desktop hand-off moves the chat and the code between checkouts. Code review can follow the repository's own rules. [Worktrees](https://learn.chatgpt.com/docs/environments/git-worktrees), [Review rules](https://developers.openai.com/blog/custom-code-review-rules-for-codex) |

## P0: a job you can trust

Ship these four as one milestone.

1. **A job that survives a crash.** *Built (unreleased): [design](lld/jobs-p0.md), [as built](lld/jobs.md#the-claim-the-phases-and-recovery-wishlist-p0-1).* One runner claims a job, and the claim is atomic. The job
   records each phase when it ends: preparation, the first test run, the change, the checks, the
   report. The CLI shows a job's status and can stop, retry and recover it. It reuses the
   worktree, the job file and the session journal that exist today.
   *Done when:* two runners that start at once get one job between them. A job stopped during the
   change, or after its commit, keeps its worktree and shows its last finished phase. You can
   recover it without a hand edit of its JSON and without a second commit.
   [Job runner](../src/cli/jobCommand.ts), [Job state](../src/jobs/job.ts)
2. **A job's limits, approved with the job.** *Built (unreleased): [design](lld/jobs-p0.md#2-a-jobs-limits-approved-with-the-job), [as built](lld/jobs.md#the-job-file).* The job records the paths it may write, the hosts
   it may reach and the tools it may use. Writes to the whole worktree need an explicit choice.
   Shared dependency folders are read-only, or the job gets its own cache where a build must
   write. The change and the checks run under the same approved limits.
   *Done when:* a job with a narrow write scope still builds. Jobs that run in parallel write to
   separate caches. A job whose limits changed since approval stops, and says why and what to do.
   [Jobs guide](guide/jobs.md), [Job runner](../src/cli/jobCommand.ts)
3. **A "ready" verdict that the checks decide.** *Built (unreleased): [design](lld/jobs-p0.md#3-a-ready-verdict-that-the-checks-decide), [as built](lld/jobs.md#proof-of-work-jobsproofts-011).* The approved plan records the outcome the user
   asked for and the checks that must pass. The test runs before and after stay, and so does the
   review. A required check that fails, or did not run, stops a "ready" verdict. "Saved on a
   branch" and "ready to merge" are two different results, and the report names the commit that
   the checks ran on. The review may use another model than the change, and the report names it:
   in the [picocli benchmark](quality-baseline/repo-bench-picocli.md), a judge from another vendor
   was stricter than the person who checked it, who agreed with 80% of its verdicts.
   *Done when:* a stopped run, a required check that failed or was skipped, or a diff that changed
   after the checks cannot give "ready". The report names the check or condition that is still
   open. [Jobs guide](guide/jobs.md), [Proof](../src/jobs/proof.ts)
4. **A budget for the whole job.** *Built (unreleased): [design](lld/jobs-p0.md#4-a-budget-for-the-whole-job), [as built](lld/jobs.md#the-job-file).* The shared token budget covers one turn today. Extend it to
   the whole job: subagents, retries and the review. Add limits on time and cost. Record usage
   that could not be measured. At the limit, save the work so far.
   *Done when:* a job that hits its budget gives a partial result that you can review, with the
   reason it stopped and its usage, and the usage it could not measure.
   [Shared budget](lld/bounded-changes.md), [Job result](../src/jobs/job.ts)

## P1: daily work and hand-off

5. **A job interface for CI, with a version.** Extend the streaming JSON with job events and a
   final result: the outcome, the checks, the commit, the stop reason and the files the job made.
   Give success, blocked, failed and stopped their own exit codes.
   *Done when:* a CI step can follow a job by its ID and decide the next step from the JSON and
   the exit code. [CLI](../src/cli/index.ts), [Codex structured output](https://learn.chatgpt.com/docs/non-interactive-mode)
6. **Review and continue a job from the morning brief.** Open the diff that was reviewed. Show
   each finding with its file and line, and the logs of the checks. Continue the job's own session
   in its worktree.
   *Done when:* you can open a finding, fix it with the job's context, and run the checks again.
   Local changes in your checkout stay as they are.
   [Morning brief](guide/jobs.md#the-morning-brief-0181), [Codex hand-off](https://learn.chatgpt.com/docs/environments/git-worktrees)
7. **Errors and failing tests back to the agent.** LSP errors in changed files already reach the
   agent with `--lsp on`. It is off by default, because in the A/B run on the `hard` suite the
   model made no type errors for it to catch ([Tools guide](guide/tools.md)). Next: feed back the
   failures of the targeted tests too, mark errors that were there before the change, and use a
   text search where no language server runs.
   *Done when:* on TypeScript, Python and Java tasks (the `hard` suite and a repo suite such as
   picocli), runs leave fewer errors or need fewer attempts, on the same model and budget.
8. **A comparison at each release.** The
   [picocli benchmark](quality-baseline/repo-bench-picocli.md) is the first one: 10 real bug fixes,
   Garuda against Claude Code on the same model, with tests, a blind review of the patches, cost
   and intervals. Repeat it at each release on fixed revisions. Add held-out tasks for search,
   changes across files, failing tests and interrupted work. `--agent` runs only Claude Code today:
   an adapter for Codex and one for OpenCode come first. Match the model and budget where all
   three allow it, and label runs with each product's defaults apart. Count recovery after an
   interruption, and failed checks, as results of their own.
   *Done when:* the report for a release gives per-task results, and tells a change in Garuda from
   a change in the provider. [Eval guide](guide/evals.md), [Evaluation plan](quality-baseline/evaluations/evaluation-plan.json)

## P2: after the job lifecycle is stable

9. **Specialists in parallel, each with its own files.** Run read-only exploration in parallel
   first. A specialist that writes gets its own worktree, or a write scope that no other one
   shares. The parent shows conflicts before it joins the changes, and its budget decides how
   many specialists start. [Agents](lld/agents.md), [OpenCode agents](https://opencode.ai/docs/agents/)
10. **Runners on other machines.** A setup that gives the same result each time, and a runner
    interface for Linux schedulers and self-hosted CI. The same job limits, lifecycle, checks and
    files on every runner. [Jobs guide](guide/jobs.md), [Codex worktree environments](https://learn.chatgpt.com/docs/environments/git-worktrees)

After the P0 milestone, use the evals to interrupt jobs and fail their checks on purpose. Build
the CI interface and the hand-off on the job record that P0 makes.

## Evidence

Garuda's source and guides were read for this list, and 67 tests on jobs, the night queue, proof
of work, agents, undo and the agent loop passed. The other two tools' features come from their
own documents. The quality, speed and cost of Garuda against Claude Code come from the
[picocli benchmark](quality-baseline/repo-bench-picocli.md). No such numbers exist yet for Codex or
OpenCode.
