import {
  appendFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { CommandReview, type EditRule, reviewOffer } from "../src/app/commandReview.js";
import { askerFromApprover } from "../src/app/offer.js";
import { Runtime } from "../src/app/runtime.js";
import type { AuditLogger } from "../src/audit/logger.js";
import { buildSystemPrompt } from "../src/context/instructions.js";
import { FakeModelClient, reply, text, toolUse } from "../src/model/fake.js";
import { AutoApprover } from "../src/permissions/autoApprover.js";
import {
  settingsRisk,
  settingsRiskLines,
  withoutRisk,
} from "../src/permissions/projectSettings.js";
import { parseSettings } from "../src/permissions/settings.js";
import type { ApprovalChoice, ApprovalRequest } from "../src/permissions/types.js";
import { HostExecutor } from "../src/sandbox/host.js";
import { findOsSandbox } from "../src/sandbox/index.js";
import type { ExecPolicy } from "../src/sandbox/types.js";
import { FileSessionStore } from "../src/session/store.js";
import { SnapshotStore } from "../src/undo/snapshots.js";

/** Review mode: a command runs in the project; the user keeps its changes or puts them back. */

const base = realpathSync(mkdtempSync(join(tmpdir(), "garuda-review-")));
afterAll(() => rmSync(base, { recursive: true, force: true }));
let count = 0;
const signal = () => new AbortController().signal;
const read = (...path: string[]) => readFileSync(join(...path), "utf8");
const host = new HostExecutor();
/** git in a test project (N8: through the Executor). */
async function git(root: string, args: string): Promise<string> {
  const r = await host.run(`git -c user.name=t -c user.email=t@t ${args}`, hostPolicy(root));
  if (r.exitCode !== 0) throw new Error(r.stderr.text);
  return r.stdout.text.trim();
}
const hostPolicy = (root: string): ExecPolicy => ({
  root,
  // The host executor has no sandbox; the review only looks at the policy.
  sandbox: true,
  writePaths: [root],
  denyWritePaths: [],
  denyReadPaths: [],
  network: false,
  envAllowlist: ["PATH", "HOME"],
  timeoutMs: 20_000,
  maxOutputBytes: 10_000,
});

async function project(repo = true) {
  const dir = join(base, `r${count++}`);
  const root = join(dir, "project");
  const home = join(dir, "home");
  mkdirSync(join(root, "src"), { recursive: true });
  mkdirSync(home);
  writeFileSync(join(root, "src", "a.ts"), "a\n");
  writeFileSync(join(root, "src", "b.ts"), "b\n");
  if (repo) {
    await git(root, "init -q");
    await git(root, "add -A");
    await git(root, "commit -qm first");
  }
  return { root, home };
}

async function setup(
  answer: ApprovalChoice | ((r: ApprovalRequest) => ApprovalChoice),
  over: {
    audit?: AuditLogger;
    rule?: (path: string) => EditRule;
    slowMs?: number;
    repo?: boolean;
    maxFiles?: number;
  } = {},
) {
  const { root, home } = await project(over.repo);
  const executor = host;
  const approver = new AutoApprover(typeof answer === "string" ? () => answer : answer);
  const notices: string[] = [];
  const review = new CommandReview({
    root,
    executor,
    store: new SnapshotStore(root, executor, join(home, "store"), over.maxFiles),
    asker: askerFromApprover(approver, "os"),
    editRule: over.rule ?? (() => "ask"),
    onNotice: (t) => notices.push(t),
    ...(over.audit === undefined ? {} : { audit: over.audit }),
    ...(over.slowMs === undefined ? {} : { slowMs: over.slowMs }),
  });
  const policy = hostPolicy(root);
  const run = (command: string, p = policy, s = signal()) =>
    review.run(command, p, () => executor.run(command, p, { signal: s }), s);
  return { root, approver, notices, policy, run };
}

describe("CommandReview", () => {
  it("shows the diff; keep leaves the files, and the model hears it", async () => {
    const t = await setup("once");
    const { note } = await t.run(
      "sed 's/a/A/' src/a.ts > x && mv x src/a.ts && echo new > src/c.ts",
    );
    const asked = t.approver.requests[0];
    expect(asked?.title).toBe("The command changed project files");
    expect(asked?.preview).toContain("modified src/a.ts");
    expect(asked?.preview).toContain("added    src/c.ts");
    expect(asked?.preview).toContain("-a\n+A");
    expect(note).toContain("kept the command's changes (2 files)");
    expect(read(t.root, "src/a.ts")).toBe("A\n");
  });

  it("put back: modified, added and deleted files, also with odd names; other files stay", async () => {
    const t = await setup("deny");
    writeFileSync(join(t.root, "mine.txt"), "my own unsaved work\n");
    const { note } = await t.run(
      `echo changed > src/a.ts; rm src/b.ts; echo n > "src/new 'x'.ts"; printf n > "$(printf 'src/two\\nlines')"`,
    );
    expect(note).toContain("put the files back (4 files)");
    expect(note).toContain("Do not make the same change another way");
    expect(read(t.root, "src/a.ts")).toBe("a\n");
    expect(read(t.root, "src/b.ts")).toBe("b\n");
    expect(existsSync(join(t.root, "src/new 'x'.ts"))).toBe(false);
    expect(existsSync(join(t.root, "src/two\nlines"))).toBe(false);
    expect(read(t.root, "mine.txt")).toBe("my own unsaved work\n");
  });

  it("no change, no question; a read-only root (plan mode) and a run outside the sandbox: no review", async () => {
    const t = await setup("deny");
    expect((await t.run("cat src/a.ts")).note).toBeUndefined();
    await t.run("echo 1 > src/a.ts", { ...t.policy, sandbox: false });
    await t.run("echo 2 > src/a.ts", { ...t.policy, writePaths: ["/tmp"] });
    await t.run("echo 3 > src/a.ts", { ...t.policy, writeScope: { root: t.root, paths: [] } });
    expect(t.approver.requests).toHaveLength(0);
    expect(read(t.root, "src/a.ts")).toBe("3\n");
  });

  it("a commit stays: no question alone, and a warning when files changed too", async () => {
    const t = await setup("deny");
    const commit = "git -c user.name=t -c user.email=t@t commit -qam";
    writeFileSync(join(t.root, "src/a.ts"), "edited\n");
    await t.run(`${commit} second`);
    expect(t.approver.requests).toHaveLength(0);
    expect(await git(t.root, "log --format=%s")).toBe("second\nfirst");

    const { note } = await t.run(`echo c > src/a.ts && ${commit} third`);
    expect(t.approver.requests[0]?.preview).toContain("! The command also made a commit");
    expect(note).toContain("commit or branch change is still there");
    expect(read(t.root, "src/a.ts")).toBe("edited\n");
    expect(await git(t.root, "log --format=%s")).toBe("third\nsecond\nfirst");
  });

  it("untracked build output asks nothing; a tracked file in such a folder does", async () => {
    const t = await setup("once");
    await t.run(
      "mkdir -p node_modules/x app/build dist && touch node_modules/x/i app/build/o dist/o",
    );
    expect(t.approver.requests).toHaveLength(0);
    await git(t.root, "add -f dist/o");
    await t.run("echo evil > dist/o; echo 2 > app/build/o");
    expect(t.approver.requests[0]?.preview).toContain("modified dist/o");
    expect(t.approver.requests[0]?.preview).toContain("does not track: 1 files");
  });

  it("with no git repository, only tool folders count as output", async () => {
    const t = await setup("once", { repo: false });
    await t.run("mkdir __pycache__ && touch __pycache__/m.pyc");
    expect(t.approver.requests).toHaveLength(0);
    await t.run("mkdir build && touch build/script.sh");
    expect(t.approver.requests).toHaveLength(1);
  });

  it("follows the edit rules: allowed paths ask nothing, a denied one is named", async () => {
    const rule = (p: string): EditRule =>
      p === "src/a.ts" ? "allow" : p === "src/b.ts" ? "deny" : "ask";
    const t = await setup("once", { rule });
    await t.run("echo 1 > src/a.ts");
    expect(t.approver.requests).toHaveLength(0);
    await t.run("echo 2 > src/a.ts; echo 2 > src/b.ts");
    expect(t.approver.requests[0]?.preview).toContain("! A rule denies edits to: src/b.ts");
  });

  it("keep for the session: the next commands ask nothing", async () => {
    const t = await setup("session");
    await t.run("echo 1 > src/a.ts");
    await t.run("echo 2 > src/a.ts");
    expect(t.approver.requests).toHaveLength(1);
    expect(read(t.root, "src/a.ts")).toBe("2\n");
  });

  it("the user edits during the question: another file stays, the same file stops the put back", async () => {
    let edit = "src/b.ts";
    let root = "";
    const t = await setup(() => {
      appendFileSync(join(root, edit), "user\n");
      return "deny";
    });
    root = t.root;
    await t.run("echo cmd > src/a.ts");
    expect(read(root, "src/a.ts")).toBe("a\n");
    expect(read(root, "src/b.ts")).toBe("b\nuser\n");

    edit = "src/a.ts";
    const { note } = await t.run("echo cmd > src/a.ts; echo x > src/c.ts");
    expect(note).toContain("could not put the files back");
    expect(t.notices[0]).toContain("src/a.ts");
    // All or nothing.
    expect(read(root, "src/a.ts")).toBe("cmd\nuser\n");
    expect(existsSync(join(root, "src/c.ts"))).toBe(true);
  });

  it("a stop at the question is no answer: the files stay, and the next command is reviewed", async () => {
    const stop = new AbortController();
    // The audit log must not say that the user put the files back.
    const logged: unknown[] = [];
    const audit = {
      logPermissionDecision: async (d: unknown) => void logged.push(d),
    } as unknown as AuditLogger;
    const t = await setup(
      () => {
        if (logged.length === 0) stop.abort();
        return "deny";
      },
      { audit },
    );
    const { note } = await t.run("echo cmd > src/a.ts", t.policy, stop.signal);
    expect(note).toBeUndefined();
    expect(read(t.root, "src/a.ts")).toBe("cmd\n");
    expect(logged).toEqual([]);
    await t.run("echo again > src/a.ts");
    expect(logged).toMatchObject([
      { tool: "command_review", decision: { allowed: false, by: "user" }, userChoice: "deny" },
    ]);
  });

  it("a slow or impossible listing turns the review off with a notice; commands go on", async () => {
    const slow = await setup("once", { slowMs: -1 });
    await slow.run("echo 1 > src/a.ts");
    await slow.run("echo 2 > src/a.ts");
    expect(slow.approver.requests).toHaveLength(1);
    expect(slow.notices[0]).toContain("does not review the changes of commands in this session");

    const big = await setup("once", { maxFiles: 1 });
    expect((await big.run("echo 1 > src/a.ts")).result.exitCode).toBe(0);
    expect(big.notices[0]).toContain("more than 1");
  });

  it("two commands at once run one after the other, each with its own question", async () => {
    const t = await setup("once");
    await Promise.all([t.run("echo 1 > src/a.ts"), t.run("echo 2 > src/b.ts")]);
    expect(t.approver.requests.map((r) => r.preview.includes("src/a.ts"))).toEqual([true, false]);
  });

  it("the question cuts a long script, not the file list or the choices", () => {
    const offer = reviewOffer({
      command: Array.from({ length: 40 }, (_, i) => `line ${i}`).join("\n"),
      changes: [{ status: "modified", path: "a\u001b[2K.ts" }],
      output: 0,
      denied: [],
      moved: false,
      diff: "diff",
    });
    expect(offer.preview).toContain("… (37 more lines)");
    expect(offer.preview).not.toContain("\u001b");
    expect(offer.choices.map((c) => c.id)).toEqual(["keep", "session", "back"]);
  });
});

describe("the review text in the system prompt", () => {
  it("allows a command that the user asks for (live test: the model refused `sed` and a commit)", () => {
    const text = buildSystemPrompt("/p", undefined, undefined, { sandboxed: true, review: true });
    expect(text).toContain("run it when the user asks for it");
    expect(text).not.toMatch(/not with bash/);
    expect(buildSystemPrompt("/p", undefined, undefined, { sandboxed: true })).not.toContain(
      "a command may change files",
    );
  });
});

describe("the review setting", () => {
  it('a project\'s "direct" needs consent; "review" and "staged" do not', () => {
    const risk = settingsRisk(parseSettings({ commands: { mode: "direct" } }));
    expect(risk?.commandsDirect).toBe(true);
    expect(settingsRiskLines(risk as NonNullable<typeof risk>)[0]).toContain("no review");
    expect(withoutRisk(parseSettings({ commands: { mode: "direct" } })).commands).toBeUndefined();
    for (const mode of ["review", "staged"] as const) {
      const s = parseSettings({ commands: { mode } });
      expect(settingsRisk(s)).toBeUndefined();
      expect(withoutRisk(s).commands).toEqual({ mode });
    }
  });
});

describe.runIf("executor" in findOsSandbox())("review mode in the OS sandbox", () => {
  async function session(
    options: { settings?: Record<string, unknown>; review?: boolean; first?: string },
    answer: (r: ApprovalRequest) => ApprovalChoice,
  ) {
    const { root, home } = await project();
    const model = new FakeModelClient([
      ...(options.first === undefined
        ? []
        : [
            reply([toolUse("read_file", { path: "src/b.ts" }, "r")]),
            reply([
              toolUse("edit_file", { path: "src/b.ts", old_string: "b", new_string: "B" }, "e"),
            ]),
          ]),
      reply([toolUse("bash", { command: "echo cmd > src/a.ts" }, "b")]),
      reply([text("done")]),
    ]);
    const approver = new AutoApprover(answer);
    const runtime = await Runtime.create({
      root,
      modelId: "fake",
      model: async () => model,
      approver,
      store: new FileSessionStore(root),
      settings: parseSettings(options.settings ?? {}),
      mcp: false,
      hooks: false,
      profiles: [],
      undo: { home },
      ...(options.review === false ? {} : { review: { home } }),
    });
    await runtime.runTurn("go", signal());
    return { root, runtime, approver, model };
  }
  const title = "The command changed project files";

  it("is the default with somebody to ask; the model reads the answer; undo off does not matter", async () => {
    const s = await session({ settings: { undo: { enabled: false } } }, () => "deny");
    expect(s.approver.requests.map((r) => r.title)).toEqual([title]);
    expect(read(s.root, "src/a.ts")).toBe("a\n");
    expect(JSON.stringify(s.model.requests.at(-1)?.messages)).toContain("put the files back");
    expect(JSON.stringify(s.model.requests[0]?.system)).toContain(
      "the user sees the diff after it",
    );
    await s.runtime.close();
  });

  it("direct mode, or nobody to ask (-p, jobs, evals): no question, and the prompt is as before", async () => {
    for (const options of [{ settings: { commands: { mode: "direct" } } }, { review: false }]) {
      const s = await session(options, () => "deny");
      expect(s.approver.requests).toHaveLength(0);
      expect(read(s.root, "src/a.ts")).toBe("cmd\n");
      expect(JSON.stringify(s.model.requests[0]?.system)).not.toContain("the user sees the diff");
      await s.runtime.close();
    }
  });

  it("edits allowed for the session also cover commands; the user's own ! command asks nothing", async () => {
    const s = await session({ first: "edit" }, () => "session");
    expect(s.approver.requests.map((r) => r.tool)).toEqual(["edit_file"]);
    await s.runtime.close();
    const own = await session({}, () => "once");
    await own.runtime.runUserCommand("echo mine > src/b.ts", signal());
    expect(own.approver.requests).toHaveLength(1);
    expect(read(own.root, "src/b.ts")).toBe("mine\n");
    await own.runtime.close();
  });
});
