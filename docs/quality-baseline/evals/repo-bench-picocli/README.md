# The picocli repo benchmark: raw files

The files behind [Repo benchmark: picocli, Garuda and Claude Code](../../repo-bench-picocli.md).
Every number on that page comes from these files. Machine paths are shortened (`picocli/`,
`<tmp>/`); nothing else changed.

| File | What it holds | Original |
| --- | --- | --- |
| `repo-suite.json` | The 10 tasks: commits, prompts, test files, checks. | `.garuda/evals/repo-suite.json` |
| `garuda/` | Garuda 0.21.1, Sonnet 5.5, 10 tasks × 3: `report.json` and each run's patch. | 20261126-145304-fa95 |
| `claude-code/` | Claude Code 2.1.312, Sonnet 5.5, 10 × 3, in Garuda's sandbox. | 20261126-142800-5d0e |
| `garuda-timeouts/` | The first Garuda run: 6 of 30 runs ended in API timeouts, so it was run again. | 20261126-134654-9923 |
| `review-ai.json`, `review-ai.md` | The AI code-review skill's 40 verdicts and notes (OpenAI's `gpt-6.2-astra`) (`reviewer: model`, piped input). | review-20261126-151003 |
| `review-final.json`, `review-final.md` | The verdicts after the maintainer's blind check (`reviewer: model-checked`), each with `aiVerdict` and `aiNote`. | built from the two below |
| `blind-check.md` | The blind sheet: the 40 patches in review order, the AI's verdict, and the maintainer's verdict and reason. | review-20261126-151003 |

A patch file is named `<task>[-n].patch`, where `n` is the run (none for the first). The result
in `report.json` names it in `patchFile`. Failed runs have patches too; the review reads only the
passing ones.

To recompute a summary, copy `review-final.json` to `review.json` in a new folder, then run
`garuda eval review --resume <that folder> garuda claude-code` from here.
