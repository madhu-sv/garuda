import { mkdir, readFile } from "node:fs/promises";
import { dirname } from "node:path";
import { z } from "zod";
import { MEMORY_FILE, MEMORY_MAX_CHARS } from "../context/instructions.js";
import { resolveInRoot } from "../permissions/pathGuard.js";
import { Redactor } from "../session/redact.js";
import { writeFileAtomic } from "./atomicWrite.js";
import type { Tool } from "./types.js";

const input = z.object({
  fact: z
    .string()
    .min(3)
    .max(300)
    .describe("One short fact about this project, for example: 'Tests run with: pnpm test'."),
  replaces: z
    .array(z.string().min(3).max(300))
    .max(5)
    .optional()
    .describe(
      "Lines of the project memory that this fact makes wrong, copied from it, for example the old test command. They go when the user approves.",
    ),
});

const HEADER = [
  "# Garuda project memory",
  "",
  "Facts that Garuda learned about this project. They load into every new session.",
  "Edit or delete lines freely.",
  "",
  "",
].join("\n");

/**
 * remember: save a lasting fact about the project to .garuda/memory.md.
 * The next session loads the file into its system prompt, so the agent does not find
 * the same facts again. The current session keeps its system prompt unchanged (N2).
 */
export const rememberTool: Tool<z.infer<typeof input>> = {
  name: "remember",
  description: [
    "Save one lasting fact about this project to the project memory (.garuda/memory.md).",
    "Save only facts that stay true for the whole project and save work in later tasks:",
    "how to build and test, where things are, conventions. Example: 'Tests run with: node --test'.",
    "Never save what you found, fixed or changed in this task: that belongs in your answer, not in memory.",
    "Do not save guesses or secrets. The fact loads in the next session, not in this one.",
    "The user approves each fact.",
    "When a fact changes (the project moved from npm to pnpm), save the new fact and list the old line in replaces, so the memory never holds both.",
  ].join("\n"),
  inputSchema: input,
  readOnly: false,

  async describe({ fact, replaces }, { root }) {
    // A fact that changes replaces the old line (the "I moved" case): the question shows what goes.
    const current = await readMemory(root);
    const gone = supersededLines(current, clean(fact), replaces);
    return {
      target: { kind: "path", path: MEMORY_FILE },
      preview: [...gone.map((l) => `- ${l}`), `+ - ${clean(fact)}`].join("\n"),
    };
  },

  async run({ fact, replaces }, { root, permissions }) {
    // Resolve inside the root (review): .garuda or memory.md could be a symbolic link to a file
    // outside the project (~/.bashrc, ~/.ssh), and the plain join + write followed it. A link that
    // leaves the root throws here.
    const path = await resolveInRoot(root, MEMORY_FILE);
    const current = await readFile(path, "utf8").catch(() => "");
    const line = `- ${clean(fact)}`;
    const known = current.split("\n").map((l) => l.trim().toLowerCase());
    if (known.includes(line.toLowerCase())) return "The project memory already has this fact.";

    const gone = new Set(supersededLines(current, clean(fact), replaces));
    const kept =
      gone.size === 0
        ? current
        : current
            .split("\n")
            .filter((l) => !gone.has(l))
            .join("\n");
    const next = `${kept === "" ? HEADER : kept.endsWith("\n") ? kept : `${kept}\n`}${line}\n`;
    if (next.length > MEMORY_MAX_CHARS) {
      throw new Error(
        `The project memory is full (${MEMORY_MAX_CHARS} characters). Ask the user to clean up ${MEMORY_FILE}.`,
      );
    }
    const outside = await permissions.writeScopeDenial(path);
    if (outside !== undefined) throw new Error(`${outside}. Nothing was written.`);
    await mkdir(dirname(path), { recursive: true });
    await writeFileAtomic(path, next, { createOnly: current === "" });
    const replaced =
      gone.size === 0 ? "" : ` It replaces ${gone.size} older line(s): ${[...gone].join(" | ")}.`;
    return `Saved to ${MEMORY_FILE}. It loads in the next session.${replaced}`;
  },
};

/** The memory file's text, or "" (no file, or a link out of the root: run() refuses that). */
async function readMemory(root: string): Promise<string> {
  try {
    return await readFile(await resolveInRoot(root, MEMORY_FILE), "utf8");
  } catch {
    return "";
  }
}

/**
 * The fact's subject: the words before its first ":" ("Tests run with" in "Tests run with: pnpm
 * test"), in lower case. Only a subject of two words or more counts: "Tests:" or "Layout:" can
 * head several facts that are all true at once.
 */
export function factSubject(fact: string): string | undefined {
  const head = /^([^:]{3,60}):\s*\S/.exec(fact.trim())?.[1]?.trim().toLowerCase();
  if (head === undefined || head.split(/\s+/).length < 2) return undefined;
  return head;
}

/**
 * The memory lines a new fact makes wrong (exact lines of the file): the ones the model names in
 * `replaces`, and the ones with the same subject of two words or more ("Tests run with: npm test"
 * when the new fact is "Tests run with: pnpm test"). The approval question shows each one.
 */
export function supersededLines(
  current: string,
  fact: string,
  replaces: readonly string[] = [],
): string[] {
  const subject = factSubject(fact);
  const named = replaces.map((r) =>
    r
      .replace(/^\s*-\s+/, "")
      .replace(/\s+/g, " ")
      .trim()
      .toLowerCase(),
  );
  const out: string[] = [];
  for (const line of current.split("\n")) {
    if (!line.startsWith("- ")) continue;
    const text = line.slice(2).replace(/\s+/g, " ").trim();
    const lower = text.toLowerCase();
    if (lower === fact.toLowerCase()) continue;
    const byName = named.some((n) => n !== "" && (lower === n || lower.includes(n)));
    const bySubject = subject !== undefined && factSubject(text) === subject;
    if (byName || bySubject) out.push(line);
  }
  return out;
}

/** One line, no secrets. */
function clean(fact: string): string {
  return new Redactor().text(fact.replace(/\s+/g, " ").trim());
}
