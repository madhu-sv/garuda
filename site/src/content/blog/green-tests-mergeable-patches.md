---
title: "Green tests, mergeable patches: Garuda and Claude Code on picocli"
description: "Ten real bug fixes from picocli, two agents on the same model, 60 runs. Both pass the tests about 80% of the time, but only about half of the passing patches could be merged as they are. One in four passing patches was wrong."
date: 2026-11-30
author: Madhusudhan Vasanth Kumar
---

An agent's pass rate counts the runs whose tests pass. It does not say whether you would merge the
patch. So I took ten real bug fixes from [picocli](https://github.com/remkop/picocli), a Java
command-line library, gave each one to Garuda and to Claude Code on the same model, and reviewed
every passing patch without knowing which agent wrote it.

Both agents passed the tests about 80% of the time. About half of the passing patches could be
merged as they were. One in four was wrong.

## The setup

Garuda can turn a project's own history into eval tasks (`garuda eval --from-git`). For each
commit, the agent starts at the commit's parent and gets the commit message and the commit's tests.
It passes when those tests pass and it did not change them.

- **The tasks.** The 10 newest picocli commits whose message says "bug fix" or "fixes #", whose
  tests fail before the fix and pass after it, with at most 10 code files and no build change. The
  tool picked them; I did not.
- **The runs.** Claude Sonnet 5.5 for both agents, 3 runs per task: 60 runs. Claude Code 2.1.312
  ran inside Garuda's sandbox, with the same task copies, time limit and grading.
- **The review.** `garuda eval review` showed each passing patch once, in a random order, with no
  agent named. Three verdicts: accept unchanged, accept after edits, reject. The standard: would I
  approve this pull request to picocli as it is?

## The result

| | Garuda | Claude Code |
| --- | --- | --- |
| Tests passed | 25 of 30 (83%) | 24 of 30 (80%) |
| **Accepted unchanged** | **15 of 30 (50%)** | **11 of 30 (37%)** |
| Accepted after edits | 3 | 8 |
| Rejected | 7 | 5 |
| Cost per accepted patch | $0.16 | $0.20 |
| Median run time | 62 s | 105 s |

Garuda is ahead on each line, but not clearly. The paired 95% interval of the difference in
accepted patches runs from Claude Code 33 points behind to 7 points ahead. It contains zero, so the
honest verdict is **no clear difference**. The cost ratio (×1.31, interval ×0.76 to ×2.47) is the
same story. Ten tasks give wide intervals.

The finding that holds for both agents is the gap between the first two lines.

## Green is not mergeable

49 runs passed their tests. Of those:

- **26 (53%)** were patches I would merge as they were;
- **11 (22%)** were right, but needed a change first;
- **12 (24%)** were wrong, and the tests did not show it.

The rejected patches were not sloppy. Each one fixed the case in the test and broke something the
test did not check:

- **A cached exit code.** The fix for the built-in `help` command stored the exit code in a field
  of the help command. A second `help` call on the same instance could return the code of the
  first. The tests did not catch it.
- **Data loss.** One fix for a default-value bug cleared a list before a user's code ran. A user
  that appended to a list with values already in it lost them. No test had values already in it.
- **`equals` against identity.** A fix for aliases compared two command objects with `equals()`.
  Two different commands with equal values then looked like aliases, and picocli no longer reported
  an ambiguous abbreviation.
- **One object, two owners.** A fix for a reused argument group built one option object outside a
  loop and gave it to two groups. The second group took ownership from the first.

On two tasks, no patch from either agent was mergeable as it was. On one, the patches added a new
flag where picocli already tracks the same state. On the other, most patches cached the exit code
across calls.

If you merge on green, a pass rate of 80% means a wrong patch in about one passing run in four, on
this kind of work. The tests in a bug-fix commit check the bug. They do not check what the fix
might break nearby.

## How the review was really done

I planned to review the 40 distinct patches myself, at the terminal, with the time to each verdict
recorded. It did not happen that way, and the method has to say so.

I first ran an AI code-review skill on OpenAI's `gpt-6.2-astra`, a model from another vendor than
the agents' model, with the review standard as its context. It gave all 40 verdicts through piped
input in five and a half minutes. Garuda's review tool recorded that as 9 seconds of "review time"
per patch. That number measured how fast the answers were entered, not how long anyone read.

So I checked all 40 verdicts myself, in a blind sheet with no agent or run named. I changed 8, an
agreement of 80%. Seven went from "accept after edits" to "accept unchanged": the AI was stricter
than I was. The results above use the checked verdicts. With the AI's verdicts alone, the picture is
the same: 10 against 8 accepted unchanged, no clear difference.

Two changes came out of this. The review tool now records who reviewed (`--reviewer
human|model|model-checked`) and whether each verdict came from a terminal or from piped input. It
shows review time only for a person reading at the terminal. And the benchmark publishes no review
time, because none was measured.

## The limits

- One reviewer, who also maintains Garuda. The review was blind to the agent, and an AI gave a
  first verdict; a second, independent reviewer would make it stronger.
- Ten tasks from one project. This is evidence about picocli's kind of work, not about Java in
  general.
- picocli's history is public, so the models may have seen these fixes in training. That helps
  both agents in the same way.
- Claude Code ran inside Garuda's harness, with every tool allowed. Its own settings did not apply.

## Run it on your own repo

```sh
npm install -g @garuda-agent/garuda
cd your-project
garuda eval --from-git --grep 'bug ?fix|fix(es)? #' --max-tasks 10
garuda eval -s repo -m claude-sonnet-5-5 --repeat 3
garuda eval -s repo -m claude-sonnet-5-5 --repeat 3 --agent claude-code
garuda eval review .garuda/evals/<garuda-run> .garuda/evals/<claude-code-run>
```

For a Gradle project, give a JDK that every Gradle in your history runs on, and leave `--offline`
out of the test command (the [evals guide](/garuda/docs/guide/evals/) says why).

The method, the changes to the plan and every number are on the
[benchmark page](/garuda/docs/design/quality/repo-bench-picocli/). Every patch, both reports, both
sets of verdicts and the blind sheet are in the repository, under
[docs/quality-baseline/evals/repo-bench-picocli](https://github.com/madhu-sv/garuda/tree/main/docs/quality-baseline/evals/repo-bench-picocli).
Your own history is the better test: if your numbers differ from mine, I want to know.
