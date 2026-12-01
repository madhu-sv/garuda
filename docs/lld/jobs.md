# Scheduled jobs (`src/jobs/`, `src/cli/jobCommand.ts`, 0.7)

## Purpose

Build a finished plan later, with nobody at the keyboard: overnight, for example. The user approves once,
when the job is made; the run then asks nothing. The job works on its own branch in its own worktree, so
the user's checkout never changes, and a report says what happened.

## Flow

```mermaid
sequenceDiagram
  participant U as User (chat)
  participant RT as Runtime
  participant J as .garuda/jobs/#lt;id#gt;.json
  participant R as garuda run #lt;id#gt;
  participant W as worktree (garuda/job-#lt;id#gt;)
  U->>RT: plan-mode turn ends (done): lastPlan
  U->>RT: /schedule [HH:MM]
  RT->>RT: base commit, the rules of the permissions block, links
  RT->>U: one question (the rules, the base, the branch)
  RT->>J: job (status scheduled)
  U->>R: garuda run #lt;id#gt; [--at 01:00]
  R->>R: wait until HH:MM (optional)
  R->>W: git worktree add -b garuda/job-#lt;id#gt; #lt;base#gt;, link node_modules …
  R->>R: Runtime in the worktree: job rules, unattended engine, approver "deny"
  R->>R: one turn (the job prompt)
  R->>W: commit (no hooks, no links, no Garuda files)
  R->>J: result, status, #lt;id#gt;.md report, notification
```

## Files

| File | Role |
| --- | --- |
| `jobs/job.ts` | The job format (Zod), `newJobId`, `saveJob` (temp file + rename, 0600), `loadJob` (checks the file and every rule again), `listJobs`, `planPermissions`, `planTitle`. |
| `jobs/create.ts` | `createJob`: the checks, the question, the job file. `Runtime.scheduleJob` calls it. |
| `jobs/worktree.ts` | `jobBase`, `linkCandidates`, `worktreeDir`, `prepareWorktree`, `commitJob`, `jobChanges`. |
| `jobs/git.ts` | `git(executor, cwd, args)` and `hostCommand` (launchctl, osascript): through the Executor (N8), outside the sandbox; git with the user's config but `core.hooksPath=/dev/null`. |
| `jobs/launchd.ts` | The launchd agent (macOS): `agentPlist`, `installAgent`, `removeAgent`, `nextTime`, `defaultAgentEnv`. |
| `jobs/proof.ts` | Proof of work (0.11): `detectTestCommand`, `riskFlags`, `stackOf`, `reviewerSystem`, `reviewPrompt`, `parseReview`, `jobVerdict`. |
| `jobs/night.ts` | The night shift (0.11): `nightQueue`, `processRunner`, `runQueue`, `nightDigest`, `writeDigest`. |
| `jobs/text.ts` | `jobPrompt` (the task for the unattended run) and `jobReport` (Markdown). |
| `cli/jobCommand.ts` | `prepareJob` (load, `--at` wait, worktree, settings, status running) and `finishJob` (commit, result, report, notification), `msUntil`. |

## The job file

`<root>/.garuda/jobs/<id>.json` (id `YYYYMMDD-HHMM-xxxx`). The user may edit it before the run; `loadJob`
checks it again (schema, id, root, rules).

