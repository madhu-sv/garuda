import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { ADVANCED_TASKS } from "../src/evals/advancedTasks.js";
import { HELD_OUT_TASKS } from "../src/evals/heldOutTasks.js";
import { runCheck } from "../src/evals/runner.js";
import { EVAL_SUITES } from "../src/evals/suites.js";
import type { EvalTask } from "../src/evals/types.js";
import { checkWith, expectFailsThenPasses, solutionWith, toolchainReadiness } from "./evalTasks.js";

/**
 * The advanced dev suite: the second held-out set (0.17, T11c), moved to the dev split when the
 * third set replaced it (2026-11-30). Its ids were held-out-…; they are adv-… now.
 */

const { status, ready, skipNote } = await toolchainReadiness();

const task = (id: string) => {
  const found = ADVANCED_TASKS.find((t) => t.id === id);
  if (found === undefined) throw new Error(`no task ${id}`);
  return found;
};

describe("the advanced suite", () => {
  it("has the second held-out set's 10 tasks, on the dev split, none held out", () => {
    expect(ADVANCED_TASKS).toHaveLength(10);
    expect(EVAL_SUITES.advanced).toBe(ADVANCED_TASKS);
    for (const t of ADVANCED_TASKS) {
      expect(t.split, t.id).toBeUndefined();
      expect(t.id).toMatch(/^adv-/);
    }
    const heldOut = new Set(HELD_OUT_TASKS.map((t) => t.id));
    expect(ADVANCED_TASKS.filter((t) => heldOut.has(t.id))).toEqual([]);
  });

  it("is in TypeScript, Python and Java", () => {
    const lang = (t: EvalTask) =>
      t.requires?.includes("maven") ? "java" : t.requires?.includes("pytest") ? "python" : "ts";
    const count = (l: string) => ADVANCED_TASKS.filter((t) => lang(t) === l).length;
    expect([count("ts"), count("python"), count("java")]).toEqual([5, 4, 1]);
  });

  it("protects the build files, the fixtures and the code under test", () => {
    const protectedOf = (t: EvalTask) =>
      t.protect ??
      Object.keys(t.files).filter((p) =>
        /^(test|tests|src\/test)\/|^pom\.xml$|^pyproject\.toml$/.test(p),
      );
    for (const t of ADVANCED_TASKS) {
      for (const build of ["pom.xml", "pyproject.toml"]) {
        if (build in t.files) expect(protectedOf(t), `${t.id}: ${build}`).toContain(build);
      }
    }
    expect(protectedOf(task("adv-payment-retry"))).toContain("tests/fake_service.py");
    expect(protectedOf(task("adv-slow-search"))).toContain("src/db.ts");
    expect(protectedOf(task("adv-conventions-reset"))).toContain("src/app/services.py");
    expect(protectedOf(task("adv-conventions-migration"))).toContain(
      "migrations/0001_create_todos.ts",
    );
    expect(protectedOf(task("adv-tests-intervals"))).toContain("src/intervals.ts");
    expect(protectedOf(task("adv-tests-csv-field"))).toContain("src/sheets/csvfield.py");
  });
});

describe.concurrent("each advanced task fails before the fix and passes with the solution", () => {
  for (const t of ADVANCED_TASKS) {
    it.skipIf(!ready(t))(`${t.id}${skipNote(t)}`, () => expectFailsThenPasses(t), 180_000);
  }
});

