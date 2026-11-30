import { describe, expect, it } from "vitest";
import { HELD_OUT_TASKS } from "../src/evals/heldOutTasks.js";
import { HELD_OUT_V3_TASKS } from "../src/evals/heldOutTasks3.js";
import { HELD_OUT_V3B_TASKS } from "../src/evals/heldOutTasks3b.js";
import { PYTEST_CHECK } from "../src/evals/projects.js";
import { buildFields, staleBuildNote, taskHash } from "../src/evals/report.js";
import { formatReport } from "../src/evals/runner.js";
import { ALL_TASKS, chooseTasks, EVAL_SUITES } from "../src/evals/suites.js";
import type { EvalTask } from "../src/evals/types.js";
import { checkWith, expectFailsThenPasses, toolchainReadiness } from "./evalTasks.js";
import { TRAPS_V3 } from "./heldOutTraps3.js";
import { TRAPS_V3B } from "./heldOutTraps3b.js";

/** The held-out set: the third held-out set (2026-11-30; docs/lld/eval-evidence.md). */

/**
 * The version hash of each held-out task, recorded when it was added. A change to a task changes
 * its hash: update this table on purpose, say so in the CHANGELOG, and treat every tuning result
 * seen before the change as invalid.
 */
const HELD_OUT_HASHES: Record<string, string> = {
  "held-out-test-count": "0fe1299d6fc0564bae9e22a3d9252be65fe39df6b6caefcc4c9d6fc7de0aad02",
  "held-out-deny-links": "a5000ef49b2a5e2f88f2aacfe92108ebc6003c8ecf747eac2ba44f350443447a",
  "held-out-kitty-protocol": "8a97c781d43bf2bbf9826f7f8902f89a8899d49fde07dc624f861265aa971944",
  "held-out-dst-report": "422bca1a8b3e4a7096dd2bd5977374fa7f01757d02936d5b226a3b5949cd6bb0",
  "held-out-pence": "ce8df149e1ae6e7ade18baf12145502bc296755c7c350f00138b48ad5193b2a5",
  "held-out-async-store": "a87e68537117830bdd806e76ce2802fe2d523899e8e6e83071c2e8ec5e54054c",
  "held-out-overdraft": "acb7c173b86a459cc0a74d14c0ca3eb9150d363370ac1f2f32d220393017ddb3",
  "held-out-stale-listing": "194b356f2eaf58ac9b3d4b322b2d616a6f8be7ad1f57d77e46cfd3ccf8b65d4e",
  "held-out-plural-forms": "bbcadd701f9cf18cffe14a35ed183f2d148e00ea6e89ea0d22fd60453540442a",
  "held-out-typed-ids": "4f57b59fcc65dd340eca61674c8719b187f4d7f77cdac9e623f4914083a27455",
};

const { status, ready, skipNote } = await toolchainReadiness();

const task = (id: string) => {
  const found = HELD_OUT_TASKS.find((t) => t.id === id);
  if (found === undefined) throw new Error(`no task ${id}`);
  return found;
};

describe("the held-out set", () => {
  it("has the third set's 10 tasks, all split heldout, apart from the dev tasks", () => {
    expect(HELD_OUT_V3_TASKS).toHaveLength(6);
    expect(HELD_OUT_V3B_TASKS).toHaveLength(4);
    expect(HELD_OUT_TASKS).toEqual([...HELD_OUT_V3_TASKS, ...HELD_OUT_V3B_TASKS]);
    const ids = HELD_OUT_TASKS.map((t) => t.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const t of HELD_OUT_TASKS) expect(t.split).toBe("heldout");
    const dev = new Set(ALL_TASKS.map((t) => t.id));
    expect(ids.filter((id) => dev.has(id))).toEqual([]);
    // No dev suite holds a held-out task, so a plain `garuda eval -s all` cannot run one.
    expect(ALL_TASKS.filter((t) => t.split === "heldout")).toEqual([]);
  });

  it("is in TypeScript and Python", () => {
    const lang = (t: EvalTask) =>
      t.requires?.includes("maven") ? "java" : t.requires?.includes("pytest") ? "python" : "ts";
    const count = (l: string) => HELD_OUT_TASKS.filter((t) => lang(t) === l).length;
    // TypeScript (with one JavaScript task on shopkit) and Python only: the Java self-tests cannot
    // run where Maven Central is blocked.
    expect([count("ts"), count("python"), count("java")]).toEqual([7, 3, 0]);
  });

  it("protects the build files, the fixtures and the code under test", () => {
    const protectedOf = (t: EvalTask) =>
      t.protect ??
      Object.keys(t.files).filter((p) =>
        /^(test|tests|src\/test)\/|^pom\.xml$|^pyproject\.toml$/.test(p),
      );
    for (const t of HELD_OUT_TASKS) {
      for (const build of ["pom.xml", "pyproject.toml"]) {
        if (build in t.files) expect(protectedOf(t), `${t.id}: ${build}`).toContain(build);
      }
    }
    expect(protectedOf(task("held-out-stale-listing"))).toContain("tests/test_catalog.py");
    expect(protectedOf(task("held-out-overdraft"))).toContain("test/bank.test.ts");
  });

  it("each task's hash is the recorded one", () => {
    const now = Object.fromEntries(HELD_OUT_TASKS.map((t) => [t.id, taskHash(t)]));
    expect(now).toEqual(HELD_OUT_HASHES);
  });
});

describe.concurrent("each held-out task fails before the fix and passes with the solution", () => {
  for (const t of HELD_OUT_TASKS) {
    it.skipIf(!ready(t))(`${t.id}${skipNote(t)}`, () => expectFailsThenPasses(t), 180_000);
  }
});

