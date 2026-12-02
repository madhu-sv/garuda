import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { parse as parseToml } from "smol-toml";
import { z } from "zod";

/**
 * Goal files (docs/lld/goals.md, step 1). Goals live in `<root>/goals/`: an optional global
 * `goals.md` and one `<use-case>_goals.md` per use case. A file is Markdown with a TOML front matter
 * between `+++` lines (TOML, not YAML: Garuda already reads TOML with smol-toml, and needs no new
 * dependency for lists of tables). The files hold what the user wants, never run state.
 */

export const GOALS_DIR = "goals";
export const GLOBAL_GOAL_FILE = "goals.md";
export const USE_CASE_SUFFIX = "_goals.md";
const USE_CASE_NAME = /^[a-z0-9][a-z0-9-]{0,63}$/;

const checkSpec = z.strictObject({
  id: z.string().regex(/^[a-z0-9][a-z0-9-]{0,39}$/, "a check id is a-z, 0-9 and hyphens"),
  run: z.string().min(1),
  required: z.boolean().optional(),
});

const metaSchema = z.strictObject({
  title: z.string().min(1).optional(),
  write_scope: z.array(z.string()).optional(),
  network: z.array(z.string()).optional(),
  budget: z
    .strictObject({
      minutes: z.number().positive().optional(),
      cost_usd: z.number().positive().optional(),
      rounds: z.number().int().min(1).max(50).optional(),
    })
    .optional(),
  checks: z.array(checkSpec).optional(),
  skills: z
    .array(z.strictObject({ name: z.string().min(1), reason: z.string().min(1) }))
    .optional(),
  /** goals.md only: the use cases in the order to run them. */
  order: z.array(z.string()).optional(),
});

export type GoalMeta = z.infer<typeof metaSchema>;
export type GoalCheck = z.infer<typeof checkSpec>;

/** The sections a goal file can have, by their heading in lower case. */
export const SECTIONS = [
  "outcome",
  "examples",
  "what must not break",
  "limits",
  "open questions",
] as const;

export interface GoalFile {
  /** The use case's name (`csv-export`), or "goals" for the global file. */
  name: string;
  path: string;
  global: boolean;
  meta: GoalMeta;
  /** The text under each `## Heading`, by the heading in lower case. */
  sections: Record<string, string>;
  /** What did not parse: the file is not ready while any is here. */
  problems: string[];
}

/** Parse one goal file's text. Never throws: problems go into the result. */
export function parseGoalFile(text: string, path: string, name: string, global: boolean): GoalFile {
  const problems: string[] = [];
  let meta: GoalMeta = {};
  let body = text;
  const front = /^\+\+\+[ \t]*\r?\n([\s\S]*?)\r?\n\+\+\+[ \t]*(\r?\n|$)/.exec(text);
  if (front !== null) {
    body = text.slice(front[0].length);
    try {
      const parsed = metaSchema.safeParse(parseToml(front[1] as string));
      if (parsed.success) meta = parsed.data;
      else problems.push(`The front matter: ${z.prettifyError(parsed.error).replace(/\n/g, " ")}`);
    } catch (error) {
      problems.push(`The front matter is not TOML: ${(error as Error).message.split("\n")[0]}`);
    }
  } else if (/^---\s*\n/.test(text)) {
    problems.push("The front matter must be TOML between +++ lines, not YAML between --- lines.");
  }
  if (!global && meta.order !== undefined) {
    problems.push('"order" belongs in goals.md, not in a use case.');
  }
  return { name, path, global, meta, sections: sectionsOf(body), problems };
}

/** The text under each `## Heading`, trimmed. A heading that repeats adds to the first. */
export function sectionsOf(body: string): Record<string, string> {
  const out: Record<string, string> = {};
  let current: string | undefined;
  for (const line of body.split(/\r?\n/)) {
    const heading = /^##\s+(.+?)\s*$/.exec(line);
    if (heading !== null) {
      current = (heading[1] as string).toLowerCase();
      out[current] ??= "";
      continue;
    }
    if (current !== undefined) out[current] = `${out[current]}${line}\n`;
  }
  for (const key of Object.keys(out)) out[key] = (out[key] as string).trim();
  return out;
}

/** The goal files of a project: the global one (if any) and the use cases, by name. */
export interface GoalFiles {
  global?: GoalFile;
  useCases: GoalFile[];
  /** Files in goals/ whose names do not fit: they are not goals. */
  ignored: string[];
}

export async function loadGoalFiles(root: string): Promise<GoalFiles> {
  const dir = join(root, GOALS_DIR);
  let names: string[];
  try {
    names = (await readdir(dir)).sort();
  } catch {
    return { useCases: [], ignored: [] };
  }
  const out: GoalFiles = { useCases: [], ignored: [] };
  for (const file of names) {
    if (!file.endsWith(".md")) continue;
    const path = join(dir, file);
    if (file === GLOBAL_GOAL_FILE) {
      out.global = parseGoalFile(await readFile(path, "utf8"), path, "goals", true);
      continue;
    }
    const name = file.endsWith(USE_CASE_SUFFIX) ? file.slice(0, -USE_CASE_SUFFIX.length) : "";
    if (!USE_CASE_NAME.test(name)) {
      out.ignored.push(file);
      continue;
    }
    out.useCases.push(parseGoalFile(await readFile(path, "utf8"), path, name, false));
  }
  return out;
}
