# Goals (in progress)

A goal says what you want done, how to check it, and what must not break. Goals are the input of
goal runs, which are not built yet ([design](../lld/goals.md)). What works now: the goal files,
`garuda goals`, which checks that each goal is ready to run, and SuperAgent mode, which helps you
write them.

## SuperAgent mode

```sh
garuda superagent add CSV export to the orders report
```

or `/superagent <request>` in the chat. The footer shows `SUPERAGENT`, and the input line starts
with `goals ›`.

- The agent reads the code first, then interviews you: one question per answer, each with a
  proposed answer (reply `y` to accept it). It asks only what the repository does not answer, in
  this order: the outcome, an example, what must not break, the checks, the limits, the budget.
- It splits a large request into use cases, and interviews them one at a time.
- It writes only goal files (`goals/goals.md` and `goals/<use-case>_goals.md`), and each write asks
  you, with the diff. Every other change is blocked, as in plan mode; commands run read-only in the
  sandbox.
- After each write, the agent sees the readiness check, as `garuda goals` prints it. It stops
  asking when every goal is ready.
- It never writes code, never schedules, and never says a goal is approved or queued.
- `/build` or Shift+Tab leaves the mode; the first build turn after it tells the agent so.

The interview's rules are also a skill in the Agent Skills format, `skills/goal-ready/SKILL.md`
(in the repository and the npm package), for other agents.

## The files

Goals live in a `goals/` folder at the project's root, in git with your code:

```
goals/
  goals.md               the global goal (optional): what holds for every use case
  csv-export_goals.md    one use case: one goal, one branch
```

A use-case file is Markdown with a TOML front matter between `+++` lines:

```markdown
+++
title = "CSV export for the orders report"
write_scope = ["src/reports/", "test/reports/"]
network = ["npm"]
budget = { minutes = 60, cost_usd = 3.0, rounds = 6 }

[[checks]]
id = "unit"
run = "npm test -- test/reports"

[[skills]]
name = "csv-conventions"
reason = "The team's rules for quoting and dates."
+++

## Outcome
GET /reports/orders.csv returns the same rows as the JSON report, with a header.

## Examples
- 2 orders, one with a comma in the name → 3 lines; the name in double quotes.

## What must not break
- Existing data: the JSON report stays the same. Check: `unit`
- Ownership: the export only reads. No check: nothing writes.

## Open questions
(none)
```

- **Checks** are commands that run in the sandbox. `required = false` makes one optional.
- **Each risk** names a check (``Check: `unit` ``) or says why it has none (`No check: …`). When
  the change touches nothing that exists, write `None: <why>` instead of a list.
- **`goals.md`** has the same parts, plus `order = ["csv-export", …]`, the order of the use cases.
  A use case adds its checks and risks to the global ones. Where both set a limit (write scope,
  network, budget), the use case may only narrow it.
- **No run state** goes into these files. Approvals and results stay in `.garuda/`.

## Is a goal ready?

```sh
garuda goals              # each use case, ready or not
garuda goals csv-export   # one use case, with every problem
```

A goal is ready when all seven rules hold:

1. It has an outcome, at least one example, and "What must not break" (or `None: <why>`).
2. Each risk names a check that exists, or says "No check" and why.
3. At least one check is required, and each check is one command that stays in the project.
4. Each skill it names exists.
5. Its write scope and network list are valid.
6. "Open questions" is empty or `(none)`.
7. Its budget has minutes, cost and rounds (here or in `goals.md`).

`garuda goals` exits with 1 while any goal has a problem.