| Field | Meaning |
| --- | --- |
| `title`, `prompt`, `planSession` | The request's first line; the task (request + plan + the rules of an unattended run); the plan's session. |
| `root`, `base`, `branch`, `worktree` | The checkout; the start commit; `garuda/job-<id>`; `~/.garuda/worktrees/<project>-<hash>/<id>`. |
| `model` | The chat's model at scheduling time; `garuda run -m` overrides it. |
| `allow` | Permission rules for this job only, in the settings format. |
| `writeAnywhere` | (P0 2) `true`: the user chose a job with no write scope (the "Yes" choice says it may write anywhere in its worktree). Absent with no scope: an old job. |
| `approved` | (P0 2) `{ at, hash, limits }`: the limits at approval (`allow`, `writeScope`, `writeAnywhere`, `network`, `links`, `test`, `maxSteps`; `jobLimits`) and the SHA-256 of them in that order. `prepareJob` stops a job whose limits differ (`changedLimits` names the fields; a record whose hash does not match its own limits counts as changed), before the worktree changes. `garuda jobs approve <id>` shows the limits and records a new approval. Absent: an old job, which runs with a note. |
| `writeScope` | (0.17, review T6) The paths in the worktree that the job may change: `src/` is a folder, `README.md` one file. `/schedule` proposes it (`proposeWriteScope`: the static prefix of each `edit_file`/`write_file` rule, and the build folders of the marker files) and the question shows it. Entries are relative, not the root, no `..`, not `.git`/`.garuda`, no link (`scopeEntryProblem`, `prepareWriteScope`). Absent: the whole worktree (a job from before 0.17, or a rule with no folder); the run's first lines say so. |
| `onUnapproved` | `deny-and-continue` (the only mode in 0.7). |
| `at`, `maxSteps`, `links` | The time given to `/schedule`; the step limit (100); linked ignored folders. |
| `queue` | In the project's night queue (0.11); `/schedule` sets it. |
| `network` | The network allowlist (0.13) in effect in the chat at `/schedule` (the question shows it). The run uses it, not the project's current list, with no consent question; other hosts are denied and appear in the report's denied calls. Absent: no network. |
| `checks`, `checksBefore` | (P0 3) The checks that decide "ready": `{ id, run, required }`. `/schedule` makes the test command the check `tests` and adds the plan's ```` ```checks ```` block (`planChecks`: one `id: command` per line; an id that ends in `?` is optional). Absent (an old job): the test command alone (`jobChecks`). The other checks run at the base too; `checksBefore` keeps those runs. `checks` is a limit, so it is in the approval hash. |
| `budget` | (P0 4) `{ tokens?, minutes?, costUsd? }`, a limit (in the hash). Tokens become the session's `tokenBudget` (the turn, its subagents and the review). Minutes: a timer from the start of the run stops the turn as Ctrl-C does. Cost: `CostGuard` (`jobs/budget.ts`) wraps the model client and refuses a call whose most (`maxRequestCost`) could pass the limit. At a limit, `finishJob` records `budget: <limit>` as the stop reason and the `change` phase, commits, runs the checks, and the verdict is `saved`. The result keeps `budgetStop`, and `costUnpriced` when the model has no price; the report has a Budget line with what the job used, and says when the cost is a minimum. |
| `reviewModel` | (P0 3) The model that reviews the diff (`Runtime.askModel(…, modelSpec)` through `ModelState.sideModel`, with that model's price). Default: the job's model. A model that cannot be used is a failed review. |
| `test`, `review` | Proof of work (0.11): the test command run before and after (absent: none); the review (default true). |
| `status`, `error`, `startedAt`, `endedAt`, `result` | `scheduled` → `running` → `done`, `stopped` (Ctrl-C) or `failed`. A job never stays `running` with nothing running (0.14.1, review): when `garuda run` stops between `prepareJob` and `finishJob`, a process `exit` handler marks it `failed` (`failJobSync`, with `error`); after each night job process, `settleJob` does the same for a killed one. `links` are single folder names in the root; the result: stop reason, steps, tokens, cost, time, session, commit, files with line counts, denied calls, the agent's last answer. |

## The claim, the phases and recovery (wishlist P0 1)

Designed in [jobs-p0.md](jobs-p0.md#1-a-job-that-survives-a-crash); built as follows.

- `jobs/claim.ts`: `claimJob` makes `.garuda/jobs/<id>.lock` with `open(…, "wx")` (pid, host, start,
  a random token). Of two runners in one tick, one gets `EEXIST`. A claim on this host whose pid is
  gone (`kill(pid, 0)`: `ESRCH`) is stale and taken over once; a claim from another host never is.
  The process releases its claims on `exit` (one listener), and `release` removes only its own
  file (the token). `claimState`: none, held, stale, elsewhere.
- `job.ts`: `phases` (`prepared`, `tests-before`, `change`, `committed`, `checked`, `reported`),
  each `{ name, endedAt, detail? }`, saved by `recordPhase` as it ends. `testsBefore` is saved
  with its phase, and `result` with `change`, so a recovery has the turn's usage and answer.
- `prepareJob`: the claim first. A job that says "running" with a stale claim is interrupted: a
  plain run refuses and names `garuda jobs recover` and `retry`. A new run resets the worktree to
  its branch head and starts a new list of phases.
- `recoverPlan` (pure): `change` recorded → `resume` (no turn; the missing phases run; a
  `committed` record means no second commit). Interrupted during the change → the user picks
  `--keep` (commit what is there; a STOP flag "the change did not finish") or `--again` (reset to the
  branch, keep `prepared` and `tests-before`, run the turn). No `tests-before` → `again`. No phases
  (an old job) → refused, with `retry`.
- `finishJob` takes no outcome in a recovery that skips the turn. Status: `error` → failed,
  `interrupted` → stopped, otherwise done.
- `jobs/control.ts`: `shownStatus` ("running" with no live claim is "interrupted", a word for
  display), `jobStatusText`, `stopJob` (SIGTERM to the claim's pid on this host; the runner turns
  SIGTERM into its Ctrl-C path, so the turn stops and the job records "stopped"), `retryJob` (failed,
  stopped or interrupted → scheduled; phases, result and error cleared; the branch kept).
- `cli/jobsCommand.ts`: `garuda jobs [status|stop|retry] <id>`; `garuda jobs recover <id> [--keep
  | --again]` runs through the job runner. `/jobs` shows the state and the last phase.
- `night.ts`: `settleJob` does not fail a job that another runner holds (it lost the claim race).

## Making a job (`/schedule [HH:MM]`)

- Needs a finished plan: `Runtime.runTurn` keeps the last assistant text of a plan-mode turn that ended
  `done`, with its prompt and session (`lastPlan`).
- `PLAN_NOTE` asks each plan to end with a ```` ```permissions ```` block: one rule per line for what the
  build needs beyond the sandbox (`edit_file(path)`, `write_file(path)`, globs; `bash(command)` for the
  network; `web_fetch(host)`). `planPermissions` keeps the lines that parse; the others are shown as "Not
  rules, left out".
- Refused without an OS sandbox (every command would ask) and without a git repository with a commit.
- The base (`jobBase`): HEAD; with uncommitted changes of tracked files, one plain commit on HEAD that holds
  them (`git stash create`, then `commit-tree` on its tree: the branch history stays linear, and the user's
  stash list and checkout do not change). Untracked files are counted (not Garuda's own) and named in the
  question.
- Links: `node_modules`, `.venv`, `venv` when they exist in the checkout. Since P0 2 each job gets
  its own copy-on-write clone in its worktree (`prepareWorktree`, `cloneFolder`: `cp -cR` on macOS,
  `cp -R --reflink=always` on Linux), and the sandbox may write the clone, so parallel jobs never
  share a cache. Where the file system cannot clone, a symlink to the checkout's folder as before,
  writable and shared, and the run's first lines say so. `git add` leaves out the folders: with an
  exclude pathspec, or none when git ignores the existing folder (`add` fails on a pathspec that
  names an existing ignored folder).
- One question shows the title, model, base, branch, links and the rules; "Yes" writes the file and prints
  `garuda run <id> [--at HH:MM]`.

## Running a job (`garuda run <id> [--at HH:MM] [-m model]`)

1. `prepareJob`: load; refuse `done`; claim the job (P0 1, above); refuse an interrupted job
   unless it is a recovery.
   `--at` waits until the next HH:MM in local time (Ctrl-C cancels; the job stays scheduled).
2. The worktree: `git worktree add -b <branch> <worktree> <base>` (or the existing branch after an earlier
   run); symlinks for the links.
3. Settings: the worktree's `.garuda/settings.json` (its parts that loosen safety only when the user
   pinned them for the main checkout: `gateProjectSettings`, no question), plus the job's rules in
   `allow`, `maxSteps`, the links' real paths as sandbox write paths (tool caches), and the write
   scope (`settings.writeScope`). `prepareWriteScope` refuses a scope entry through a link or outside
   the worktree, and creates missing folder entries (bubblewrap binds only existing paths).
4. The CLI builds the runtime as for `-p`, with root = the worktree, the session store of the checkout (the
   session file stays out of the branch), the approver `AutoApprover("deny")` (consents for project MCP
   servers, hooks, skills, agents and Claude's search all get "no"), no undo snapshots (the branch is the
   safety net), and `unattended` for the engine. Without an OS sandbox the run stops (status `failed`).
5. One turn with the job prompt. The engine allows reads, commands in the sandbox and the job's rules; a
   call that would ask is denied with `JOB_DENIAL` ("not in the approved list … continue without it … list
   it") and recorded. With a write scope, the OS sandbox makes the worktree read-only except the
   scope (`ExecPolicy.writeScope`), and the engine denies an edit outside it even when a rule allows
   it (also recorded); the path as named and the place it reaches through links (for a new file: its
   nearest existing parent) must both be in the scope (`scopeDenial`), and the write tools check it
   again just before they write (`writeScopeDenial`). A job never runs a command outside the sandbox:
   the engine denies `outside_sandbox` before it reads any rule. The job's test command has the same
   scope; `execPolicy` creates missing scope folders again before each command (a clean after the
   tests before the job removes empty ones).
6. `finishJob`: with a write scope, `outsideScope` (`git status --porcelain -z --untracked-files=all`,
   without Garuda's files and the links) first; a change outside the scope fails the job with no
   commit. Then `git add -A` without `.garuda/sessions|index|evals|jobs` and the links, a commit with no
   hooks (`Garuda job <id>: <title>`, plus the stop reason when it did not end `done`), the changed files
   (`diff --name-status` and `--numstat` from the base), the result in the job file, the report in
   `.garuda/jobs/<id>.md`, and a notification (OSC 9 or the bell) when stdout is a terminal.

## launchd (macOS)

`/schedule HH:MM` on macOS asks a second question: "Run the job at 01:00 with launchd?". Only the chat
offers it (`createJob` needs the `launchd` option), so no other caller and no test installs an agent. Yes:

- `~/Library/LaunchAgents/dev.garuda.job.<id>.plist`: `ProgramArguments` =
  `/usr/bin/caffeinate -i <login shell> -lic "cd <root> && exec <node> <garuda script> run <id> --from-launchd"`
  (the single binary has no script). The login shell (`$SHELL` if zsh or bash, else `/bin/zsh`) with `-lic`
  reads `.zprofile` and `.zshrc`, so the API keys and `GARUDA_MODEL` come from the user's setup; no key
  is written to a file. `caffeinate -i` stops idle sleep while the job runs.
- `StartCalendarInterval` with Month, Day, Hour and Minute of the next HH:MM: it fires once. If the Mac
  sleeps then, launchd starts the job at the next wake. `RunAtLoad` false. Output goes to
  `.garuda/jobs/<id>.log`.
- `launchctl bootout` (an earlier agent, errors ignored), then `launchctl bootstrap gui/<uid> <plist>`.
  The job file keeps `launchd: { label, plist, when }`.
- The run removes the agent at its very end, after the report and a macOS notification (`osascript`, the
  text as an argument, never as script text): delete the plist, then `launchctl bootout`, which also ends
  the run's own process. A run from the agent that does not start (done, running, broken file) removes the
  agent too, and so does a manual `garuda run` of a job that has one.
- `/jobs cancel <id>`: removes the agent and sets `stopped`; `garuda run <id>` can still run it.
- Waking the Mac at a set time needs `sudo pmset schedule wake "<date>"`; Garuda never runs sudo.

## The Batch API (0.7)

For a Claude model, `/schedule` asks "Use the Batch API for this job?" (preview: half price, the uneven
wait, the step limit, the switch time). Yes sets `batch: true`, `finishBy: "07:00"` and
`stepLimitMinutes: 20` in the job file (the user may change both). At run time the CLI builds a
`DeadlineClient`: the Batch API until 15 minutes before the next `finishBy`, then the normal API for the rest
of the job; before that, a step that waits more than the step limit is cancelled and runs on the normal
API, and the next step tries the Batch API again. The run prints the switch time with its date, the batch
id of each step and a line per minute of waiting. The result keeps `modelCalls: { batch, normal, slow,
switchedAt? }`, and the report shows them.

Why the step limit: the first measurement waited about 3 minutes per step, but the next day one batch
stayed `in_progress` for more than 6 hours. Only the slow steps pay full price. Costs are exact per
response: batch responses at half the token price.

## Proof of work (`jobs/proof.ts`, 0.11)

- `detectTestCommand(root, profiles)` at `/schedule`: a `test` script in package.json (pnpm, yarn or
  npm by the lock file; not npm's placeholder), else the first profile's `test`, else `node --test` when
  the root or `test/` holds `*.test.{js,mjs,cjs}` files. It goes into the job
  file as `test` (the user may change it) and into the question's preview.
- Before the turn, `testsBefore` (the CLI, after the runtime is built) runs it with `runtime.runCheck`:
  the sandbox and bash's policy, outside the permission engine, 10 minutes at most. Then `git checkout
  -- .` and `git clean -fdq -e /<link>…` (`cleanArgs`) put the worktree back at its base, so test output
  never reaches the commit. The `-e` keeps the links: a symlink is not a folder, so a `node_modules/` line
  in `.gitignore` does not protect it (fixed in 0.12; before, a job's tests after the change could not
  find `vitest`).
- After the commit, `proveJob` (in `finishJob`, not after Ctrl-C) runs the tests again, then
  `riskFlags` (pure): STOP = not `done`, an error, tests fail after, the test command ran no test
  after the job (`noTestsRan`, review 2026-11); look = no test command, test files
  deleted or changed, manifests or lock files, CI/container/`.env` files, more than 20 files or 500 lines,
  denied calls, tests fixed by the job, no file changed.
- The review (`job.review` not false, and a commit): `runtime.askModel(reviewerSystem(stack),
  reviewPrompt(...))`, one request with no tools, outside the conversation. Since the Codex review of
  1370184 it is under the session's token budget: it reserves its whole size plus 8,192 output tokens
  first (no room: a clear error, recorded as `reviewError`), every attempt is metered, and its usage
  goes into the session (`side_usage` record). The role: a principal engineer and a
  domain expert in the stack (`stackOf`: languages of the changed files, then the profiles' labels). The
  input: the job prompt, the files, the test results (the failing output), the flags and `git diff base
  branch` (cut at 60,000 characters). `parseReview` reads `VERDICT: ready | needs a look`; no verdict line
  counts as "needs a look". A failed review is recorded (`reviewError`), never an error of the job,
  and the verdict is "needs a look" (Codex review of 1370184: before, a clean job with a failed review
  said "ready to merge", although nobody reviewed it).
- The verdict (P0 3, `decideVerdict`, pure), in order: a turn that did not end `done` → `saved`
  ("saved on a branch", never "ready"); a required check that failed, timed out or did not run
  (`checkPassed`: the check `tests` must also have run tests), a branch head that is not the commit
  the checks ran on (`checkedCommit`; checked again in a recovery), a STOP flag, a failed or
  negative review, or no review with flags → needs a look; else ready. `open` lists the reasons in
  words; the report shows them under the verdict, with a Checks section (each check before and
  after, on the named commit). `verdictText` gives the words for the report, the digest, the brief,
  `/jobs` and the notification. `jobVerdict` (flags and review only) stays for callers with no
  checks. The result keeps `proof` (verdict, test runs with the last 30 lines, flags, review text
  and cost). The report puts Verdict, Tests, Risk flags and the review first; the notification says
  "ready to merge" or "needs a look".
- The builder's role is in `jobPrompt`: a staff engineer, small focused changes, tests for each change.

## The night shift (`jobs/night.ts`, `cli/nightCommand.ts`, 0.11)

- `/schedule` puts each new job in the queue (`queue: true`; the question says so). `nightQueue(root)`:
  the jobs that are `scheduled`, in the queue and without a launchd agent of their own, oldest first.
- `garuda night [--at HH:MM] [--parallel n]` waits (Ctrl-C cancels), then `runQueue` runs the jobs up to
  `parallel` at a time (default 3, at most 10). Each job is its own process, `garuda run <id>`
  (`processRunner`: the host executor, in the project, with this process's environment so the API keys
  come along, output appended to `.garuda/jobs/<id>.log`, 24 h at most). The worktrees keep the jobs
  apart; each job still does its own proof of work and report, and does not notify.
- At the end the command reloads the job files and writes one digest, `.garuda/jobs/night-<date>.md`
  (`nightDigest`): a row per job (verdict, tests after, files, cost with the review, branch). Costs keep
  their uncertainty (review of 3a9f51b; `jobCost`, `sumCosts`, `formatCost` in `jobs/text.ts`): an
  unknown part makes the cost "unknown", never $0.0000; a minimum part (the run's `costIncomplete`,
  or `proof.reviewCostIncomplete` when a review attempt had no reported usage) makes it
  "≥ $X (incomplete)"; a job that started but has no result makes the total a minimum. Then the
  jobs that need a look with their flags and the review's summary. It sends one notification
  ("N job(s), M ready to merge") when stdout is a terminal.
- `/jobs delete <id>` (`jobs/remove.ts`, `Runtime.deleteJob`): refuses a running job; `jobLeftovers`
  finds the files, the worktree and the branch (merged = an ancestor of HEAD); one question (an unmerged
  branch adds "Yes, but keep the branch"); then the launchd agent, `git worktree remove --force` and
  `prune`, `git branch -D` only when chosen, and the files.
- `/jobs` marks queued jobs ("in the night queue") and verdicts.
- The queue's launchd agent (`launchd.ts`: `AgentSpec`, `nightSpec`, `specPlist`, `installSpec`,
  `removeSpec`, `nightAgentTime`): `/schedule HH:MM` on macOS asks "Start at HH:MM with launchd?" with
  three answers: the whole night queue (the agent `dev.garuda.night.<project>-<hash>` runs `garuda night
  --from-launchd`, log `.garuda/jobs/night.log`; an earlier agent of the project is unloaded and
  replaced), only this job (the 0.7 agent; the job leaves the queue), or no. `garuda night
  --from-launchd` sends a macOS notification (`osascript`, the text as an argument) and removes the
  agent last. `/jobs` shows the agent's time (read from its plist); `/jobs cancel night` removes it.

## The morning brief (`jobs/brief.ts`, UX U7, 0.18.1)

- At a chat start, `morningBrief(root)` lists the jobs that ended (done, stopped, failed) after
  the time in `.garuda/jobs/brief.seen` (with no file: the last day), oldest first, and saves the
  time of this brief. Each line: ✓ or ✗, the title, the verdict, the tests ("tests 120 → 126" from
  `parseTestCount` on the proof's test output, else "tests pass" or "tests fail after the
  change"), the branch; then the total cost (`sumCosts`). It reads job files only, never the
  Markdown digest.

## Safety

- The user approves the list once, with the rules in view; nothing else can be approved later.
- Deny rules, sensitive files and `.git/` writes still win over the job's rules (the engine's order holds).
- The job never touches the user's checkout, index or stash; its commit runs no repository hooks (a cloned
  repo's hook would run outside the sandbox).
- Commands run only in the OS sandbox; there is no host fallback for jobs.

## Later

Measure the Batch API on longer jobs (the hard suite with `--batch on`). Measure how often a step hits the
step limit (`modelCalls.slow` in the job results) before a change of the default.

## Tests

`test/jobs.test.ts`: the permissions block; the unattended engine; `msUntil`; `createJob` (the file, the
question, No, a dirty checkout's base, no git, no sandbox); a whole run in the worktree with a fake model
(an approved edit on the branch, a denied write in the report, links and sessions not committed, the
checkout unchanged, a done job not run again); `/schedule` and `/jobs` in the chat; the launchd plist, the
second question, install and `/jobs cancel` (launchctl recorded, not run).

`test/batch.test.ts`: the batch client (a batch of one, overloaded and expired results, an abort cancels the
batch, half prices); eval tasks at the same time; the `DeadlineClient` (the switch time, an abort is not a
switch, a slow step and the retry at the next step); the batch id, the wait lines and a failed status check.
