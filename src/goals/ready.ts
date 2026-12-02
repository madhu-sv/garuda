import { expandAllowlist } from "../net/allowlist.js";
import { inWriteScope, scopeEntryProblem } from "../permissions/writeScope.js";
import type { GoalCheck, GoalFile, GoalMeta } from "./goalFile.js";

/**
 * The readiness check (docs/lld/goals.md, step 1): a use case together with the global goal, and the
 * seven rules that a program can decide. Pure: the caller loads the files and the skill names. The
 * `goal-ready` interview (step 2) asks the user until `problems` is empty.
 */

/** A risk under "What must not break": its text, and the check that covers it, if any. */
export interface Risk {
  text: string;
  check?: string;
  /** "No check: <reason>". */
  noCheck?: string;
  /** From goals.md. */
  global: boolean;
}

/** A use case with the global goal merged in. */
export interface MergedGoal {
  name: string;
  title: string;
  outcome: string;
  examples: string;
  risks: Risk[];
  /** "None: …": the change touches nothing that exists. */
  noRisks?: string;
  checks: (GoalCheck & { required: boolean })[];
  writeScope?: string[];
  network?: string[];
  budget: NonNullable<GoalMeta["budget"]>;
  skills: NonNullable<GoalMeta["skills"]>;
  limits: string;
  openQuestions: string;
}

export interface ReadyResult {
  goal: MergedGoal;
  /** Empty: ready to approve. Each names the rule and the file. */
  problems: string[];
}

const bullets = (text: string): string[] =>
  text
    .split(/\n(?=\s*[-*]\s)/)
    .map((b) =>
      b
        .replace(/^\s*[-*]\s+/, "")
        .replace(/\s+/g, " ")
        .trim(),
    )
    .filter((b) => b !== "");

/** The risks of a "What must not break" section, or its "None: …" line. */
export function parseRisks(
  section: string | undefined,
  global: boolean,
): { risks: Risk[]; none?: string } {
  const text = (section ?? "").trim();
  const none = /^none:\s*(\S[\s\S]*)$/i.exec(text);
  if (none !== null) return { risks: [], none: (none[1] as string).trim() };
  return {
    risks: bullets(text).map((b) => {
      const check = /check:\s*`([a-z0-9][a-z0-9-]*)`/i.exec(b)?.[1];
      const noCheck = /no check:\s*(\S.*)$/i.exec(b)?.[1];
      return {
        text: b,
        global,
        ...(check === undefined ? {} : { check }),
        ...(noCheck === undefined ? {} : { noCheck: noCheck.trim() }),
      };
    }),
  };
}

/** A command that stays one command in the worktree: one line, no `cd` out of it. */
export function checkCommandProblem(run: string): string | undefined {
  if (/[\r\n]/.test(run)) return "is more than one line";
  if (/(^|[;&|]\s*)cd\s+(\/|~|\.\.)/.test(run)) return "changes to a folder outside the worktree";
  return undefined;
}

const emptyAnswer = (text: string | undefined) =>
  text === undefined || /^(\(none\)|none\.?|-)?$/i.test(text.trim());

/**
 * Merge a use case with the global goal, and check the seven rules. Where both files set a limit,
 * the use case may only narrow it; a wider one is a problem, and the global one stays.
 */
