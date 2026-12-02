import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { goalsCommand } from "../src/cli/goalsCommand.js";
import { loadGoalFiles, parseGoalFile } from "../src/goals/goalFile.js";
import { checkCommandProblem, globalProblems, readyCheck } from "../src/goals/ready.js";

/** Goals, step 1 (docs/lld/goals.md): the files, the merge with goals.md, and the seven rules. */

const base = realpathSync(mkdtempSync(join(tmpdir(), "garuda-goals-")));
afterAll(() => rmSync(base, { recursive: true, force: true }));

const READY = `+++
title = "CSV export for the orders report"
write_scope = ["src/reports/", "test/reports/"]
network = ["npm"]
budget = { minutes = 60, cost_usd = 3.0, rounds = 6 }

[[checks]]
id = "unit"
run = "npm test -- test/reports"

[[checks]]
id = "types"
run = "npx tsc --noEmit -p ."

[[skills]]
name = "csv-conventions"
reason = "The team's rules for quoting and dates."
+++

## Outcome
GET /reports/orders.csv returns the same rows as the JSON report, with a header.

## Examples
- 2 orders, one with a comma in the name → 3 lines; the name in double quotes.

## What must not break
- Existing data: the JSON report stays the same. Check: \`unit\`
- State between calls: two exports in a row give the same file. Check: \`unit\`
- Ownership: no check is possible here. No check: the export reads, it never writes.

## Open questions
(none)
`;

const GLOBAL = `+++
write_scope = ["src/", "test/"]
network = ["npm"]
budget = { minutes = 90, cost_usd = 2.0 }
order = ["csv-export"]

[[checks]]
id = "lint"
run = "npx biome check ."
+++

## Outcome
A reporting service that never changes data it reads.

## What must not break
- Existing data: no migration runs. Check: \`lint\`
`;

const parse = (text: string, global = false) =>
  parseGoalFile(
    text,
    global ? "goals/goals.md" : "goals/x_goals.md",
    global ? "goals" : "csv-export",
    global,
  );

