import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { BUILD_NOTE, lastPromptPlanned, Runtime } from "../src/app/runtime.js";
import { runCommand } from "../src/cli/chat/commands.js";
import { modeSwitchText, modeToggler, statusOf } from "../src/cli/chat/controller.js";
import { noColor } from "../src/cli/chat/markdown.js";
import { modeText } from "../src/cli/chat/plan.js";
import { ChatStore } from "../src/cli/chat/store.js";
import { footerModes, modeWord } from "../src/cli/chat/ui.js";
import {
  GOALS_NOTE_MARK,
  goalReadySkillFile,
  goalStatus,
  isGoalFile,
} from "../src/goals/interview.js";
import { FakeModelClient, reply, text, toolUse } from "../src/model/fake.js";
import type { ToolResultBlock } from "../src/model/types.js";
import { PermissionEngine, PLAN_MODE_DENIAL } from "../src/permissions/engine.js";
import { parseSettings } from "../src/permissions/settings.js";
import type {
  AgentMode,
  ApprovalChoice,
  ApprovalRequest,
  Approver,
  CallTarget,
} from "../src/permissions/types.js";
import { FileSessionStore } from "../src/session/store.js";
import { parseSkill } from "../src/skills/load.js";

/** Goals step 2 (docs/lld/goals.md): SuperAgent mode and the goal-ready interview. */

const base = realpathSync(mkdtempSync(join(tmpdir(), "garuda-superagent-")));
afterAll(() => rmSync(base, { recursive: true, force: true }));
const signal = new AbortController().signal;

class Recorder implements Approver {
  readonly requests: ApprovalRequest[] = [];
  constructor(private readonly answer: ApprovalChoice = "once") {}
  async ask(request: ApprovalRequest): Promise<ApprovalChoice> {
    this.requests.push(request);
    return this.answer;
  }
}

const file = (path: string): CallTarget => ({ kind: "path", path });

function engine(mode: AgentMode, allow: string[] = []) {
  const approver = new Recorder();
  const permissions = new PermissionEngine({
    root: "/repo",
    approver,
    isolation: "os",
    settings: parseSettings({ permissions: { allow } }),
    mode: () => mode,
  });
  const check = (tool: string, readOnly: boolean, target?: CallTarget) =>
    permissions.check(
      target === undefined ? { tool, readOnly } : { tool, readOnly, info: { target, preview: "" } },
      signal,
    );
  return { approver, permissions, check };
}

describe("SuperAgent mode: the permission engine", () => {
  it("asks for goal files; denies every other change with no question, as plan mode", async () => {
    const { approver, check, permissions } = engine("goals", [
      "write_file",
      "edit_file",
      "remember",
    ]);
    // A goal file goes on to the usual question (here an allow rule answers it).
    expect(await check("write_file", false, file("goals/csv-export_goals.md"))).toMatchObject({
      allowed: true,
    });
    expect(await check("edit_file", false, file("goals/goals.md"))).toMatchObject({
      allowed: true,
    });
    // Every other write is denied, also with an allow rule, and nobody is asked.
    for (const path of ["src/a.ts", "goals/notes.md", "goals/sub/x_goals.md", "goals.md"]) {
      expect(await check("write_file", false, file(path))).toMatchObject({
        allowed: false,
        reason: PLAN_MODE_DENIAL,
      });
    }
    expect(await check("remember", false, { kind: "input", json: "{}" })).toMatchObject({
      allowed: false,
    });
    // Reads and sandboxed commands work; commands cannot write the project.
    expect(await check("read_file", true, file("src/a.ts"))).toMatchObject({ allowed: true });
    expect(await check("bash", false, { kind: "command", command: "ls" })).toMatchObject({
      allowed: true,
    });
    expect(permissions.execPolicy(1_000).writePaths).not.toContain("/repo");
    expect(approver.requests).toHaveLength(0);
  });

  it("a goal file write with no rule asks the user", async () => {
    const { approver, check } = engine("goals");
    await check("write_file", false, file("goals/csv-export_goals.md"));
    expect(approver.requests).toHaveLength(1);
  });

  it("names goal files exactly", () => {
    expect(isGoalFile("/repo", "goals/goals.md")).toBe(true);
    expect(isGoalFile("/repo", "/repo/goals/a-b_goals.md")).toBe(true);
    expect(isGoalFile("/repo", "goals/../src/x_goals.md")).toBe(false);
    expect(isGoalFile("/repo", "goals/Notes_goals.md")).toBe(false);
    expect(isGoalFile("/repo", "other/goals/x_goals.md")).toBe(false);
  });
});

