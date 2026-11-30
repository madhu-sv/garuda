import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { colorDiff, patchSize } from "../src/cli/reviewCommand.js";
import { startCommit, writeRunPatch } from "../src/evals/patch.js";
import {
  type Decision,
  loadReviewRun,
  newReview,
  normalizePatch,
  parseReviewFile,
  pending,
  reviewItems,
  reviewMarkdown,
  reviewTimesCount,
  summarizeReview,
} from "../src/evals/review.js";
import type { EvalResult } from "../src/evals/types.js";
import { git } from "../src/jobs/git.js";
import { HostExecutor } from "../src/sandbox/host.js";

/** The blind review of repo-task patches (0.22). */

const host = new HostExecutor();
const base = realpathSync(mkdtempSync(join(tmpdir(), "garuda-review-")));
afterAll(() => rmSync(base, { recursive: true, force: true }));

describe("a run's patch (0.22)", () => {
  const repo = async (name: string) => {
    const dir = join(base, name);
    mkdirSync(join(dir, "src"), { recursive: true });
    writeFileSync(join(dir, "src", "a.txt"), "one\n");
    writeFileSync(join(dir, "src", "gone.txt"), "bye\n");
    const run = (args: string[]) =>
      git(host, dir, ["-c", "user.name=T", "-c", "user.email=t@example.com", ...args]);
    await run(["init", "--quiet"]);
    await run(["add", "-A"]);
    await run(["commit", "--quiet", "-m", "start"]);
    // A test file applied after the start commit, as a repo task's tests are.
    mkdirSync(join(dir, "test"), { recursive: true });
    writeFileSync(join(dir, "test", "a.test.txt"), "test\n");
    return { dir, run, base: (await startCommit(host, dir)) as string };
  };

  it("has the changed, added and deleted files against the start, not the applied tests", async () => {
    const { dir, base: start } = await repo("plain");
    writeFileSync(join(dir, "src", "a.txt"), "one\ntwo\n");
    writeFileSync(join(dir, "src", "new.txt"), "new\n");
    rmSync(join(dir, "src", "gone.txt"));
    const out = join(base, "plain.patch");
    const changed = ["src/a.txt", "src/gone.txt", "src/new.txt"];
    expect(await writeRunPatch(host, dir, start, changed, out)).toBe(true);
    const patch = readFileSync(out, "utf8");
    expect(patch).toContain("+two");
    expect(patch).toContain("new file mode");
    expect(patch).toContain("deleted file mode");
    expect(patch).not.toContain("a.test.txt");
  });

  it("is the same when the agent staged, removed with git rm or committed its work", async () => {
    const { dir, run, base: start } = await repo("committed");
    writeFileSync(join(dir, "src", "a.txt"), "one\ntwo\n");
    await run(["rm", "--quiet", "src/gone.txt"]);
    await run(["add", "-A"]);
    await run(["commit", "--quiet", "-m", "the agent's commit"]);
    const out = join(base, "committed.patch");
    expect(await writeRunPatch(host, dir, start, ["src/a.txt", "src/gone.txt"], out)).toBe(true);
    const patch = readFileSync(out, "utf8");
    expect(patch).toContain("+two");
    expect(patch).toContain("deleted file mode");
  });

  it("writes nothing for no change, too many files, or a folder that is not a repository", async () => {
    const { dir, base: start } = await repo("idle");
    const out = join(base, "idle.patch");
    expect(await writeRunPatch(host, dir, start, [], out)).toBe(false);
    // A path that the run lists but that did not change: an empty diff leaves no file.
    expect(await writeRunPatch(host, dir, start, ["src/a.txt"], out)).toBe(false);
    expect(() => readFileSync(out)).toThrow();
    const many = Array.from({ length: 201 }, (_, i) => `src/${i}.txt`);
    expect(await writeRunPatch(host, dir, start, many, out)).toBe(false);
    const plain = mkdtempSync(join(base, "plain-dir-"));
    expect(await startCommit(host, plain)).toBeUndefined();
  });
});

const patchOf = (line: string) =>
  `diff --git a/src/a.java b/src/a.java\nindex 1111111..2222222 100644\n--- a/src/a.java\n+++ b/src/a.java\n@@ -1 +1 @@\n-old\n+${line}\n`;

const result = (id: string, attempt: number, extra: Partial<EvalResult>): EvalResult => ({
  id,
  title: id,
  passed: true,
  stopReason: "done",
  steps: 3,
  tokens: 10,
  costUsd: 0.5,
  durationMs: 1,
  attempt,
  ...extra,
});