describe("goal files (step 1)", () => {
  it("parses TOML front matter and the sections; YAML front matter is a problem", () => {
    const g = parse(READY);
    expect(g.problems).toEqual([]);
    expect(g.meta.checks?.map((c) => c.id)).toEqual(["unit", "types"]);
    expect(g.meta.budget).toEqual({ minutes: 60, cost_usd: 3, rounds: 6 });
    expect(g.sections.outcome).toContain("GET /reports/orders.csv");
    expect(parse("---\ntitle: x\n---\n## Outcome\nx").problems[0]).toContain("TOML between +++");
    expect(parse("+++\ntitle = \n+++\n").problems[0]).toContain("not TOML");
    expect(parse('+++\nstatus = "done"\n+++\n').problems[0]).toContain("front matter");
  });

  it("a ready use case with the global goal: checks add up, the narrower limit wins", () => {
    const r = readyCheck(parse(READY), parse(GLOBAL, true), ["csv-conventions"]);
    expect(r.problems).toEqual([]);
    expect(r.goal.checks.map((c) => c.id)).toEqual(["lint", "unit", "types"]);
    expect(r.goal.writeScope).toEqual(["src/reports/", "test/reports/"]);
    expect(r.goal.budget).toEqual({ minutes: 60, cost_usd: 2, rounds: 6 });
    expect(r.goal.risks).toHaveLength(4);
    expect(r.goal.risks[0]?.global).toBe(true);
  });

  it("a use case cannot loosen the global goal's limits", () => {
    const wide = READY.replace('["src/reports/", "test/reports/"]', '["src/", "scripts/"]').replace(
      'network = ["npm"]',
      'network = ["npm", "example.com"]',
    );
    const r = readyCheck(parse(wide), parse(GLOBAL, true), ["csv-conventions"]);
    expect(r.problems).toEqual([
      "goals/csv-export_goals.md: write_scope goes past the global one in goals.md: scripts/.",
      "goals/csv-export_goals.md: network goes past the global one in goals.md: example.com.",
    ]);
    expect(r.goal.writeScope).toEqual(["src/", "test/"]);
  });

  it("names each of the seven rules", () => {
    const bad = `+++
write_scope = ["."]
network = ["not a host"]
budget = { minutes = 10 }

[[checks]]
id = "unit"
run = "cd .. && npm test"
required = false

[[skills]]
name = "nope"
reason = "x"
+++

## What must not break
- Existing data: the old rows stay. Check: \`missing\`
- Identity: two users with one name.

## Open questions
- Which date format?
`;
    const text = readyCheck(parse(bad), undefined, []).problems.join("\n");
    for (const rule of [1, 2, 3, 4, 5, 6, 7]) expect(text).toContain(`rule ${rule}:`);
    expect(text).toContain('"## Outcome" is empty');
    expect(text).toContain('names the check "missing"');
    expect(text).toContain('needs "Check: `<id>`" or "No check: <why>"');
    expect(text).toContain("no required check");
    expect(text).toContain("changes to a folder outside the worktree");
    expect(text).toContain('there is no skill "nope"');
    expect(text).toContain("the whole worktree");
    expect(text).toContain("the budget has no cost_usd, rounds");
  });

  it('"None: <why>" is an answer; an empty section is not', () => {
    const none = READY.replace(
      /## What must not break[\s\S]*?## Open/,
      "## What must not break\nNone: the change adds a new file and changes nothing else.\n\n## Open",
    );
    expect(readyCheck(parse(none), undefined, ["csv-conventions"]).problems).toEqual([]);
    const empty = READY.replace(
      /## What must not break[\s\S]*?## Open/,
      "## What must not break\n\n## Open",
    );
    expect(readyCheck(parse(empty), undefined, ["csv-conventions"]).problems.join()).toContain(
      "rule 1",
    );
  });

  it("check commands: one line, no cd out of the worktree", () => {
    expect(checkCommandProblem("npm test")).toBeUndefined();
    expect(checkCommandProblem("cd packages/a && npm test")).toBeUndefined();
    expect(checkCommandProblem("npm test\nrm -rf x")).toBe("is more than one line");
    expect(checkCommandProblem("cd ~/other && make")).toBe(
      "changes to a folder outside the worktree",
    );
    expect(checkCommandProblem("make; cd / && ls")).toBe(
      "changes to a folder outside the worktree",
    );
  });

  it("the global order names use cases that exist, once", () => {
    const g = parse(
      GLOBAL.replace('order = ["csv-export"]', 'order = ["csv-export", "gone", "csv-export"]'),
      true,
    );
    expect(globalProblems(g, ["csv-export"])).toEqual([
      'goals/goals.md: "order" names "gone", but goals/gone_goals.md does not exist.',
      'goals/goals.md: "order" names csv-export more than once.',
    ]);
    expect(parse('+++\norder = ["a"]\n+++\n').problems).toEqual([
      '"order" belongs in goals.md, not in a use case.',
    ]);
  });

  it("garuda goals: lists the use cases with their verdicts, and one goal's problems", async () => {
    const root = join(base, "p1");
    mkdirSync(join(root, "goals"), { recursive: true });
    writeFileSync(join(root, "goals/goals.md"), GLOBAL);
    writeFileSync(
      join(root, "goals/csv-export_goals.md"),
      READY.replace(/\[\[skills\]\][\s\S]*?\n\+\+\+/, "+++"),
    );
    writeFileSync(join(root, "goals/half_goals.md"), "## Outcome\nSomething.\n");
    writeFileSync(join(root, "goals/Notes.md"), "not a goal");
    const files = await loadGoalFiles(root);
    expect(files.useCases.map((u) => u.name)).toEqual(["csv-export", "half"]);
    expect(files.ignored).toEqual(["Notes.md"]);
    const out: string[] = [];
    const say = {
      event: () => {},
      info: (t: string) => out.push(t),
      warn: () => {},
      error: (t: string) => out.push(t),
    };
    const home = join(base, "home");
    mkdirSync(home, { recursive: true });
    expect(await goalsCommand(root, undefined, say, home)).toBe(1);
    const list = out.join("\n");
    expect(list).toContain("✓ csv-export: CSV export for the orders report · ready");
    expect(list).toMatch(/✗ half: half · \d+ problem\(s\)/);
    expect(list).toContain("goals/Notes.md is not a goal");
    out.length = 0;
    expect(await goalsCommand(root, "csv-export", say, home)).toBe(0);
    expect(await goalsCommand(root, "nope", say, home)).toBe(1);
    expect(out.join("\n")).toContain('There is no goal "nope"');
    expect(await goalsCommand(join(base, "empty"), undefined, say, home)).toBe(0);
  });
});
