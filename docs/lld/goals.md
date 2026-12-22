# Goals and SuperAgent mode: design

Status: designed (2026-12-01); the user's decisions of 2026-12-02 and 2026-12-08 are in
[Decisions](#decisions). Step 1 is built ([as built](#as-built-step-1)); the rest is not. The jobs
it builds on (the wishlist's P0) are built (0.23.0).

**SuperAgent mode is the unsupervised run** (decision 5): from approved goal files to tested code
on a branch, ready for review, with no person present. Writing the goal files is a support role:
the goals interview (`garuda goals new`, `/goals`).

## The problem

Garuda can already work while nobody watches. Plan mode makes a plan, `/schedule` turns it into a
job, and `garuda run` or the night shift builds it on its own branch, runs the tests before and
after, and writes a review ([jobs](jobs.md)). Three things limit what a job can do alone:

- **The input is a plan, not a goal.** A plan says what to do. It does not say when the work is
  done, what must not break, or which checks prove both. The job's verdict comes from the review's
  opinion and the test command, not from checks that the user approved.
- **One turn, then stop.** A job runs one turn. When a check fails, the job ends with "needs a
  look". It does not read the failure and try again.
- **The right instructions are luck.** The model loads skills by their descriptions. Nobody checks
  that a job has the skills its work needs, and the review cannot see which ones it used.

The [picocli benchmark](../quality-baseline/repo-bench-picocli.md) shows why the first point
matters most. Both agents passed the tests in about 80% of runs, but one passing patch in four was
wrong. Each wrong patch fixed the case in the test and broke something the test did not check:
state that survives between calls, existing data, identity, or ownership. More work without a
person makes more of these patches. A run without a person is only useful when its goal says what
must not break, and its checks prove it.

## Goals and non-goals

**Goals.**

- The goals interview helps the user turn a request into a goal that is ready to run: a
  checkable outcome, what must not break, the limits, and the skills to use.
- A readiness check decides when a goal is ready. Nothing runs from a goal that is not ready.
- SuperAgent mode runs an approved goal with no person present, which is the point of this
  design. It works in rounds until the goal's checks pass or a limit stops it, and it gives a
  branch with tested code and the evidence for review.
- The result can be measured: the patches a reviewer would merge unchanged, and the review time
  for each.

**Non-goals.**

- **No merge, no push to the default branch, no deploy.** A person approves what ships. A goal run
  ends at a branch, and at a draft pull request only when the user turns that on.
- No questions during a run. A run that needs a decision stops and asks in its report.
- No goals across repositories, and no goal that changes Garuda's own settings.

## What exists, and what is new

| Part | Today | This design |
| --- | --- | --- |
| Plan mode | Reads and plans, changes no files; at the end, asks whether to build. | Unchanged. The goals interview (goals mode) is a mode of its own, built on plan mode's rules. |
| `/schedule`, the job file | A plan, rules, write scope, network list, test command, review. | A job can point at an approved goal; the goal's limits become the job's limits. |
| `garuda run`, the night shift | One turn in a worktree; tests before and after; a review; a verdict. | A goal run: rounds until the required checks pass, with a budget for the whole run. |
| Skills | The model loads any skill by its description. | A goal names its skills and pins their text; the run sees only those. |
| Proof of work | Risk flags and a review decide "ready" or "needs a look". | The goal's required checks decide "ready" first (wishlist P0 3). |

SuperAgent mode needs the [wishlist's](../agent-wishlist.md) P0 milestone first: a job that
survives a crash, limits approved with the job, a verdict that the checks decide, and a budget for
the whole job. This design builds on that milestone and does not repeat it.

## The flow

```mermaid
sequenceDiagram
  participant U as User
  participant P as Goals mode
  participant G as goals/#lt;use-case#gt;_goals.md
  participant R as garuda superagent #lt;use-case#gt;
  participant B as Branch garuda/goal-#lt;use-case#gt;
  U->>P: garuda goals new, a request ("add CSV export")
  P->>P: read the code, draft the goal
  P->>U: one question at a time, until the readiness check passes
  P->>G: goal file
  U->>G: approve (the hash goes into .garuda, not into the file)
  U->>R: garuda superagent: now, at a time, or in the night queue
  R->>B: worktree, rounds: change, checks, feedback
  R->>B: commit, report with the evidence
  R->>U: notification: ready, needs a look, or blocked (with the question)
  U->>B: review, then merge by hand or open the pull request
```

## The goal files

Goals live in a `goals/` folder at the project's root, in git with the code, so you can review and
change a goal like code, and a branch can carry its own goals:

```
goals/
  goals.md               the global goal: what holds for every use case
  csv-export_goals.md    one use case: one goal, one branch
  auth-retry_goals.md
```

- **`goals.md`, the global goal.** The project's outcome, what must not break anywhere, the shared
  limits and checks, and the order of the use cases. It never runs by itself. It is optional.
- **`<use-case>_goals.md`, a use case.** One checkable goal: its outcome, examples, risks, checks,
  skills and budget. The use case's name is the part before `_goals.md` (`csv-export`): a–z, 0–9
  and hyphens. It is complete on its own, so it can go to a subagent on its own branch.
- **What a use case takes from the global goal.** Its checks and risks add to the global ones.
  For a limit that both set (write scope, network, budget), the narrower one wins: a use case can
  tighten a global limit, never loosen it. The readiness check reads the two files together.
- **No run state in the files.** A goal file holds what you want, not what happened: no status, no
  approval, no results. So a run makes no change to the files in git. A run's state is a job in
  `.garuda/jobs/`, and an approval is in `.garuda/goals/approved.json` (local, out of git): the
  path, the SHA-256 of the use-case file and of `goals.md`, and the time. A change to either file
  removes the approval.

A use-case file is Markdown with a TOML front matter between `+++` lines, so a person can read and
edit it, and a parser can check it. (The first draft used YAML. Garuda already reads TOML with
smol-toml, so TOML needs no new dependency for lists of tables. A skill's hash is pinned at
approval, in `.garuda/`, not in the file.)

```markdown
+++
title = "CSV export for the orders report"
write_scope = ["src/reports/", "test/reports/"]
network = ["registry.npmjs.org"]
budget = { minutes = 60, cost_usd = 3.00, rounds = 6 }

[[skills]]
name = "csv-conventions"
reason = "The team's rules for quoting and dates in CSV files."

[[checks]]
id = "unit"
run = "npm test -- test/reports"

[[checks]]
id = "types"
run = "npx tsc --noEmit -p ."
+++

## Outcome
`GET /reports/orders.csv` returns the same rows as the JSON report, one per order, with a header.

## Examples
- 2 orders, one with a comma in the customer name → 3 lines; the name in double quotes.

## What must not break
- Existing data: the JSON report stays the same. Check: `unit` (the existing JSON tests).
- State between calls: two exports in a row give the same file. Check: a new test in `unit`.

## Limits
- Do not change the public types in `src/api/`.

## Open questions
(none)
```

Rules for the file:

- **Every risk has a check, or says that none exists.** "No check: the export has no rate limit
  to test" is allowed, and the report repeats it. An empty "What must not break" is not allowed;
  "None: the change adds a file and changes nothing else" is.
- **Checks are commands.** They run in the sandbox under the goal's limits. A check may name a
  test that does not exist yet: the run must write it, and the report shows that test's diff
  first, so the reviewer reads the check before the code.
- **The goal's limits are the job's limits.** `write_scope`, `network`, `checks` and `budget` map
  one to one to the job file's `writeScope`, `network`, `checks` and `budget` (all built in P0), so
  a goal run uses the job's approval hash, checks and verdict as they are.

## The readiness check

The readiness check has two parts. A program checks what a program can check. The model, in an
interview, asks the user for the rest.

**The program (`goals/ready.ts`, pure).** A goal is ready only when all of these hold:

1. The outcome, at least one example and "What must not break" are not empty.
2. Each risk names a check by its `id`, or says "No check" with a reason.
3. At least one check is required. Each `run` is one command, with no `cd` out of the worktree.
4. Each skill exists. (Its SHA-256 is pinned at approval; see [Skills in a goal](#skills-in-a-goal).)
5. `write_scope` and `network` pass the job's own checks (`scopeEntryProblem`, the host rules).
6. "Open questions" is empty.
7. The budget has all three limits.

The program gives a list of problems. The goals interview shows the list and keeps asking until it is empty.

**The interview (a built-in skill, `goal-ready`).** It ships in the Agent Skills format, so other
agents can use it, and loads in goals mode. It gives the model the goal, the reason and the end,
and only the boundaries that protect the user; it does not script the questions (see
[Harness guidance](#harness-guidance-2026-12-09)):

- **The goal:** goal files that `garuda goals` finds ready, for this request.
- **The reason:** SuperAgent mode runs the goal with no person present. What the file leaves open,
  nobody can answer during the run. The four kinds of risk say where a missed risk costs most.
- **The end:** the readiness check finds no problems. Not a number of questions.
- **The boundaries:** one question per answer, with a proposed answer that `y` accepts (the user's
  time); do not ask what the repository answers; never write code, never schedule, never say
  that a goal is approved or running.

The model decides the order of the questions, and when to split a request into several use cases.

The skill is written for Garuda. It does not copy any other skill.

## Skills in a goal

- **The choice.** In goals mode, the model reads the names and descriptions of the skills it can
  load and proposes a list, with one reason for each. The user adds or removes skills before
  approval. Goals mode also names gaps: "No skill covers PHP tests; the run works without one."
- **The pin.** The approval records each skill's SHA-256 in `.garuda/goals/approved.json`, not
  in the goal file. At approval, project skills get their trust
  question once (a job's approver denies every question, so the run cannot ask). A skill whose
  file changed after approval stops the run before it starts, and the report says which one.
- **The run sees only those skills.** The skill tool's list is the goal's list, so the review and
  the report can name every instruction the agent had.

## SuperAgent mode: the goal run (`garuda superagent <use-case>`)

A SuperAgent run is a job with a goal, run with no person present. It uses the job's worktree, branch, sandbox, limits, test runs and
review, plus rounds:

1. **Before.** Load the goal and `goals.md`; refuse a goal that is not approved, or whose files
   changed since approval. Run the required checks once at the base and record the results.
   A required check that fails at the base stops the run here, as blocked, before any model
   call: "Check `unit` fails on the base. Fix it first, or make the fix part of the goal." A run
   that starts red cannot show that its own change made it green. See [Papercuts](#papercuts).
2. **Tests first (decision 3).** The first round writes a test for each risk under "What must not
   break" that names a new test, and nothing else. The run then checks that each new test fails
   on the code as it is, or passes where the risk is about behaviour that must stay the same. A new
   test that passes where it should fail checks nothing: the run asks the model to fix it once,
   then goes on and the report flags it. The report shows these tests first.
3. **A round.** One turn with the goal as the task and the last round's failures as input. Then
   run every check. A check that fails runs once more on the same tree; if it passes then, the
   report marks it flaky and its failure does not go to the next round. Record each round: the
   diff stat, the checks, the cost.
4. **The end.** The run ends on the first of these:
   - **Done:** every required check passed in the last round.
   - **Budget:** minutes, cost or rounds ran out. The work so far stays on the branch.
   - **No progress:** two rounds in a row with the same failing checks and no new change.
   - **Blocked:** the agent needs a decision. It ends the round with a question in a set format,
     and the report shows it first.
5. **After.** The commit, the checks once more on that commit, the review, and the verdict.

**What the model sees in a run** (see [Harness guidance](#harness-guidance-2026-12-09)):

- **The goal, the reason and the end,** from the goal file: the outcome, the risks and the
  required checks. No fixed steps beyond the rounds above.
- **Its resources.** Each round starts with a `<garuda_note>`: the round (3 of 6), the minutes,
  tokens and cost used and left, and the steps left in this round. The note says to use the
  resources for a complete, tested change, and to stop early only when the goal is done or
  blocked. The note is in a message, so the system prompt and the tool list stay fixed (N2). The
  budget's hard limits stay as backstops.
- **The effort.** A goal can set `effort` (`low` … `max`); the run passes it to the model's
  thinking setting. The default is the session's. More effort comes from this setting, never from
  "be careful" text in the prompt.
- **The failures, as they are.** A failed check's output goes back as the next round's input,
  cut to its last lines with the command and exit code. No other review between rounds.
- **A way to report a problem.** A run's tool list includes `report_problem(kind, detail, path?)`,
  one general tool for all three kinds: `papercut` (a small fault in the project, outside the
  goal), `environment` (a missing file, a broken credential, a check that cannot run in the
  sandbox) and `garuda` (a tool that fails without an error, a wrong result from Garuda itself).
  The run goes on unless the model also ends the round as blocked. See [Papercuts](#papercuts). A job's tool list is fixed when the job starts, so this tool does not change
  the prompt cache of any session.

`garuda superagent all` runs the use cases in the order that `goals.md` gives, one at a time, each
on its own branch; a use case that ends "needs a look" or "saved" stops the ones after it. Running
use cases in parallel, each in its own worktree, is the wishlist's P2 item 9, and comes later.

**The verdict.** "Ready" needs all of: every required check passed on the final commit, no STOP
flag, and a review that says "ready". Anything else is "needs a look" or "saved on a branch"
(the job verdicts of P0 3), or "blocked" with the question. The report
names the check or condition that is still open.

## Papercuts

A run meets small faults that are not its goal. It notes them and does not fix them, unless the
goal needs the fix. The reviewer must be able to trust that every changed line serves the goal;
drive-by fixes make the diff larger, mix two kinds of change, and can cross the write scope.

| What the run meets | What the run does |
|---|---|
| A fault outside the goal (a typo, a lint warning, dead code, an old dependency) | Changes nothing. `report_problem` with `papercut`; the report lists it under "Noticed, not changed", with the path and line. |
| A fault in the way of the goal (a broken test helper, a missing type) | Fixes only what the goal needs, inside the write scope. The report lists it under "Changed to reach the goal", with the reason. Outside the write scope, the run ends as blocked and asks. |
| A required check that fails at the base | Stops before round 1, as blocked (step 1 of the run). |
| A flaky check (fails, then passes on the same tree) | One rerun; the report marks it flaky; the round's failures leave it out. |
| A fault of Garuda itself, or of the machine | `report_problem` with `garuda` or `environment`. |

- **The rule in the run's task text** is one line with its reason, not a list: "Change only what
  the goal needs, so the reviewer can trust every line; report other faults with
  `report_problem`."
- **The review checks it.** The final review names any changed hunk that serves no part of the
  goal. Such a hunk makes the verdict "needs a look".
- **After the run.** When the report lists papercuts, it ends with an offer: "Make a goal of the
  4 papercuts?" Yes opens the goals interview with the list as the request. The fixes then get
  their own branch, their own checks and their own review. Nothing is fixed without you.
- **Garuda's own faults, across runs.** Each `garuda` and `environment` report also goes into
  `.garuda/problems.jsonl` (the job id, the kind, the detail, the time). `garuda jobs problems`
  lists them, newest first, with a count for each kind of detail. Every unattended run then also
  tests Garuda.

## The report and the pull request

The report is the job's report, with the goal's evidence first:

1. The verdict and the open items.
2. The goal: the outcome and "What must not break", as approved.
3. The new and changed tests, as a diff, before the code.
4. Each risk with its check and result, and each risk with no check.
5. The checks per round (flaky ones marked), the cost, the time, the skills used, and the denied
   calls.
6. "Changed to reach the goal" and "Noticed, not changed" (the papercuts), and the reported
   problems.
7. The review.

With `"goals": { "pullRequest": "draft" }` in the settings, the run pushes the goal's own branch
and opens a draft pull request with this report as its description (`gh pr create --draft`).
Without it, the run pushes nothing and leaves the branch. The run never merges, and never pushes
to the default branch.

## Safety

- Everything in [jobs](jobs.md#safety) holds: the OS sandbox, the write scope, no command outside
  the sandbox, the approver that denies, no hooks in commits.
- Goal files are in git, so a clone or a pull can bring one. Every goal needs your approval in this
  checkout, like a project skill: the approval records the files' hashes in `.garuda/`, never in
  the files.
- Checks run in the sandbox under the goal's limits, so a check cannot do what the agent cannot.
- A pull request needs `gh` and the user's login. The run calls git and `gh` outside the sandbox,
  as host commands, with only a push of the goal's branch and `pr create --draft`.

## The measurement

The question: does a goal from the goals interview, run in SuperAgent mode, give more patches that a reviewer merges unchanged, for
less review time, than the same task as one line?

- **Tasks.** The held-out set (10 tasks), which no prompt or skill in this design may be tuned on,
  and 10 picocli bug fixes outside the 10 in the benchmark.
- **Arms.** A: the task as one line, run as a job today. B: the same task through the goals interview to an
  approved goal, run in SuperAgent mode. Same model, same budget, 3 runs each.
- **Measures.** Accepted unchanged (the main one), accepted after edits, rejected, review minutes
  per patch (a person at the terminal only), cost per accepted patch, and the time the user spent
  in goals mode. Paired intervals, as in the picocli benchmark.
- **Honest limits.** The person who answers the interview also reviews the patches. The review is
  blind to the arm, but the reviewer wrote the goals. A second reviewer makes it stronger.

## Harness guidance (2026-12-09)

From [Unhobbling agent harnesses](https://claude.dev/blog/unhobbling-agent-harnesses/) (claude.dev
blog). Its rule: give the goal, the reason and the end; show the real resources; keep structure
only where it enforces a boundary or where an eval shows that it helps. What this design takes:

| Advice | In this design |
|---|---|
| Check finished work against clear criteria; send specific failures back; limit retries. | The rounds and the required checks (already so). |
| No review on every step. | One review, at the end (already so). |
| Show the real time and token limits. | The round note with the budget used and left. |
| Effort through the `effort` setting, not boosters. | The goal's `effort`. Garuda's prompt has no boosters (checked). |
| Goal, reason and end, not a script. | The `goal-ready` skill, rewritten in that form. |
| A tool to report problems in unattended runs. | `report_problem` in SuperAgent runs. |
| Narrow tools only where they enforce a boundary. | `read_file`, `grep`, `glob` run with no approval, `bash` runs in the sandbox: kept. |
| Delegation when it helps, not by role. | An eval with and without `delegate_expert` (the language experts). |
| Remove old rules; measure before and after. | `eval tune` in reverse: drop one rule of `WORK_IN_FEW_STEPS` at a time on the held-out set, keep each drop that loses no score. |

Not taken now: shared-database coordination of many agents (`superagent all` runs in order), and
one prompt for all models (Garuda also runs weaker models; a prompt profile per model tier,
chosen at the start of a session, stays possible under N2 if the evals ask for it).

## Starting SuperAgent mode

- `garuda superagent <use-case>` runs one goal; `garuda superagent all` runs them in the global
  order. In the chat, `/superagent <use-case>` starts the same run as a job and says how to follow
  it (`garuda jobs status <id>`); the chat stays free.
- **No goals yet.** When `goals/` has no use case, SuperAgent mode asks: "There are no goals in
  goals/. Write one now with the goals interview?" Yes starts `garuda goals new` (in the chat:
  goals mode) with your request, if you gave one.
- **A goal that is not ready.** It lists the problems, as `garuda goals <use-case>` does, and asks
  whether to open the interview on that goal to fix them.
- **Approval.** The first run of a goal shows its limits (from the goal and `goals.md`) and asks
  once, as `/schedule` does; the approval pins the files' hashes. A changed file asks again. With
  the approval, the run needs no one: it asks nothing and denies what its limits do not allow.
- **A git repository with a commit** is needed, as for any job. In a folder with none, SuperAgent
  mode says so and offers to make the first commit, with your OK, after it shows what goes in.

## The goals interview (`garuda goals new`, goals mode)

The support role: it writes goal files that are ready for SuperAgent mode. It is plan mode with
one exception, and an interview.

- **Start.** `garuda goals new [request]`, or `/goals [request]` in the chat. `AgentMode` gets a
  third value, `"goals"`; the footer shows `GOALS` and the input line `goals ›`. `/build` and
  `/plan` leave it. Shift+Tab keeps its two states, build and plan.
- **Permissions.** Plan mode's rules, with one exception: `edit_file` and `write_file` may change
  `goals/goals.md` and `goals/<use-case>_goals.md`, and each change asks you, with the diff. Every
  other write is denied with no question. Commands run read-only in the sandbox.
- **The skill.** Garuda's own, written new, in `skills/goal-ready/SKILL.md` (Agent Skills format,
  in the npm package, for other agents too). Each turn's note carries it: the goal, the reason, the
  end and the boundaries [above](#the-readiness-check), with no fixed order of questions. A write
  of a goal file comes back with the readiness check, so the model writes early and stops when the
  check finds no problems.
- **The readiness check after each write** comes back with the write's result (through the hook
  that LSP diagnostics use), not as a tool of its own: a tool in one mode only would change the
  tool list between turns, and so the prompt cache.
- **The end.** When a goal that the turn wrote is ready, Garuda asks: "Run it with SuperAgent
  mode now?" Yes starts `garuda superagent <use-case>` as a job. Until SuperAgent runs exist
  (step 3), the interview ends with the ready files and `garuda goals`.
- **A new project** (no code; step 5). There is nothing to read, so it asks more: what the
  product does and for whom, the stack, how it is tested, what is out of scope. It writes
  `goals.md`, a first `skeleton_goals.md` (a project that builds, with one test that passes, whose
  checks are the build and test commands), and the next use cases in order. With your OK, it runs
  `git init` and commits `goals/` as the first commit.

## One core for every front end (the desktop app)

Garuda will have a desktop app, built and published as a product of its own, next to the terminal
and the editors (ACP). It must reuse the interactions and the decisions, not copy them. So the core
decides, and a front end only shows the question and returns the answer. This design and every
later one follow that rule; the desktop app gets its own design ([desktop.md](desktop.md)).

**The front-end contract.** Every front end (terminal, ACP, desktop) uses the same four parts, and
nothing else:

| Part | Direction | Today |
|---|---|---|
| `Runtime` | front end → core: send a prompt, change mode or model, stop | Exists; the terminal and ACP both use it. |
| `AgentEvent` | core → front end: text, tool calls, results, usage | Exists (`src/loop/events.ts`). |
| `Asker` | core → front end → core: an offer and its answer | New. `Approver` covers tool approvals today. |
| Command results | front end → core → front end: a slash command and its result as data | New. The chat's built-in commands render text in `src/cli/chat/commands.ts` today. |

- **Decisions are core functions.** What to ask, when, the choices, the default and what each
  answer does live outside the front ends. For example, `superagentStart(project)` returns one
  of: `run`, `offer-interview` (no goals), `not-ready` (with the problems), `needs-approval` (with
  the limits), `needs-git`. It is a pure function with tests.
- **One question type: the offer.** `Offer {id, title, question, preview, choices: {id, label}[],
  default}`, and `Asker.choose(offer, signal)` returns the chosen id. The core builds every offer
  (the interview's "Run it with SuperAgent mode now?", the no-goals offer, the limits approval,
  the first commit). The terminal shows it with the approval prompt, ACP sends it as
  `session/request_permission` with the choices as options, and the desktop app shows it in its
  own UI.
- **Commands return data.** A built-in command (`/jobs`, `/schedule`, `/diff`, `/sessions`,
  `/audit`) returns a typed result, and each front end formats it. The terminal's text stays the
  same. They move one at a time, when a step touches them; the goals and SuperAgent commands are
  data from the start.
- **Plan mode's "Build this plan?" moves too.** `planHandoff` is in `src/cli/chat/plan.ts` today,
  so the ACP server never asks it. It moves to the core as an offer, in step 2.
- **Run state through the core.** Jobs and goals already have core modules (`src/jobs/control.ts`,
  `src/goals/`). A front end reads job status and the goals' readiness through them, never by
  reading `.garuda/` files itself. The desktop app can then show jobs, goals and SuperAgent runs
  as screens of their own.
- **How the desktop app reaches the core** is the desktop design's decision: in the same process
  (Electron's main process imports the core) or as a separate Garuda process (for example Tauri
  with Garuda as a sidecar, over ACP with `_garuda/` extension methods or a protocol of Garuda's
  own). The contract above works for both, so this choice does not block the work here.
- **A rule and a test.** Architecture rule 8: the front ends (`src/cli/`, `src/acp/`, and later
  the desktop app) build no offer and decide nothing; they render offers and results and return
  the answer. A test fails if `src/cli/` or `src/acp/` constructs an `Offer`.

## As built (step 1)

- `src/goals/goalFile.ts`: `loadGoalFiles` reads `goals/goals.md` and each `<use-case>_goals.md`
  (a name of a–z, 0–9 and hyphens; other `.md` files are listed as not goals). `parseGoalFile`
  reads the TOML front matter (`smol-toml`, a strict Zod schema: `title`, `write_scope`, `network`,
  `budget { minutes, cost_usd, rounds }`, `checks [{ id, run, required? }]`, `skills [{ name,
  reason }]`, and `order` in `goals.md` only) and the `##` sections. YAML front matter is a problem
  with the reason; it never throws.
- `src/goals/ready.ts`: `readyCheck(useCase, global, skillNames?)` merges the two files (checks by
  id, the same id with another command is a problem; write scope and network: the use case may
  only narrow the global one, and a wider one stays global; budget: the smaller of each) and checks
  the seven rules. `parseRisks` reads "What must not break": a bullet names ``Check: `id` `` or says
  `No check: …`, or the section is `None: …`. `checkCommandProblem`: one line, no `cd` to `/`, `~`
  or `..`. `globalProblems`: `order` names use cases that exist, each once.
- `garuda goals [use-case]` (`cli/goalsCommand.ts`) lists the use cases with "ready" or their
  problems, and exits with 1 while any has one. It loads the skills to check rule 4.
- Tests: `test/goals.test.ts`.

## Decisions

The user's decisions of 2026-12-02:

1. **For one developer first:** the user, on their own repositories. No approvals by more than one
   person; the draft pull request stays optional.
2. **Goal files in a `goals/` folder:** small `<use-case>_goals.md` files that can go to subagents,
   and an optional global `goals.md`. In git with the code (the design's choice: the user named a
   visible folder; add `goals/` to `.gitignore` to keep goals local).
3. **Tests first, yes:** the first round writes the tests for the risks and checks that they fail
   where they should, before the code changes.
4. **Both names** (2026-12-02; replaced by decision 5).

And of 2026-12-08:

5. **SuperAgent mode is the unsupervised run,** from approved goals to tested code on a branch,
   ready for review. That is its main role. Writing goals is a support role: the goals interview,
   `garuda goals new` and `/goals`. `garuda superagent` with no goals offers the interview.
6. **One core for every front end.** Garuda will have a desktop app, built and published as a
   product of its own. It reuses the interactions and the decisions: the core builds every
   question as an offer and every command result as data; the terminal, ACP and the desktop app
   only render them. See [One core for every front end](#one-core-for-every-front-end-the-desktop-app).
7. **Less scaffolding, real signals** (2026-12-09). SuperAgent runs show the model its budget and
   time each round, take `effort` from the goal, and give it `report_problem`. The `goal-ready`
   skill states the goal, the reason, the end and the boundaries, with no script. Prompt rules
   and the language experts get evals with and without them. See
   [Harness guidance](#harness-guidance-2026-12-09).
8. **Papercuts are noted, not fixed** (2026-12-09). A run changes only what its goal needs, stops
   on a red base, reruns a failed check once to find a flaky one, and reports other faults with
   `report_problem`. The report offers a goal for the papercuts. See [Papercuts](#papercuts).

## The order of work

| Step | What | Done when |
| --- | --- | --- |
| 0 | The wishlist's P0 milestone. | Built (#100), released in 0.23.0, checked live on macOS. |
| 1 | Built. The goal files, their parser, the global merge and `goals/ready.ts`. | A goal with any of the 7 problems is refused, with the problem named; a use case cannot loosen a global limit; tests for each. |
| 2 | 2a (built): the offer type and `Asker` (terminal and ACP), the command-result type with `/undo`, `/redo`, `/diff` and `/compact` over ACP, `planHandoff` moved to the core. 2b: the goals interview for an existing project (`garuda goals new`, `/goals`). | From 5 requests of different sizes, it writes goals that pass `garuda goals`, and splits the large one. The same offers work in the terminal and over ACP. |
| 3 | SuperAgent mode: approval, tests first, rounds, the end rules, `all`, the offer of the interview when there are no goals, the round note with the budget, `effort`, `report_problem`, the papercut rules, `garuda jobs problems`. | A seeded task whose risk test fails first, then passes; a task whose first attempt fails a check passes in round 2; a task that cannot pass stops on "no progress"; no goals offers the interview; a seeded broken credential comes back as a reported problem; a red base stops before round 1; a seeded lint warning outside the goal is reported, not changed. |
| 4 | The report and the draft pull request. | The report's first screen shows the verdict, the tests and the risks. |
| 5 | The goals interview for a new project. | From an empty folder, it writes `goals.md`, `skeleton_goals.md` and the next goals, makes the first commit, and SuperAgent mode runs the skeleton goal to "ready". |
| 6 | Skills in goals: the choice, the pin, the filtered list. | A changed skill stops the run; the report lists the skills used. |
| 6b | The harness evals: `WORK_IN_FEW_STEPS` rule by rule, and with and without `delegate_expert`, on the held-out set with the current models. | Each kept rule and the experts show a gain in score or cost; the rest are removed. |
| 7 | The measurement. | The results are published, also if they show no difference. |