/** An eval run folder with its report and patches. */
function runDir(
  name: string,
  agent: string,
  runs: { id: string; attempt: number; patch?: string; extra?: Partial<EvalResult> }[],
  suite = "repo",
): string {
  const dir = join(base, name);
  mkdirSync(dir, { recursive: true });
  const results = runs.map((r) => {
    let patchFile: string | undefined;
    if (r.patch !== undefined) {
      // A path from another machine: the review reads the file next to report.json.
      patchFile = `/elsewhere/${r.id}-${r.attempt}.patch`;
      writeFileSync(join(dir, `${r.id}-${r.attempt}.patch`), r.patch);
    }
    return result(r.id, r.attempt, {
      ...(patchFile === undefined ? {} : { patchFile }),
      ...r.extra,
    });
  });
  writeFileSync(
    join(dir, "report.json"),
    JSON.stringify({ agent: { name: agent }, model: "claude-sonnet-5-5", suite, results }),
  );
  return dir;
}

describe("the blind review (0.22)", () => {
  const a = runDir("garuda", "garuda", [
    { id: "t1", attempt: 1, patch: patchOf("fix") },
    { id: "t1", attempt: 2, patch: patchOf("fix") },
    { id: "t2", attempt: 1, patch: patchOf("other"), extra: { passed: false } },
    { id: "t2", attempt: 2, extra: { stopReason: "error", costUsd: undefined } },
  ]);
  const b = runDir("cc", "claude-code", [
    // The same patch as Garuda's, but its index line names other blobs.
    { id: "t1", attempt: 1, patch: patchOf("fix").replace("1111111..2222222", "3333333..4444444") },
    { id: "t2", attempt: 1, patch: patchOf("cc fix"), extra: { costUsd: 1.5 } },
  ]);

  it("reviews each distinct passing patch once, and leaves out failed and error runs", async () => {
    const runs = [await loadReviewRun(a), await loadReviewRun(b)];
    expect(runs.map((r) => r.agent)).toEqual(["garuda", "claude-code"]);
    const items = await reviewItems(runs);
    expect(items.map((i) => [i.task, i.from])).toEqual([
      [
        "t1",
        [
          { run: 0, attempt: 1 },
          { run: 0, attempt: 2 },
          { run: 1, attempt: 1 },
        ],
      ],
      ["t2", [{ run: 1, attempt: 1 }]],
    ]);
    expect(items[0]?.patch).not.toContain("index ");
    expect(normalizePatch("index abc1234..def5678 100644\n+x")).toBe("+x");
  });

  it("keeps a seeded order, continues where it stopped, and adds a new item last", async () => {
    const runs = [await loadReviewRun(a), await loadReviewRun(b)];
    const items = await reviewItems(runs);
    const one = newReview(runs, items, 7);
    expect(newReview(runs, [...items].reverse(), 7).order).toEqual(one.order);
    expect(one.runs.map((r) => r.agent)).toEqual(["garuda", "claude-code"]);
    const first = items.find((i) => i.patchId === one.order[0]);
    const done: Decision = {
      patchId: first?.patchId as string,
      task: first?.task as string,
      verdict: "accept",
      ms: 1000,
      reference: false,
      at: "2026-11-26T00:00:00Z",
    };
    const later = { ...one, order: one.order.slice(0, 1), decisions: [done] };
    expect(pending(later, items).map((i) => i.patchId)).toEqual(one.order.slice(1));
    // The file round-trips through its schema; a broken one says where.
    expect(parseReviewFile(JSON.stringify(later))).toEqual(later);
    expect(() => parseReviewFile('{"version":1}')).toThrow(/review\.json/);
  });

  it("counts accepted patches, cost and review time per run folder", async () => {
    const runs = [await loadReviewRun(a), await loadReviewRun(b)];
    const items = await reviewItems(runs);
    const key = (task: string) => items.find((i) => i.task === task)?.patchId as string;
    const decisions: Decision[] = [
      { patchId: key("t1"), task: "t1", verdict: "accept", ms: 60_000, reference: true, at: "x" },
      { patchId: key("t2"), task: "t2", verdict: "edit", ms: 120_000, reference: false, at: "x" },
    ];
    const [g, c] = summarizeReview(runs, items, decisions, { seed: 1 });
    // Garuda: 3 scored runs (the error run left out), 2 passed, both with the accepted patch.
    expect(g).toMatchObject({
      agent: "garuda",
      attempted: 4,
      scored: 3,
      testsPassed: 2,
      accepted: 2,
      edited: 0,
      rejected: 0,
      unreviewed: 0,
      costUsd: 1.5,
      costIncomplete: true,
      costPerAccepted: 0.75,
      reviewMs: 120_000,
      medianReviewMs: 60_000,
      reviewMsPerAccepted: 60_000,
    });
    expect(g?.acceptRate?.rate).toBeCloseTo(2 / 3);
    // Claude Code: the shared patch counts here too; its own patch needed edits.
    expect(c).toMatchObject({
      agent: "claude-code",
      scored: 2,
      testsPassed: 2,
      accepted: 1,
      edited: 1,
      costUsd: 2,
      costIncomplete: false,
      costPerAccepted: 2,
      reviewMs: 180_000,
      reviewMsPerAccepted: 180_000,
    });
    // With no verdict yet, every passing patch is "not reviewed yet".
    const [none] = summarizeReview(runs, items, []);
    expect(none).toMatchObject({ accepted: 0, unreviewed: 2 });
    expect(none?.costPerAccepted).toBeUndefined();
    const md = reviewMarkdown(
      [g, c].filter((s) => s !== undefined),
      { ...newReview(runs, items, 7), decisions },
    );
    expect(md).toContain("| | garuda (claude-sonnet-5-5) | claude-code (claude-sonnet-5-5) |");
    expect(md).toContain("| **Accepted unchanged** | **2 (67%;");
    expect(md).toContain("| Cost per accepted patch | ≥ $0.75 | $2.00 |");
    expect(md).toContain("| Review time per accepted patch | 1.0 min | 3.0 min |");
    expect(md).toContain("looked at the upstream fix before 1 of the verdicts");
    expect(md).toContain(
      "a cluster bootstrap over 2 task(s): with so few tasks it is a rough guide.",
    );
  });

  it("shows review time only for a person at the terminal, and says who reviewed (0.22)", async () => {
    const runs = [await loadReviewRun(a), await loadReviewRun(b)];
    const items = await reviewItems(runs);
    const [first] = items;
    const decision: Decision = {
      patchId: first?.patchId as string,
      task: first?.task as string,
      verdict: "accept",
      ms: 9000,
      reference: false,
      at: "x",
    };
    const summaries = summarizeReview(runs, items, [decision]);
    const human = {
      ...newReview(runs, items, 7),
      decisions: [{ ...decision, input: "terminal" as const }],
    };
    expect(reviewTimesCount(human)).toBe(true);
    expect(reviewMarkdown(summaries, human)).toContain("Reviewed by a person:");
    expect(reviewMarkdown(summaries, human)).toContain("| Median review time per patch |");
    // Answers piped in, or a model's review: no review time, and the page says why.
    const piped = { ...human, decisions: [{ ...decision, input: "piped" as const }] };
    const model = { ...newReview(runs, items, 7, "model"), decisions: [decision] };
    const checked = { ...newReview(runs, items, 7, "model-checked"), decisions: [decision] };
    for (const review of [piped, model, checked]) {
      expect(reviewTimesCount(review)).toBe(false);
      const md = reviewMarkdown(summaries, review);
      expect(md).not.toContain("review time per");
      expect(md).not.toContain("Median review time");
      expect(md).toContain("Review time is not shown");
    }
    expect(reviewMarkdown(summaries, checked)).toContain(
      "Reviewed by an AI model, with each verdict checked by a person:",
    );
    // A review from before the field means a person; extra fields survive a resume.
    const old = JSON.parse(JSON.stringify(human));
    delete old.reviewer;
    old.decisions[0].aiVerdict = "edit";
    const parsed = parseReviewFile(JSON.stringify(old));
    expect(parsed.reviewer).toBeUndefined();
    expect(reviewTimesCount(parsed)).toBe(true);
    expect((parsed.decisions[0] as Record<string, unknown>).aiVerdict).toBe("edit");
    expect(() => parseReviewFile(JSON.stringify({ ...human, reviewer: "robot" }))).toThrow(
      /review\.json/,
    );
  });

  it("refuses a folder with no report, or a run of another suite", async () => {
    await expect(loadReviewRun(join(base, "none"))).rejects.toThrow(/no report\.json/);
    const other = runDir("basic", "garuda", [{ id: "b", attempt: 1 }], "basic");
    await expect(loadReviewRun(other)).rejects.toThrow(/a basic run/);
  });

  it("shows a patch's size, in colour only on a terminal", () => {
    const patch = patchOf("fix");
    expect(patchSize(patch)).toEqual({ files: 1, added: 1, removed: 1 });
    expect(colorDiff(patch, false)).toBe(patch);
    expect(colorDiff("+a\n-b\n@@ x", true)).toBe(
      "\x1b[32m+a\x1b[0m\n\x1b[31m-b\x1b[0m\n\x1b[36m@@ x\x1b[0m",
    );
  });
});
