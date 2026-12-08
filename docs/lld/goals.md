# Goals and SuperAgent mode: design

Status: designed (2026-12-01); the user's decisions of 2026-12-02 are in
[Decisions](#decisions). Step 1 is built ([as built](#as-built-step-1)); the rest is not. The jobs
it builds on (the wishlist's P0) are built.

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

- Plan mode helps the user turn a request into a goal that is ready to run: a checkable outcome,
  what must not break, the limits, and the skills to use.
- A readiness check decides when a goal is ready. Nothing runs from a goal that is not ready.
- SuperAgent mode runs an approved goal with no person present. It works in rounds until the
  goal's checks pass or a limit stops it, and it gives a branch with the evidence for review.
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
| Plan mode | Reads and plans, changes no files; at the end, asks whether to build. | Can also write a goal file, and runs the readiness check on it. |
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
  participant P as Plan mode
  participant G as goals/#lt;use-case#gt;_goals.md
  participant R as garuda run --goal #lt;use-case#gt;
  participant B as Branch garuda/goal-#lt;use-case#gt;
  U->>P: a request ("add CSV export")
  P->>P: read the code, draft the goal
  P->>U: one question at a time, until the readiness check passes
  P->>G: goal file
  U->>G: approve (the hash goes into .garuda, not into the file)
  U->>R: run now, at a time, or in the night queue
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

The program gives a list of problems. Plan mode shows the list and keeps asking until it is empty.

**The interview (a built-in skill, `goal-ready`).** It ships in the Agent Skills format, so other
agents can use it, and loads in plan mode when the user asks for a goal. Its rules:

- **Read the code first.** Do not ask what the repository answers: the test command, the folder
  layout, the conventions in `AGENTS.md`.
- **One question at a time,** each with a proposed answer that the user can accept with one key.
- **Ask about risk by the four kinds.** For each kind, decide from the code whether the change can
  touch it. Ask only about the kinds it can touch.
- **Stop when the program finds no problems,** not after a fixed number of questions.
- **Split large requests.** When the outcome needs more than one branch to review, propose several
  goals, in order, each one ready on its own.

The skill is written for Garuda. It does not copy any other skill.

## Skills in a goal

- **The choice.** In plan mode, the model reads the names and descriptions of the skills it can
  load and proposes a list, with one reason for each. The user adds or removes skills before
  approval. Plan mode also names gaps: "No skill covers PHP tests; the run works without one."
- **The pin.** The approval records each skill's SHA-256 in `.garuda/goals/approved.json`, not
  in the goal file. At approval, project skills get their trust
  question once (a job's approver denies every question, so the run cannot ask). A skill whose
  file changed after approval stops the run before it starts, and the report says which one.
- **The run sees only those skills.** The skill tool's list is the goal's list, so the review and
  the report can name every instruction the agent had.

## The goal run (`garuda run --goal <use-case>`)

A goal run is a job with a goal. It uses the job's worktree, branch, sandbox, limits, test runs and
review, plus rounds:

1. **Before.** Load the goal and `goals.md`; refuse a goal that is not approved, or whose files
   changed since approval. Run the required checks once at the base and record the results.
2. **Tests first (decision 3).** The first round writes a test for each risk under "What must not
   break" that names a new test, and nothing else. The run then checks that each new test fails
   on the code as it is, or passes where the risk is about behaviour that must stay the same. A new
   test that passes where it should fail checks nothing: the run asks the model to fix it once,
   then goes on and the report flags it. The report shows these tests first.
3. **A round.** One turn with the goal as the task and the last round's failures as input. Then
   run every check. Record each round: the diff stat, the checks, the cost.
4. **The end.** The run ends on the first of these:
   - **Done:** every required check passed in the last round.
   - **Budget:** minutes, cost or rounds ran out. The work so far stays on the branch.
   - **No progress:** two rounds in a row with the same failing checks and no new change.
   - **Blocked:** the agent needs a decision. It ends the round with a question in a set format,
     and the report shows it first.
5. **After.** The commit, the checks once more on that commit, the review, and the verdict.

`garuda run --goal all` runs the use cases in the order that `goals.md` gives, one at a time, each
on its own branch; a use case that ends "needs a look" or "saved" stops the ones after it. Running
use cases in parallel, each in its own worktree, is the wishlist's P2 item 9, and comes later.

**The verdict.** "Ready" needs all of: every required check passed on the final commit, no STOP
flag, and a review that says "ready". Anything else is "needs a look" or "saved on a branch"
(the job verdicts of P0 3), or "blocked" with the question. The report
names the check or condition that is still open.

## The report and the pull request

The report is the job's report, with the goal's evidence first:

1. The verdict and the open items.
2. The goal: the outcome and "What must not break", as approved.
3. The new and changed tests, as a diff, before the code.
4. Each risk with its check and result, and each risk with no check.
5. The checks per round, the cost, the time, the skills used, and the denied calls.
6. The review.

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

The question: does a goal from plan mode give more patches that a reviewer merges unchanged, for
less review time, than the same task as one line?

- **Tasks.** The held-out set (10 tasks), which no prompt or skill in this design may be tuned on,
  and 10 picocli bug fixes outside the 10 in the benchmark.
- **Arms.** A: the task as one line, run as a job today. B: the same task through plan mode to an
  approved goal, run as a goal run. Same model, same budget, 3 runs each.
- **Measures.** Accepted unchanged (the main one), accepted after edits, rejected, review minutes
  per patch (a person at the terminal only), cost per accepted patch, and the time the user spent
  in plan mode. Paired intervals, as in the picocli benchmark.
- **Honest limits.** The person who answers the interview also reviews the patches. The review is
  blind to the arm, but the reviewer wrote the goals. A second reviewer makes it stronger.

## SuperAgent mode

SuperAgent mode is the guided way to make goals; `garuda run --goal` is the way to run one. Both
names stay (decision 4): the mode in the chat and the docs, the flag in the CLI.

- **Start.** `garuda superagent`, or `/superagent` in the chat. The footer shows `SUPERAGENT`. Like
  plan mode, it reads and asks, and it writes only under `goals/`.
- **An existing project.** It reads the code, `AGENTS.md` and the tests first, then interviews you
  with the `goal-ready` skill: one question at a time, each with a proposed answer. It writes
  `goals.md` when there is none, and one `<use-case>_goals.md` per use case, each ready by the
  program's rules. It splits a large request into several use cases.
- **A new project** (an empty folder, or one with no code). There is nothing to read, so it asks
  more: what the product does and for whom, the language and stack, how it is tested, and what is
  out of scope. Then it writes:
  - `goals.md`: the outcome, the stack, what must hold in every change, and the order;
  - a first use case, `skeleton_goals.md`: a project that builds, with one test that passes, and
    the test and build commands as its checks. Every later goal can then name real checks;
  - the next use cases, in order.

  A job needs a git repository with a commit. So, with your OK, SuperAgent mode runs `git init`
  and commits the `goals/` folder as the first commit.
- **Then.** It shows each goal for approval, and offers to run the first one now, at a time, or in
  the night queue. It never runs a goal that you did not approve.

## Step 2 design: the interview and SuperAgent mode for an existing project

Built on plan mode; nothing here runs a goal. The new-project case (step 3), skill pins (step 4)
and goal runs (step 5) come later.

**The mode.** `AgentMode` gets a third value, `"goals"`. The footer shows `SUPERAGENT`.

- Enter it with `/superagent [request]` in the chat, or start with `garuda superagent [request]`
  (the chat, in this mode). `/build` and `/plan` leave it. Shift+Tab keeps its two states, build
  and plan: SuperAgent mode is a choice you make by name.
- Permissions: plan mode's rules, with one exception. `edit_file` and `write_file` may change
  `goals/goals.md` and `goals/<use-case>_goals.md`, and each change asks you, with the diff, as in
  build mode. Every other write is denied with no question. Commands run read-only in the sandbox,
  as in plan mode.
- The first turn in the mode, and each turn after, carries `GOALS_NOTE`: the interview's rules,
  what the files look like, and `SCHEDULE_FACT`. The first build turn after it carries
  `BUILD_NOTE`, as after plan mode.

**The interview.** The rules are Garuda's own, written new, in one file:
`skills/goal-ready/SKILL.md`, in the Agent Skills format, so other agents can use it too. It ships
in the npm package. `GOALS_NOTE` holds its body, so the model has the rules on every turn of the
mode, with no skill call.

1. Read before you ask: `AGENTS.md`, the build and test commands, the layout, the existing tests.
   Never ask what the repository answers.
2. One question per answer. Each question has a proposed answer and says how to accept it ("Reply
   y to accept"). Never more than one question.
3. Ask in this order, and only what is still open: the outcome, an example, what must not break
   (by the four kinds; skip a kind the change cannot touch, and say why), the checks, the limits,
   the budget.
4. Split a request that needs more than one branch to review: propose the use cases first, then
   interview one at a time.
5. Write the files as soon as you know enough, and call `goal_check` after each write. Stop asking
   when it finds no problems, never after a fixed number of questions.
6. Never write code, never schedule, never say a goal is approved or queued.

**`goal_check`, a read-only tool** (only in this mode). It runs `readyCheck` and `globalProblems`
on `goals/`, as `garuda goals` does, and returns each use case with "ready" or its problems. It is
how the model knows it is done; rule 5 depends on it.

**The end of the interview.** When every use case is ready, the answer lists the files and says
what is next: `garuda goals` to see them, and goal runs (step 5) once they exist. No approval yet:
the approval comes with the runs, because it pins the files' hashes for a run.

**Done when** (from the order of work): from five requests of different sizes on a real project,
the mode writes goals that pass `garuda goals`, and splits the large one. Tests with a fake model
cover the mechanics: the mode's permissions (a write to `goals/` asks, any other write is denied,
`remember` is denied), the note on each turn, `goal_check`'s answer, the footer, and the two ways
in and out.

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

## As built (step 2)

- `AgentMode` is `"build" | "plan" | "goals"`. `PermissionEngine.check`: in `"goals"`, an
  `edit_file` or `write_file` of a goal file (`goals/paths.ts`, `isGoalFile`: `goals/goals.md` or
  `goals/<use-case>_goals.md` after the path is resolved in the root) goes on to the usual
  question; anything else that changes a file uses `planDecision`. `execPolicy` makes the root
  read-only in every mode but build.
- `src/goals/interview.ts`: `GOAL_READY_RULES` (the interview, written new) and
  `goalReadySkillFile()`, which is exactly `skills/goal-ready/SKILL.md` (a test compares them;
  Garuda's own skill reader reads it). `goalsNote` = `GOALS_NOTE_MARK` and what the mode allows,
  the rules, "The goals now" (`goalStatus`: the same check as `garuda goals`) and `SCHEDULE_FACT`.
  `lastPromptPlanned` also finds `GOALS_NOTE_MARK`, so the first build turn after the mode carries
  `BUILD_NOTE`.
- **No `goal_check` tool (a change from the design).** A new tool in one mode only would change the
  tool list between turns, and so the prompt cache (N2). Instead, a goal file's write returns the
  readiness check with its result, through the diagnostics hook that LSP already uses, and each
  turn's note has the goals now. The model sees the check at the same moments.
- The chat: `/superagent [request]` (a built-in command), `modeText`, the footer word
  `SUPERAGENT` (magenta) and `goals ›`. Shift+Tab goes from SuperAgent mode to build, then toggles
  build and plan. `garuda superagent [request...]` starts the chat in the mode with the request as
  the first line. The plain terminal chat shows `goals› `. ACP lists a third mode, `goals`
  ("SuperAgent").
- The npm package holds `skills/goal-ready/SKILL.md`.
- Tests: `test/superagent.test.ts`.

## Decisions

The user's decisions of 2026-12-02:

1. **For one developer first:** the user, on their own repositories. No approvals by more than one
   person; the draft pull request stays optional.
2. **Goal files in a `goals/` folder:** small `<use-case>_goals.md` files that can go to subagents,
   and an optional global `goals.md`. In git with the code (the design's choice: the user named a
   visible folder; add `goals/` to `.gitignore` to keep goals local).
3. **Tests first, yes:** the first round writes the tests for the risks and checks that they fail
   where they should, before the code changes.
4. **Both names:** SuperAgent mode is the guided way to make goals, also for brand-new projects;
   `garuda run --goal` runs one.

## The order of work

| Step | What | Done when |
| --- | --- | --- |
| 0 | The wishlist's P0 milestone. | Built (#100). Its live check on macOS is still to do. |
| 1 | Built. The goal files, their parser, the global merge and `goals/ready.ts`. | A goal with any of the 7 problems is refused, with the problem named; a use case cannot loosen a global limit; tests for each. |
| 2 | Built. The `goal-ready` skill and SuperAgent mode for an existing project ([design](#step-2-design-the-interview-and-superagent-mode-for-an-existing-project)). | From 5 requests of different sizes, it writes goals that pass the program, and splits the large one. |
| 3 | SuperAgent mode for a new project. | From an empty folder, it writes `goals.md`, `skeleton_goals.md` and the next goals, makes the first commit, and the skeleton goal runs to "ready". |
| 4 | Skills in goals: the choice, the pin, the filtered list. | A changed skill stops the run; the report lists the skills used. |
| 5 | The goal run: tests first, rounds, the end rules, `--goal all`. | A seeded task whose risk test fails first, then passes; a task whose first attempt fails a check passes in round 2; a task that cannot pass stops on "no progress". |
| 6 | The report and the draft pull request. | The report's first screen shows the verdict, the tests and the risks. |
| 7 | The measurement. | The results are published, also if they show no difference. |
