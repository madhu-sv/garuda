# Goals and SuperAgent mode: design

Status: designed (2026-12-01). Nothing here is built yet. The open questions at the end need the
user's decisions before the build starts.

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
  participant G as .garuda/goals/#lt;id#gt;.md
  participant R as garuda run --goal #lt;id#gt;
  participant B as Branch garuda/goal-#lt;id#gt;
  U->>P: a request ("add CSV export")
  P->>P: read the code, draft the goal
  P->>U: one question at a time, until the readiness check passes
  P->>G: goal file (status draft)
  U->>G: approve (status approved, hash recorded)
  U->>R: run now, at a time, or in the night queue
  R->>B: worktree, rounds: change, checks, feedback
  R->>B: commit, report with the evidence
  R->>U: notification: ready, needs a look, or blocked (with the question)
  U->>B: review, then merge by hand or open the pull request
```

## The goal file

`<root>/.garuda/goals/<id>.md`: Markdown with a frontmatter block, so a person can read and edit
it, and a parser can check it. The user may edit it until approval. A change after approval
removes the approval.

```markdown
---
id: 20261201-1430-a1b2
status: draft            # draft, ready, approved, running, done, blocked, failed
title: CSV export for the orders report
base: main
budget: { minutes: 60, cost_usd: 3.00, rounds: 6 }
network: [registry.npmjs.org]
write_scope: [src/reports/, test/reports/]
skills:
  - name: csv-conventions
    reason: The team's rules for quoting and dates in CSV files.
    sha256: 9f2c…
checks:
  - id: unit
    run: npm test -- test/reports
    required: true
  - id: types
    run: npx tsc --noEmit -p .
    required: true
---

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
- **The goal's limits are the job's limits.** `write_scope`, `network` and the rules map one to one
  to the job file's `writeScope`, `network` and `allow`.

## The readiness check

The readiness check has two parts. A program checks what a program can check. The model, in an
interview, asks the user for the rest.

**The program (`goals/ready.ts`, pure).** A goal is ready only when all of these hold:

1. The outcome, at least one example and "What must not break" are not empty.
2. Each risk names a check by its `id`, or says "No check" with a reason.
3. At least one check is required. Each `run` is one command, with no `cd` out of the worktree.
4. Each skill exists, and its SHA-256 matches the file now.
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
- **The pin.** The goal records each skill's SHA-256. At approval, project skills get their trust
  question once (a job's approver denies every question, so the run cannot ask). A skill whose
  file changed after approval stops the run before it starts, and the report says which one.
- **The run sees only those skills.** The skill tool's list is the goal's list, so the review and
  the report can name every instruction the agent had.

## The goal run (`garuda run --goal <id>`)

A goal run is a job with a goal. It uses the job's worktree, branch, sandbox, limits, test runs and
review, plus rounds:

1. **Before.** Load the goal; refuse one that is not approved, or whose file changed since
   approval. Run the required checks once at the base and record the results.
2. **A round.** One turn with the goal as the task and the last round's failures as input. Then
   run every check. Record each round: the diff stat, the checks, the cost.
3. **The end.** The run ends on the first of these:
   - **Done:** every required check passed in the last round.
   - **Budget:** minutes, cost or rounds ran out. The work so far stays on the branch.
   - **No progress:** two rounds in a row with the same failing checks and no new change.
   - **Blocked:** the agent needs a decision. It ends the round with a question in a set format,
     and the report shows it first.
4. **After.** The commit, the checks once more on that commit, the review, and the verdict.

**The verdict.** "Ready" needs all of: every required check passed on the final commit, no STOP
flag, and a review that says "ready". Anything else is "needs a look" or "blocked". The report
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
- The goal file is input from the user, but a repository can hold one. A goal from the repository
  needs the user's approval in this checkout, like a project skill: the approval records the
  file's hash.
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

## The order of work

| Step | What | Done when |
| --- | --- | --- |
| 0 | The wishlist's P0 milestone. | Its four "done when" items hold. |
| 1 | The goal file, its parser and `goals/ready.ts`. | A goal with any of the 7 problems is refused, with the problem named; tests for each. |
| 2 | The `goal-ready` skill and plan mode's goal output. | From 5 requests of different sizes, plan mode gives goals that pass the program, and splits the large one. |
| 3 | Skills in goals: the choice, the pin, the filtered list. | A changed skill stops the run; the report lists the skills used. |
| 4 | The goal run: rounds, the end rules, the verdict. | A seeded task whose first attempt fails a check passes in round 2; a task that cannot pass stops on "no progress". |
| 5 | The report and the draft pull request. | The report's first screen shows the verdict, the tests and the risks. |
| 6 | The measurement. | The results are published, also if they show no difference. |

## Open questions

1. **Who is it for first?** One developer on their own repositories, or a team that gives it a
   backlog at night? A team needs goal files in the repository, approvals by more than one person,
   and the pull request; one developer needs none of these.
2. **Where do goal files live?** `.garuda/goals/` (local, out of git), or a folder in git, so a
   team can review goals like code?
3. **The tests for what must not break.** Should the run write the tests for each risk first, and
   check that they fail where they should, before it changes the code? This matches the "test
   before done" experiment, but costs a round.
4. **The name.** "SuperAgent mode" in the docs and the CLI, or `garuda run --goal` with no mode
   name?
