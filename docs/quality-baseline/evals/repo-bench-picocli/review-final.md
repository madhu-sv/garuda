# Blind review of repo-task patches

Reviewed by an AI model, with each verdict checked by a person: 40 distinct patches, in a random order (seed 454382360), with no agent named. Identical patches of a task count once.

| | garuda (claude-sonnet-5-5) | claude-code (claude-sonnet-5-5) |
| --- | --- | --- |
| Runs (scored / attempted) | 30 / 30 | 30 / 30 |
| Tests passed | 25 (83%) | 24 (80%) |
| **Accepted unchanged** | **15 (50%; 95% 27%–70%)** | **11 (37%; 95% 17%–57%)** |
| Accepted after edits | 3 | 8 |
| Rejected | 7 | 5 |
| Not reviewed yet | 0 | 0 |
| Cost of all runs | $2.35 | $2.25 |
| Cost per accepted patch | $0.16 | $0.20 |

A run that failed its tests counts as not accepted. Error runs (the provider failed) are left out. The interval is a cluster bootstrap over 10 task(s): with so few tasks it is a rough guide.

Review time is not shown: the verdicts did not come from a person reading at the terminal, so the times measure only how fast they were entered.

The reviewer looked at the upstream fix before 9 of the verdicts.