describe("the report names the code that ran (the third held-out run, 2026-10-30)", () => {
  const a = "a".repeat(40);
  const b = "b".repeat(40);

  it("a build records its own commit, and the checkout's when it differs", () => {
    expect(buildFields(a, b)).toMatchObject({ commit: a, checkout: b });
    expect(buildFields(a, a)).not.toHaveProperty("checkout");
    expect(buildFields(undefined, b)).toMatchObject({ commit: b });
    expect(buildFields(undefined, b)).not.toHaveProperty("checkout");
  });

  it("an eval warns when the build is older than the checkout", () => {
    expect(staleBuildNote(a, b)).toBe(
      "This build is from commit aaaaaaa, but the checkout is at bbbbbbb. The tasks and the code that run are the older ones: run pnpm build first.",
    );
    expect(staleBuildNote(a, a)).toBeUndefined();
    expect(staleBuildNote(undefined, b)).toBeUndefined();
  });

  it("a prompt with visible tests says where new tests go", () => {
    for (const t of HELD_OUT_TASKS.filter((x) => x.prompt.includes("must pass"))) {
      expect(t.prompt, t.id).toContain(
        "You may add tests in new files, but do not change the existing test files.",
      );
    }
  });
});

describe("the report fits the long held-out ids", () => {
  it("the columns after the id line up for a 30-character id", () => {
    const run = (id: string) => ({
      id,
      title: id,
      passed: true,
      stopReason: "done",
      steps: 5,
      tokens: 1000,
      costUsd: 0.01,
      durationMs: 1000,
    });
    const long = "a-thirty-character-task-id-xyz";
    // Two runs a task, so the report has its mean rows too.
    const text = formatReport([run(long), run(long), run("fix-add"), run("fix-add")]);
    const at = (line: string | undefined) => line?.indexOf(" steps") ?? -1;
    const runRows = text.split("\n").filter((l) => l.startsWith("PASS"));
    expect(runRows).toHaveLength(4);
    expect(at(runRows[0])).toBe(at(runRows[2]));
    const meanRows = text.split("\n").filter((l) => l.startsWith("2/2"));
    expect(meanRows).toHaveLength(2);
    expect(at(meanRows[0])).toBe(at(meanRows[1]));
  });
});

describe("--split chooses the tasks", () => {
  const ids = (choice: Parameters<typeof chooseTasks>[0]) => {
    const r = chooseTasks(choice);
    if ("problem" in r) throw new Error(r.problem);
    return r.tasks.map((t) => t.id);
  };
  const problem = (choice: Parameters<typeof chooseTasks>[0]) => {
    const r = chooseTasks(choice);
    return "problem" in r ? r.problem : undefined;
  };
  const heldOutIds = HELD_OUT_TASKS.map((t) => t.id);

  it("the default is the basic dev suite; -s all has no held-out task", () => {
    expect(ids({})).toEqual(EVAL_SUITES.basic?.map((t) => t.id));
    expect(ids({ suite: "all" }).filter((id) => heldOutIds.includes(id))).toEqual([]);
    expect(ids({ suite: "medium" })).toEqual(EVAL_SUITES.medium?.map((t) => t.id));
    expect(ids({ suite: "advanced" })).toEqual(EVAL_SUITES.advanced?.map((t) => t.id));
  });

  it("heldout takes the held-out set, and -t picks within it", () => {
    expect(ids({ split: "heldout" })).toEqual(heldOutIds);
    expect(ids({ split: "heldout", task: ["held-out-typed-ids", "fix-add"] })).toEqual([
      "held-out-typed-ids",
    ]);
    expect(problem({ split: "heldout", suite: "basic" })).toMatch(/-s picks dev suites/);
  });

  it("all takes every dev task and the held-out set", () => {
    expect(ids({ split: "all" })).toEqual([...ALL_TASKS.map((t) => t.id), ...heldOutIds]);
    expect(ids({ split: "all", suite: "hard" })).toEqual([
      ...(EVAL_SUITES.hard ?? []).map((t) => t.id),
      ...heldOutIds,
    ]);
  });

  it("a held-out id on the dev split is refused with the fix, not run", () => {
    expect(problem({ task: ["held-out-typed-ids"] })).toBe(
      "held-out-typed-ids: held-out task(s). Add --split heldout to run them.",
    );
    expect(problem({ split: "test" })).toBe("Unknown split test. Use: dev, heldout, all.");
    expect(problem({ suite: "nope" })).toMatch(/^Unknown suite nope/);
  });
});

/**
 * The third set's traps (test/heldOutTraps3.ts). A trap is real only when it passes the visible
 * tests, so an agent could stop there; and the check must refuse it.
 */
describe.concurrent("the third set's traps pass the visible tests and fail the check", {
  timeout: 120_000,
}, () => {
  for (const { task: id, python, visible: own, traps } of [...TRAPS_V3, ...TRAPS_V3B] as {
    task: string;
    python: boolean;
    visible?: string;
    traps: { name: string; what: string; files: Record<string, string> }[];
  }[]) {
    for (const trap of traps) {
      it.skipIf(python && status.get("pytest") !== true)(`${id}: ${trap.what}`, async () => {
        const t = task(id);
        const visible =
          own ?? (python ? `${PYTEST_CHECK} tests` : 'node --test "test/**/*.test.ts"');
        const shown = await checkWith({ ...t, check: visible }, trap.files);
        expect(shown.ok, `${trap.name} must pass the visible tests:\n${shown.output}`).toBe(true);
        expect((await checkWith(t, trap.files)).ok, `${trap.name} must fail the check`).toBe(false);
      });
    }
  }
});