export function readyCheck(
  useCase: GoalFile,
  global: GoalFile | undefined,
  /** The skills that exist. Absent: rule 4 is not checked (no skills loaded). */
  skillNames?: readonly string[],
): ReadyResult {
  const problems: string[] = [];
  const file = `goals/${useCase.name}_goals.md`;
  for (const p of useCase.problems) problems.push(`${file}: ${p}`);
  for (const p of global?.problems ?? []) problems.push(`goals/goals.md: ${p}`);
  const u = useCase.meta;
  const g = global?.meta ?? {};

  // Checks: the global ones, then the use case's; the same id twice must be the same command.
  const checks: MergedGoal["checks"] = [];
  for (const [source, list] of [
    ["goals/goals.md", g.checks ?? []],
    [file, u.checks ?? []],
  ] as const) {
    for (const c of list) {
      const prev = checks.find((x) => x.id === c.id);
      if (prev !== undefined) {
        if (prev.run !== c.run) {
          problems.push(`${source}: the check "${c.id}" is also in goals.md with another command.`);
        }
        continue;
      }
      checks.push({ ...c, required: c.required ?? true });
    }
  }

  // Write scope: a use case may narrow the global one, never widen it.
  let writeScope = u.write_scope ?? g.write_scope;
  if (u.write_scope !== undefined && g.write_scope !== undefined) {
    const wider = u.write_scope.filter((e) => !inWriteScope(e, g.write_scope as string[]));
    if (wider.length > 0) {
      problems.push(
        `${file}: write_scope goes past the global one in goals.md: ${wider.join(", ")}.`,
      );
      writeScope = g.write_scope;
    }
  }
  // Network: the same.
  let network = u.network ?? g.network;
  if (u.network !== undefined && g.network !== undefined) {
    const allowed = expandAllowlist(g.network).hosts;
    const wider = expandAllowlist(u.network).hosts.filter((h) => !allowed.includes(h));
    if (wider.length > 0) {
      problems.push(`${file}: network goes past the global one in goals.md: ${wider.join(", ")}.`);
      network = g.network;
    }
  }
  // Budget: the smaller of each limit.
  const budget: MergedGoal["budget"] = {};
  for (const key of ["minutes", "cost_usd", "rounds"] as const) {
    const values = [g.budget?.[key], u.budget?.[key]].filter((v): v is number => v !== undefined);
    if (values.length > 0) budget[key] = Math.min(...values);
  }

  const own = parseRisks(useCase.sections["what must not break"], false);
  const shared = parseRisks(global?.sections["what must not break"], true);
  const risks = [...shared.risks, ...own.risks];
  const goal: MergedGoal = {
    name: useCase.name,
    title: u.title ?? useCase.name,
    outcome: useCase.sections.outcome ?? "",
    examples: useCase.sections.examples ?? "",
    risks,
    ...(own.none === undefined ? {} : { noRisks: own.none }),
    checks,
    ...(writeScope === undefined ? {} : { writeScope }),
    ...(network === undefined ? {} : { network }),
    budget,
    skills: [...(g.skills ?? []), ...(u.skills ?? [])],
    limits: [global?.sections.limits, useCase.sections.limits].filter(Boolean).join("\n"),
    openQuestions: useCase.sections["open questions"] ?? "",
  };

  // Rule 1: an outcome, an example, and what must not break.
  if (goal.outcome === "") problems.push(`${file}: rule 1: "## Outcome" is empty.`);
  if (goal.examples === "") problems.push(`${file}: rule 1: "## Examples" has no example.`);
  if (own.risks.length === 0 && own.none === undefined) {
    problems.push(
      `${file}: rule 1: "## What must not break" is empty. List the risks, or write "None: <why>".`,
    );
  }
  // Rule 2: each risk names a check that exists, or says why it has none.
  const ids = new Set(checks.map((c) => c.id));
  for (const r of risks) {
    const where = r.global ? "goals/goals.md" : file;
    if (r.check !== undefined) {
      if (!ids.has(r.check)) {
        problems.push(
          `${where}: rule 2: the risk "${r.text}" names the check "${r.check}", which is not in the checks.`,
        );
      }
    } else if (r.noCheck === undefined) {
      problems.push(
        `${where}: rule 2: the risk "${r.text}" needs "Check: \`<id>\`" or "No check: <why>".`,
      );
    }
  }
  // Rule 3: a required check, and each one a single command in the worktree.
  if (!checks.some((c) => c.required)) problems.push(`${file}: rule 3: no required check.`);
  for (const c of checks) {
    const why = checkCommandProblem(c.run);
    if (why !== undefined) problems.push(`${file}: rule 3: the check "${c.id}" ${why}.`);
  }
  // Rule 4: each skill exists.
  if (skillNames !== undefined) {
    for (const s of goal.skills) {
      if (!skillNames.includes(s.name))
        problems.push(`${file}: rule 4: there is no skill "${s.name}".`);
    }
  }
  // Rule 5: the limits are valid.
  for (const entry of writeScope ?? []) {
    const why = scopeEntryProblem(entry);
    if (why !== undefined) problems.push(`${file}: rule 5: write_scope: ${why}.`);
  }
  for (const p of expandAllowlist(network ?? []).problems)
    problems.push(`${file}: rule 5: network: ${p}`);
  // Rule 6: no open question.
  if (!emptyAnswer(goal.openQuestions)) {
    problems.push(`${file}: rule 6: "## Open questions" must be empty or "(none)" before a run.`);
  }
  // Rule 7: a whole budget.
  const missing = (["minutes", "cost_usd", "rounds"] as const).filter(
    (k) => budget[k] === undefined,
  );
  if (missing.length > 0) {
    problems.push(
      `${file}: rule 7: the budget has no ${missing.join(", ")} (here or in goals.md).`,
    );
  }
  return { goal, problems };
}

/** The global file's own problems: its order names use cases that exist, each once. */
export function globalProblems(
  global: GoalFile | undefined,
  useCases: readonly string[],
): string[] {
  if (global === undefined) return [];
  const out = global.problems.map((p) => `goals/goals.md: ${p}`);
  const order = global.meta.order ?? [];
  for (const name of order) {
    if (!useCases.includes(name))
      out.push(
        `goals/goals.md: "order" names "${name}", but goals/${name}_goals.md does not exist.`,
      );
  }
  const twice = order.filter((n, i) => order.indexOf(n) !== i);
  if (twice.length > 0)
    out.push(`goals/goals.md: "order" names ${[...new Set(twice)].join(", ")} more than once.`);
  return out;
}
