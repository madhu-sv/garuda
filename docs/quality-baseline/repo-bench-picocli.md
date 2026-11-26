# Repo benchmark: picocli, Garuda and Claude Code (protocol)

This file fixes the method before the first run, so that the results cannot change it. The results
go here, with the raw files, after the runs and the review.

## Question

On real maintenance fixes in a Java/Gradle project, how many of each agent's patches would a person
accept unchanged, at what cost, and for how much review time? Both agents use the same model.

## Tasks

- Repository: [remkop/picocli](https://github.com/remkop/picocli), Java, Gradle 8.14, Apache 2.0.
  At its `main` on the day of the run; the suite records the commit (`head`).
- Garuda builds the suite: `garuda eval --from-git --commits 800 --grep 'bug ?fix|fix(es)? #'
  --max-tasks 10 --test-command './gradlew test --offline -q'`. It keeps the 10 newest commits whose
  message matches, whose commit's own tests fail at the parent and pass at the commit (on the host
  and again as an eval runs them, in the sandbox), with at most 10 code files, no binary file and
  no build file change. Nobody picks or drops a task by hand.
- The agent gets the commit message and the commit's test files, and passes when those tests pass
  and it did not change them.

## Runs

- Model: `claude-sonnet-5-5` for both agents.
- Garuda: `garuda eval -s repo -m claude-sonnet-5-5 --repeat 3`.
- Claude Code: the same with `--agent claude-code`. Garuda runs it in the same OS sandbox, with the
  same task copy, limits, check and grading.
- 3 runs per task per agent: 60 runs. One machine (macOS), one day, one Garuda build (in
  `report.json`).

## Review

- `garuda eval review <garuda-run> <claude-code-run>`, by the maintainer of Garuda, once.
- Every passing patch, in a random order with a saved seed, with no agent named. A task's identical
  patches are one item.
- Verdicts: accept unchanged, accept after edits, reject. "Accept unchanged" means: I would merge
  this patch into picocli as it is. The reviewer may look at the upstream fix (`u`); the review
  records each time.
- Review time: from the patch on the screen to the verdict.

## What is published

For each agent: runs, tests passed, accepted unchanged (with a 95% cluster-bootstrap interval over
the 10 tasks), accepted after edits, rejected, the cost of all runs and per accepted patch, and the
median review time per patch and per accepted patch. Also every patch and verdict, `report.json`
of both runs, `review.json`, and the suite. Every number comes from these files.

## Limits, stated in advance

- One reviewer, who also maintains Garuda. The review is blind to the agent, but the reviewer
  knows how Garuda's patches tend to look. A second reviewer would make this stronger.
- 10 tasks from one project: the interval will be wide. This is evidence about picocli's kind of
  work, not about Java in general.
- picocli's history is public, so both models may have seen these fixes in training. That helps
  both agents in the same way.
- Claude Code runs inside Garuda's sandbox, with all tools allowed. Its own approval prompts and
  settings do not apply.