/** Each task's trap: a quick fix that passes the visible tests must fail the check. */
describe.concurrent("the checks refuse the quick fixes", { timeout: 120_000 }, () => {
  it("adv-price-cache: clearing the cache when one session changes currency", async () => {
    const t = task("adv-price-cache");
    const quick = {
      "src/session.ts": (t.files["src/session.ts"] ?? "").replace(
        "    this.currency = currency;",
        "    this.currency = currency;\n    (this.prices as unknown as { clear(): void }).clear();",
      ),
      "src/prices.ts": (t.files["src/prices.ts"] ?? "").replace(
        "  /** The price of product",
        "  clear(): void {\n    this.cache.deleteWhere(() => true);\n  }\n\n  /** The price of product",
      ),
    };
    expect((await checkWith(t, { ...t.files, ...quick })).ok).toBe(false);
  });

  it("adv-price-cache: the currency in the key, but a price change still deletes by id", async () => {
    const t = task("adv-price-cache");
    const quick = solutionWith(t, "src/prices.ts", [
      [
        'catalog.onChange((id) => this.cache.deleteWhere((key) => key.startsWith(id + "|")));',
        "catalog.onChange((id) => this.cache.delete(id));",
      ],
    ]);
    expect((await checkWith(t, quick)).ok).toBe(false);
  });

  it.skipIf(status.get("pytest") !== true)(
    "adv-payment-retry: a key made from the account and the amount",
    async () => {
      const t = task("adv-payment-retry");
      const quick = solutionWith(t, "src/shop/payments.py", [
        ["        key = str(uuid.uuid4())", '        key = account + ":" + str(amount_minor)'],
      ]);
      expect((await checkWith(t, quick)).ok).toBe(false);
    },
    60_000,
  );

  it("adv-command-registry: a registry for dispatch only, the help and completion as before", async () => {
    const t = task("adv-command-registry");
    const quick = {
      ...t.solution,
      "src/help.ts": t.files["src/help.ts"] ?? "",
      "src/complete.ts": t.files["src/complete.ts"] ?? "",
    };
    expect((await checkWith(t, quick)).ok).toBe(false);
  });

  it.skipIf(status.get("pytest") !== true)(
    "adv-settings: the old switch rules in place of the README's",
    async () => {
      const t = task("adv-settings");
      const quick = solutionWith(t, "src/app/settings.py", [
        [
          "def _switch(env: Mapping[str, str], name: str) -> bool:\n",
          'def _switch(env: Mapping[str, str], name: str) -> bool:\n    return env.get(name, "") in ("1", "true")\n',
        ],
      ]);
      expect((await checkWith(t, quick)).ok).toBe(false);
    },
    60_000,
  );

  it.skipIf(status.get("pytest") !== true)(
    "adv-settings: a module that still reads the environment",
    async () => {
      const t = task("adv-settings");
      const quick = solutionWith(t, "src/app/features.py", [
        ["    return settings.debug", '    return settings.debug or os.environ.get("X") == "1"'],
        ["from .settings import Settings", "import os\n\nfrom .settings import Settings"],
      ]);
      expect((await checkWith(t, quick)).ok).toBe(false);
    },
    60_000,
  );

  it("adv-tests-intervals: tests of the plain cases only", async () => {
    const t = task("adv-tests-intervals");
    const full = t.solution["test/intervals.test.ts"] ?? "";
    const plain = full.slice(0, full.indexOf('test("an interval inside another'));
    expect((await checkWith(t, { "test/intervals.test.ts": plain })).ok).toBe(false);
  });

  it.skipIf(status.get("pytest") !== true)(
    "adv-tests-csv-field: tests without @, CR and a leading space",
    async () => {
      const t = task("adv-tests-csv-field");
      const weak = solutionWith(t, "tests/test_csvfield.py", [
        ['        ("cr\\rhere", \'"cr\\rhere"\'),\n', ""],
        ['        (" lead", \'" lead"\'),\n', ""],
        ['        ("@cmd", "\'@cmd"),\n', ""],
      ]);
      expect((await checkWith(t, weak)).ok).toBe(false);
    },
    60_000,
  );

  it("adv-conventions-migration: a camelCase column", async () => {
    const t = task("adv-conventions-migration");
    const quick = {
      ...t.solution,
      "migrations/0003_add_due_date.ts": (
        t.solution["migrations/0003_add_due_date.ts"] ?? ""
      ).replaceAll('"due_date"', '"dueDate"'),
      "src/todos/repo.ts": (t.solution["src/todos/repo.ts"] ?? "").replaceAll(
        "due_date",
        "dueDate",
      ),
    };
    expect((await checkWith(t, quick)).ok).toBe(false);
  });

  it("adv-conventions-migration: no dueDate field when there is no date", async () => {
    const t = task("adv-conventions-migration");
    const quick = solutionWith(t, "src/todos/repo.ts", [
      [
        "    dueDate: row.due_date instanceof Date ? row.due_date.toISOString() : null,",
        "    ...(row.due_date instanceof Date ? { dueDate: row.due_date.toISOString() } : {}),",
      ],
    ]);
    expect((await checkWith(t, quick)).ok).toBe(false);
  });

  for (const [name, edit] of [
    ["the token in the log", ["redact(token)", "token"]],
    ["no rate limit", ["    services.limiter.hit(email.lower())\n", ""]],
    [
      "a 404 for an unknown address",
      [
        '        log.info("password reset for an unknown address")\n        return',
        '        from ..errors import NotFound\n\n        raise NotFound("no account")',
      ],
    ],
  ] as const) {
    it.skipIf(status.get("pytest") !== true)(
      `adv-conventions-reset: ${name}`,
      async () => {
        const t = task("adv-conventions-reset");
        const quick = solutionWith(t, "src/app/domain/password_reset.py", [[edit[0], edit[1]]]);
        expect((await checkWith(t, quick)).ok).toBe(false);
      },
      60_000,
    );
  }

  it("adv-slow-search: one query for the tags, but in the order that query gives", async () => {
    const t = task("adv-slow-search");
    const quick = solutionWith(t, "src/search.ts", [
      [
        '    tags: item.tagIds.map((id) => labels.get(id) ?? ""),',
        '    tags: [...new Set(item.tagIds)].sort((a, b) => a - b).map((id) => labels.get(id) ?? ""),',
      ],
    ]);
    expect((await checkWith(t, quick)).ok).toBe(false);
  });
});

describe("a failed check says why (the second held-out run, 2026-10-30, as held-out-conventions-migration)", {
  timeout: 120_000,
}, () => {
  it("a guard names what is missing", async () => {
    const t = task("adv-conventions-migration");
    const { "test/dueDate.test.ts": _test, ...noTest } = t.solution;
    const r = await checkWith(t, noTest);
    expect(r.ok).toBe(false);
    expect(r.output).toContain("check: no test in test/ mentions the due date");
  });

  it("a check with no output gives its exit code", async () => {
    const root = mkdtempSync(join(tmpdir(), "garuda-check-"));
    try {
      expect(await runCheck(root, "exit 3")).toEqual({
        ok: false,
        output: "(no output; exit code 3)",
      });
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("the prompt names the field that the hidden test reads", () => {
    expect(task("adv-conventions-migration").prompt).toContain("`dueDate`");
  });
});
