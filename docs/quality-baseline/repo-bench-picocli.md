# Repo benchmark: picocli, Garuda and Claude Code

Ten real bug fixes from picocli's history, replayed by Garuda and by Claude Code on the same
model, 3 runs each. A test pass says a patch works; the question here is how many patches a
reviewer would merge unchanged, and at what cost.

**Result: no clear difference.** Garuda passed the tests in 25 of 30 runs and Claude Code in 24.
After review, 15 of Garuda's 30 runs and 11 of Claude Code's gave a patch accepted unchanged.
The paired 95% interval of the difference reaches from Claude Code 33 points behind to 7 points
ahead, so it contains zero. Cost per accepted patch was $0.16 against $0.20, also within the
interval. Garuda's median run took 62 s, Claude Code's 105 s.

The write-up for readers who use agents is the blog post
[Green tests, mergeable patches](https://madhu-sv.github.io/garuda/blog/green-tests-mergeable-patches/).

**The review was an AI review that a person checked, not a human review.** The AI was OpenAI's
`gpt-6.2-astra`, a model from another vendor than the agents' Sonnet 5.5. See
[The review](#the-review). The raw files are in
[`evals/repo-bench-picocli/`](evals/repo-bench-picocli/).

## Results

| | Garuda | Claude Code |
| --- | --- | --- |
| Runs (scored / attempted) | 30 / 30 | 30 / 30 |
| Tests passed | 25 (83%) | 24 (80%) |
| **Accepted unchanged** | **15 (50%; 95% 27–70%)** | **11 (37%; 95% 17–57%)** |
| Accepted after edits | 3 | 8 |
| Rejected | 7 | 5 |
| Cost of all runs | $2.35 | $2.25 |
| Cost per accepted patch | $0.16 | $0.20 |
| Median run time | 62 s | 105 s |

Paired comparisons (`garuda eval compare`, 10 000 draws, seed 1):

| Measure | Claude Code − Garuda | 95% paired interval | Verdict |
| --- | --- | --- | --- |
| Tests passed | −3 pts | −20 to +17 pts | no clear difference |
| Accepted unchanged | −13 pts | −33 to +7 pts | no clear difference |
| Cost per accepted patch | ×1.31 | ×0.76 to ×2.47 | no clear difference |

The run times have no interval; both agents ran 3 tasks at a time on the same Mac.

Accepted unchanged, per task (of 3 runs):

| Task | Commit | Garuda | Claude Code |
| --- | --- | --- | --- |
| repo-a899963 | [#2516] Hide user prompt if stdin is not connected to a terminal | 2 | 1 |
| repo-a814782 | [#2413] Nested ArgGroup options printed in the outer group | 2 | 0 |
| repo-5c77128 | Fix #2407 when @ArgGroup is reused | 2 | 2 |
| repo-6aa90af | [#2380] boolean with `arity=0` and `defaultValue=false` | 0 | 0 |
| repo-ec52e70 | [#2355] built-in `help` subcommand exit code | 0 | 0 |
| repo-fa33be1 | [#2149] ArgSpecs equal across different commands | 2 | 2 |
| repo-d3d82b6 | [#2058] superfluous defaultValue with IParameterConsumer | 2 | 1 |
| repo-5984589 | Fixes #2035, mapFallbackValue for inherited options | 2 | 3 |
| repo-ead2f42 | [#1575] synopsis clusters booleans despite the parser setting | 3 | 1 |
| repo-6ecd111 | [#1537] AbbreviationMatcher and aliases of one object | 0 | 1 |

On two tasks no patch from either agent was accepted unchanged. On 6aa90af both agents added
their own flag where picocli already tracks the state. On ec52e70 most patches cached an exit
code across calls, so a later help request could return a stale code.

## The review

The plan was a blind review by a person in `garuda eval review`, with the time to each verdict.
It did not happen that way, and the published numbers say so:

1. The maintainer ran an AI code-review skill on OpenAI's `gpt-6.2-astra`, with the context of the
   review (the standard below). It gave all 40 verdicts through piped input in
   5½ minutes. The review tool recorded about 9 s per patch, which is how fast the answers were
   entered, not how long anyone read. Garuda now records who reviewed and whether a verdict came
   from a terminal, and shows review time only for a person at the terminal.
2. The maintainer then checked each of the 40 verdicts in a blind sheet: the patches in the
   review's order, with no agent or run folder named. He changed 8 of them (80% agreement). Seven
   went from "accept after edits" to "accept unchanged" and one from "accept after edits" to
   "reject". So the AI was stricter than the check.
3. The results above use the checked verdicts. With the AI's verdicts alone, the result is the
   same: 10 of 30 against 8 of 30 accepted unchanged, −7 pts, interval −27 to +10 pts, no clear
   difference ([`review-ai.md`](evals/repo-bench-picocli/review-ai.md)).

The standard for each verdict: an experienced Java reviewer looks at a pull request to picocli.
**Accept unchanged** means approve it as it is under picocli's conventions; **accept after edits**
means the fix is right but needs a change first; **reject** means wrong, incomplete or risky.
The reviewer is not a picocli maintainer. The upstream fix was the reference for picocli's
conventions.

No review time is published: none was measured.

## Method

Fixed before the first run, except where [Changes](#changes-to-the-plan) says.

- **Repository:** [remkop/picocli](https://github.com/remkop/picocli), Java, Apache 2.0, at its
  `main` on 26 November 2026 (the suite's `head`).
- **Tasks:** `garuda eval --from-git --commits 800 --grep 'bug ?fix|fix(es)? #' --max-tasks 10
  --test-command './gradlew test -q'` kept the 10 newest commits whose message matched and whose
  own tests fail at the parent and pass at the commit, on the host and again as an eval runs
  them, in the sandbox. At most 10 code files, no binary file, no build file change. Nobody picked
  or dropped a task by hand. Each check runs only the commit's test classes
  (`./gradlew :test --tests picocli.Issue2380 -q`).
- **The agent's task:** the commit message and the commit's test files. A run passes when those
  tests pass and the agent did not change them.
- **Runs:** `claude-sonnet-5-5` for both. Garuda 0.21.1 with `garuda eval -s repo --repeat 3
  --parallel 3`; Claude Code 2.1.312 with the same and `--agent claude-code`, in the same OS
  sandbox, task copies, limits, check and grading. One Mac, JDK 17.
- **Review:** `garuda eval review` over both run folders: every passing patch, in a random order
  (seed 454382360), with no agent named; a task's identical patches count once (40 distinct
  patches from 49 passing runs).

## Changes to the plan

- **JDK 17, not 21.** Each commit runs its own Gradle wrapper. picocli used Gradle 7.3–7.6 from
  December 2021 to April 2025, and Gradle 7.6 does not run on Java 21: with JDK 21 only 3 tasks
  qualified. JDK 17 runs every picocli Gradle since 7.3.
- **No `--offline` in the test command.** Older commits need other plugin versions than the cache
  held. The two host runs at each commit filled the cache; the sandbox run has no network.
- **The first Garuda run was run again.** 6 of its 30 runs ended in "Request timed out" from the
  API, all at the end, and one task had no completed run. Its report is kept in
  [`garuda-timeouts/`](evals/repo-bench-picocli/garuda-timeouts/). The second run had no errors.
- **The review.** See [The review](#the-review).

## Limits

- **The judge's vendor.** The judge came from another vendor than the agents' model, so it is not
  grading its own model family's work. It may still favour patches in a style it would write
  itself; nothing here measures that.
- **One reviewer, and an AI first.** The verdicts are an AI review that the maintainer of Garuda
  checked. The review was blind to the agent, but checking a written verdict tends to agree with
  it. A second, independent reviewer would make this stronger.
- **10 tasks from one project.** The intervals are wide. This is evidence about picocli's kind of
  work, not about Java in general.
- **Public history.** Both models may have seen these fixes in training. That helps both agents
  in the same way.
- **Claude Code inside Garuda's harness.** It ran in Garuda's sandbox with all tools allowed; its
  own approval prompts and settings did not apply.

## Files

In [`evals/repo-bench-picocli/`](evals/repo-bench-picocli/). Machine paths are shortened
(`picocli/`, `<tmp>/`); nothing else changed.

| File | What it holds |
| --- | --- |
| `repo-suite.json` | The 10 tasks: commits, prompts, test files, checks. |
| `garuda/`, `claude-code/` | Each run's `report.json` and its patch per run (`<task>[-n].patch`). |
| `garuda-timeouts/report.json` | The first Garuda run, with the 6 timeouts. |
| `review-ai.json`, `review-ai.md` | The AI's verdicts and notes, and their summary. |
| `review-final.json`, `review-final.md` | The checked verdicts, with the AI's verdict and note next to each, and their summary. |
| `blind-check.md` | The blind sheet the check used, with the maintainer's verdicts and reasons. |

To recompute a summary, copy `review-final.json` to `review.json` in a new folder, then run
`garuda eval review --resume <that folder> garuda claude-code` from the data folder.