describe("SuperAgent mode: the interview", () => {
  it("skills/goal-ready/SKILL.md is the interview's text, and Garuda's skill reader reads it", () => {
    const shipped = readFileSync(
      join(import.meta.dirname, "..", "skills", "goal-ready", "SKILL.md"),
      "utf8",
    );
    expect(shipped).toBe(goalReadySkillFile());
    const skill = parseSkill(shipped, {
      entry: "goal-ready",
      dir: "skills/goal-ready",
      shown: "skills/goal-ready",
      source: "user",
    });
    if (typeof skill === "string") throw new Error(skill);
    expect(skill.name).toBe("goal-ready");
    expect(skill.description).toContain("one question at a time");
  });

  it("each turn carries the rules and the goals now; a goal file's write returns the check", async () => {
    const root = join(base, "turns");
    mkdirSync(join(root, "src"), { recursive: true });
    writeFileSync(join(root, "src/a.ts"), "export const a = 1;\n");
    const goal = [
      "+++",
      'title = "A"',
      "budget = { minutes = 10, cost_usd = 1.0, rounds = 3 }",
      "[[checks]]",
      'id = "unit"',
      'run = "npm test"',
      "+++",
      "## Outcome",
      "a is 2.",
      "## Examples",
      "- a → 2",
      "## What must not break",
      "None: a new constant.",
      "",
    ].join("\n");
    const model = new FakeModelClient([
      reply([text("What should a be? Reply y to accept 2.")]),
      reply([toolUse("write_file", { path: "goals/a_goals.md", content: goal }, "w1")]),
      reply([text("goals/a_goals.md is ready.")]),
      reply([text("Building.")]),
    ]);
    const runtime = await Runtime.create({
      root,
      modelId: "fake",
      model: async () => model,
      approver: new Recorder("once"),
      store: new FileSessionStore(root),
      settings: parseSettings({ executor: "host" }),
      mcp: false,
      hooks: false,
      commands: false,
      profiles: [],
      mode: "goals",
    });
    expect(runtime.extras()).toContain("SuperAgent mode");
    await runtime.runTurn("Make a equal 2.", signal);
    const first = JSON.stringify(model.requests[0]?.messages.at(-1));
    expect(first).toContain(GOALS_NOTE_MARK);
    expect(first).toContain("Ask one question per answer");
    expect(first).toContain("There are no goal files yet.");

    await runtime.runTurn("y", signal);
    const result = model.requests[2]?.messages.at(-1)?.content[0] as ToolResultBlock;
    expect(result.content).toContain("Readiness check (garuda goals):");
    expect(result.content).toContain("- a: ready");
    expect(readFileSync(join(root, "goals/a_goals.md"), "utf8")).toBe(goal);
    // The second turn's note has the goals as they were then.
    expect(JSON.stringify(model.requests[1]?.messages.at(-1))).toContain("There are no goal files");

    // Out of the mode: the first build turn says so.
    expect(lastPromptPlanned(model.requests[2]?.messages ?? [])).toBe(true);
    runtime.setMode("build");
    await runtime.runTurn("Now build it.", signal);
    expect(model.requests[3]?.messages.at(-1)?.content).toEqual([
      { type: "text", text: "Now build it." },
      { type: "text", text: `<garuda_note>${BUILD_NOTE}</garuda_note>` },
    ]);
    runtime.executor.shutdown();
  });

  it("goalStatus lists each use case with ready or its problems", async () => {
    const root = join(base, "status");
    mkdirSync(join(root, "goals"), { recursive: true });
    writeFileSync(join(root, "goals/half_goals.md"), "## Outcome\nx\n");
    const status = await goalStatus(root);
    expect(status).toMatch(/^- half: \d+ problem\(s\)/);
    expect(status).toContain('rule 1: "## Examples" has no example.');
  });
});

describe("SuperAgent mode: the chat", () => {
  it("/superagent enters it, with a request; Shift+Tab and /build leave it; the footer says so", async () => {
    const root = join(base, "chat");
    mkdirSync(root, { recursive: true });
    const runtime = await Runtime.create({
      root,
      modelId: "fake",
      model: async () => new FakeModelClient([]),
      approver: new Recorder(),
      store: new FileSessionStore(root),
      settings: parseSettings({ executor: "host" }),
      mcp: false,
      hooks: false,
      commands: false,
      profiles: [],
    });
    const store = new ChatStore(statusOf(runtime), { paint: noColor });
    const context = { runtime, renderer: store, sessionPath: (id: string) => id };
    expect(await runCommand("/superagent add CSV export", context)).toEqual({
      prompt: "add CSV export",
    });
    expect(runtime.mode).toBe("goals");
    expect(statusOf(runtime).mode).toBe("goals");
    expect(modeText(runtime)).toMatch(/^SuperAgent mode: /);
    expect(footerModes({ mode: "goals" }, false)).toEqual([{ mode: "goals", label: "" }]);
    expect(modeWord("goals", false)).toBe("SUPERAGENT");
    expect(modeWord("goals", true)).toBe("SuperAgent mode");
    // Shift+Tab from SuperAgent mode goes to build, then toggles build and plan.
    const toggle = modeToggler(store, runtime);
    toggle();
    expect(runtime.mode).toBe("build");
    toggle();
    expect(runtime.mode).toBe("plan");
    expect(modeSwitchText("goals")).toMatch(/^SuperAgent mode: /);
    await runCommand("/superagent", context);
    expect(runtime.mode).toBe("goals");
    await runCommand("/build", context);
    expect(runtime.mode).toBe("build");
    runtime.executor.shutdown();
  });
});
