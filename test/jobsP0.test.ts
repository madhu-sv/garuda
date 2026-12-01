import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { hostname, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { Runtime } from "../src/app/runtime.js";
import {
  finishJob,
  type PreparedJob,
  prepareJob,
  recoverPlan,
  testsBefore,
} from "../src/cli/jobCommand.js";
import { jobsCommand } from "../src/cli/jobsCommand.js";
import { CostGuard, maxRequestCost } from "../src/jobs/budget.js";
import { claimJob, claimPath, claimState } from "../src/jobs/claim.js";
import { jobStatusText, retryJob, shownStatus, stopJob } from "../src/jobs/control.js";
import { createJob } from "../src/jobs/create.js";
import { git } from "../src/jobs/git.js";
import {
  approveLimits,
  changedLimits,
  type Job,
  loadJob,
  planChecks,
  saveJob,
  settleJob,
} from "../src/jobs/job.js";
import { decideVerdict, verdictText } from "../src/jobs/proof.js";
import { commitJob } from "../src/jobs/worktree.js";
import { FakeModelClient, reply, text, toolUse } from "../src/model/fake.js";
import { AutoApprover } from "../src/permissions/autoApprover.js";
import { JOB_DENIAL } from "../src/permissions/engine.js";
import { HostExecutor } from "../src/sandbox/host.js";
import { FileSessionStore } from "../src/session/store.js";

/** Wishlist P0 1 (docs/lld/jobs-p0.md): the claim, the phases, job control and recovery. */

const base = realpathSync(mkdtempSync(join(tmpdir(), "garuda-jobsp0-")));
afterAll(() => rmSync(base, { recursive: true, force: true }));
let n = 0;
const host = new HostExecutor();
class SandboxedHost extends HostExecutor {
  override readonly isolation = "os" as unknown as "none";
}
let lastError = "";
const quiet = {
  event: () => {},
  info: () => {},
  warn: () => {},
  error: (t: string) => {
    lastError = t;
  },
};
const DEAD_PID = 2_147_000_000;

function write(top: string, files: Record<string, string>) {
  for (const [path, content] of Object.entries(files)) {
    const file = join(top, path);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, content);
  }
}

async function repo(): Promise<{ root: string; home: string }> {
  const dir = join(base, `r${n++}`);
  const root = join(dir, "project");
  const home = join(dir, "home");
  mkdirSync(root, { recursive: true });
  mkdirSync(home, { recursive: true });
  write(root, {
    "src/math.js": "export const add = (a, b) => a - b;\n",
    ".gitignore": ".garuda/sessions/\n",
    ".garuda/settings.json": JSON.stringify({ executor: "host" }),
  });
  const g = (...args: string[]) => git(host, root, args);
  await g("init", "-q", "-b", "main");
  await g("config", "user.email", "dev@example.com");
  await g("config", "user.name", "Dev");
  await g("add", "-A");
  await g("commit", "-q", "-m", "start");
  return { root, home };
}

const PLAN = [
  "1. Change src/math.js: + instead of -.",
  "",
  "```permissions",
  "edit_file(src/math.js)",
  "```",
].join("\n");

async function newJob(): Promise<{ root: string; home: string; id: string }> {
  const { root, home } = await repo();
  const created = await createJob({
    root,
    executor: new SandboxedHost(),
    approver: new AutoApprover("once"),
    plan: { request: "Fix add", plan: PLAN, sessionId: "s1" },
    modelId: "fake",
    home,
    signal: new AbortController().signal,
  });
  if (!created.ok) throw new Error(created.text);
  // No review request: the fake model gets only the turn's calls.
  created.job.review = false;
  await saveJob(created.job);
  return { root, home, id: created.job.id };
}

async function runtimeFor(prepared: PreparedJob, root: string, model: FakeModelClient) {
  return Runtime.create({
    root: prepared.root,
    modelId: "fake",
    model: async () => model,
    approver: new AutoApprover("deny"),
    store: new FileSessionStore(root),
    settings: prepared.settings,
    unattended: { reason: JOB_DENIAL, onDeny: () => {} },
    mcp: false,
    hooks: false,
    profiles: [],
  });
}

const editModel = () =>
  new FakeModelClient([
    reply([toolUse("read_file", { path: "src/math.js" }, "r1")]),
    reply([
      toolUse("edit_file", { path: "src/math.js", old_string: "a - b", new_string: "a + b" }, "e1"),
    ]),
    reply([text("Fixed add.")]),
  ]);

async function prepared(root: string, id: string, recovery?: PreparedJob["recover"] | "plain") {
  const p = await prepareJob(
    root,
    id,
    undefined,
    quiet,
    host,
    {},
    undefined,
    recovery === undefined || recovery === "plain"
      ? undefined
      : { choice: recovery === "resume" ? undefined : recovery },
  );
  if (typeof p === "number") throw new Error(`exit ${p}: ${lastError}`);
  return p;
}

const commitsOnBranch = async (root: string, job: Job) =>
  Number(
    (await git(host, root, ["rev-list", "--count", `${job.base}..${job.branch}`])).stdout.trim(),
  );

/** A crash: the run's claim stays, with a process that no longer exists. */
function crash(root: string, id: string): void {
  writeFileSync(
    claimPath(root, id),
    JSON.stringify({ pid: DEAD_PID, host: hostname(), startedAt: "then", token: "x" }),
  );
}

describe("the claim (P0 1)", () => {
  it("two runners that start at once get one job between them", async () => {
    const { root, id } = await newJob();
    const [a, b] = await Promise.all([claimJob(root, id), claimJob(root, id)]);
    expect([a.ok, b.ok].filter(Boolean)).toHaveLength(1);
    const winner = a.ok ? a.claim : b.ok ? b.claim : undefined;
    expect(claimState(root, id)).toBe("held");
    winner?.release();
    expect(existsSync(claimPath(root, id))).toBe(false);
  });

  it("takes over a stale claim on this host; never one from another host", async () => {
    const { root, id } = await newJob();
    crash(root, id);
    expect(claimState(root, id)).toBe("stale");
    const taken = await claimJob(root, id);
    expect(taken.ok).toBe(true);
    if (taken.ok) taken.claim.release();
    writeFileSync(
      claimPath(root, id),
      JSON.stringify({ pid: DEAD_PID, host: "another-mac", startedAt: "then", token: "y" }),
    );
    expect(claimState(root, id)).toBe("elsewhere");
    expect((await claimJob(root, id)).ok).toBe(false);
  });

  it("garuda run refuses a job that another runner holds", async () => {
    const { root, id } = await newJob();
    const held = await claimJob(root, id);
    const errors: string[] = [];
    const code = await prepareJob(
      root,
      id,
      undefined,
      { ...quiet, error: (t: string) => errors.push(t) },
      host,
    );
    expect(code).toBe(1);
    expect(errors.join("\n")).toMatch(/claimed by pid \d+/);
    if (held.ok) held.claim.release();
  });

  it("the night shift does not fail a job that another runner holds", async () => {
    const { root, id } = await newJob();
    const job = await loadJob(root, id);
    job.status = "running";
    await saveJob(job);
    await settleJob(root, id, 1, () => true);
    expect((await loadJob(root, id)).status).toBe("running");
    await settleJob(root, id, 1, () => false);
    expect((await loadJob(root, id)).status).toBe("failed");
  });
});

describe("phases and recovery (P0 1)", () => {
  it("records each phase of a full run, and releases the claim", async () => {
    const { root, id } = await newJob();
    const p = await prepared(root, id);
    const runtime = await runtimeFor(p, root, editModel());
    await testsBefore(p, runtime, quiet, host);
    const result = await runtime.runTurn(p.job.prompt, new AbortController().signal);
    await finishJob(p, { kind: "done", result }, runtime, quiet, host);
    const job = await loadJob(root, id);
    expect(job.phases?.map((x) => x.name)).toEqual([
      "prepared",
      "tests-before",
      "change",
      "committed",
      "checked",
      "reported",
    ]);
    expect(job.phases?.find((x) => x.name === "change")?.detail).toBe("done");
    expect(job.phases?.find((x) => x.name === "committed")?.detail).toMatch(/^[0-9a-f]{40}$/);
    expect(claimState(root, id)).toBe("none");
  });

  it("a crash after the commit: recover finishes it with no new turn and no second commit", async () => {
    const { root, id } = await newJob();
    const p = await prepared(root, id);
    const runtime = await runtimeFor(p, root, editModel());
    await testsBefore(p, runtime, quiet, host);
    const result = await runtime.runTurn(p.job.prompt, new AbortController().signal);
    await finishJob(p, { kind: "done", result }, runtime, quiet, host);
    // Make it look as if Garuda died right after the commit.
    const job = await loadJob(root, id);
    expect(await commitsOnBranch(root, job)).toBe(1);
    const cut = (job.phases ?? []).findIndex((x) => x.name === "committed");
    job.phases = job.phases?.slice(0, cut + 1);
    job.status = "running";
    if (job.result !== undefined) delete job.result.proof;
    await saveJob(job);
    crash(root, id);
    expect(shownStatus(job)).toBe("interrupted");
    expect(jobStatusText(job)).toContain("garuda jobs recover");
    // A plain run refuses, and says how to recover.
    const errors: string[] = [];
    expect(
      await prepareJob(
        root,
        id,
        undefined,
        { ...quiet, error: (t: string) => errors.push(t) },
        host,
      ),
    ).toBe(1);
    expect(errors.join("\n")).toContain("last finished phase: committed");
    expect(recoverPlan(job, undefined)).toEqual({ mode: "resume" });

    const r = await prepared(root, id, "resume");
    expect(r.recover).toBe("resume");
    // No model calls: the fake has none left to give.
    const idle = await runtimeFor(r, root, new FakeModelClient([]));
    await finishJob(r, undefined, idle, quiet, host);
    const done = await loadJob(root, id);
    expect(done.status).toBe("done");
    expect(done.phases?.at(-1)?.name).toBe("reported");
    expect(done.result?.proof).toBeDefined();
    expect(await commitsOnBranch(root, done)).toBe(1);
    expect(claimState(root, id)).toBe("none");
  });

  it("a crash during the change: --keep commits what is there with a STOP flag; --again drops it", async () => {
    const { root, id } = await newJob();
    const p = await prepared(root, id);
    const runtime = await runtimeFor(p, root, editModel());
    await testsBefore(p, runtime, quiet, host);
    // Half a change, then Garuda dies.
    writeFileSync(
      join(p.job.worktree, "src/math.js"),
      "export const add = (a, b) => a + b; // wip\n",
    );
    crash(root, id);
    const job = await loadJob(root, id);
    expect(JSON.stringify(recoverPlan(job, undefined))).toMatch(/--keep.*--again/);

    // --again: the worktree goes back to the branch; the turn runs again.
    const again = await prepared(root, id, "again");
    expect(readFileSync(join(again.job.worktree, "src/math.js"), "utf8")).toContain("a - b");
    expect(again.job.phases?.map((x) => x.name)).toEqual(["prepared", "tests-before"]);
    // Die again, during this change.
    again.claim?.release();
    writeFileSync(
      join(p.job.worktree, "src/math.js"),
      "export const add = (a, b) => a + b; // wip\n",
    );
    crash(root, id);

    // --keep: commit it, and the verdict says the change did not finish.
    const keep = await prepared(root, id, "keep");
    const idle = await runtimeFor(keep, root, new FakeModelClient([]));
    await finishJob(keep, undefined, idle, quiet, host);
    const kept = await loadJob(root, id);
    expect(await commitsOnBranch(root, kept)).toBe(1);
    const message = (await git(host, root, ["log", "-1", "--format=%s", kept.branch])).stdout;
    expect(message).toContain("recovered: the change did not finish");
    // P0 3: a job that stopped is "saved on a branch", never "ready".
    expect(kept.result?.proof?.verdict).toBe("saved");
    expect(
      kept.result?.proof?.flags.some((f) => f.level === "stop" && /did not finish/.test(f.text)),
    ).toBe(true);
  });

  it("an old job with no phases cannot be recovered; retry is the way", async () => {
    const { root, id } = await newJob();
    const job = await loadJob(root, id);
    job.status = "failed";
    await saveJob(job);
    expect(JSON.stringify(recoverPlan(job, undefined))).toContain("garuda jobs retry");
    expect(await retryJob(root, id)).toContain("scheduled again");
    const again = await loadJob(root, id);
    expect(again.status).toBe("scheduled");
    expect(again.phases).toBeUndefined();
  });
});

describe("job control (P0 1)", () => {
  it("stop sends SIGTERM to the runner on this host; not to a job that is not running", async () => {
    const { root, id } = await newJob();
    const held = await claimJob(root, id);
    const job = await loadJob(root, id);
    job.status = "running";
    await saveJob(job);
    const killed: number[] = [];
    expect(await stopJob(root, id, (pid) => killed.push(pid))).toContain("Sent a stop");
    expect(killed).toEqual([process.pid]);
    expect(await retryJob(root, id)).toContain("Stop it first");
    if (held.ok) held.claim.release();
    expect(shownStatus(job)).toBe("interrupted");
    expect(await stopJob(root, id, (pid) => killed.push(pid))).toContain("interrupted");
    expect(killed).toHaveLength(1);
  });
});

describe("limits approved with the job (P0 2)", () => {
  const copyClone = async (_executor: unknown, source: string, target: string) => {
    const { cpSync } = await import("node:fs");
    cpSync(source, target, { recursive: true, verbatimSymlinks: true });
    return true;
  };
  const noClone = async () => false;

  it("records the approval; a changed limit stops the job before its worktree exists", async () => {
    const { root, id } = await newJob();
    const job = await loadJob(root, id);
    expect(job.approved?.hash).toMatch(/^[0-9a-f]{64}$/);
    expect(changedLimits(job)).toEqual([]);
    job.allow.push("bash(curl *)");
    job.network = ["example.com"];
    await saveJob(job);
    expect(changedLimits(job)).toEqual(["allow", "network"]);
    const errors: string[] = [];
    const code = await prepareJob(
      root,
      id,
      undefined,
      { ...quiet, error: (t: string) => errors.push(t) },
      host,
    );
    expect(code).toBe(1);
    expect(errors.join("\n")).toContain("limits changed after approval: allow, network");
    expect(errors.join("\n")).toContain(`garuda jobs approve ${id}`);
    expect(existsSync(job.worktree)).toBe(false);
    expect(claimState(root, id)).toBe("none");

    // `garuda jobs approve`: No keeps it stopped; Yes records the new limits.
    const lines: string[] = [];
    const say = { ...quiet, info: (t: string) => lines.push(t) };
    expect(await jobsCommand(root, "approve", id, say, async () => false)).toBe(1);
    expect(lines.join("\n")).toContain("Changed since the approval: allow, network.");
    expect(await jobsCommand(root, "approve", id, say, async () => true)).toBe(0);
    expect(changedLimits(await loadJob(root, id))).toEqual([]);
    const p = await prepared(root, id);
    p.claim?.release();
  });

  it("a forged approval record counts as changed; an old job runs with a note", async () => {
    const { root, id } = await newJob();
    const job = await loadJob(root, id);
    if (job.approved === undefined) throw new Error("no approval");
    job.approved.hash = "0".repeat(64);
    expect(changedLimits(job)).toEqual(["approved"]);
    delete job.approved;
    await saveJob(job);
    const warnings: string[] = [];
    const p = await prepareJob(
      root,
      id,
      undefined,
      { ...quiet, warn: (t: string) => warnings.push(t) },
      host,
    );
    expect(typeof p).not.toBe("number");
    expect(warnings.join("\n")).toContain("no record of approved limits");
    if (typeof p !== "number") p.claim?.release();
  });

  it("no write scope is a choice: the question says so, and the job records it", async () => {
    const { root, home } = await repo();
    const labels: string[] = [];
    const created = await createJob({
      root,
      executor: new SandboxedHost(),
      approver: {
        ask: async (request) => {
          labels.push(request.labels?.once ?? "");
          return "once";
        },
      },
      plan: {
        request: "Fix",
        plan: "1. Fix it.\n\n```permissions\nedit_file(**/*.js)\n```",
        sessionId: "s",
      },
      modelId: "fake",
      home,
      signal: new AbortController().signal,
    });
    if (!created.ok) throw new Error(created.text);
    expect(created.job.writeScope).toBeUndefined();
    expect(created.job.writeAnywhere).toBe(true);
    expect(labels[0]).toContain("may write anywhere in its worktree");
    expect(created.job.approved?.limits.writeAnywhere).toBe(true);
  });

  it("each job gets its own copy of node_modules; with no clone, a shared link and a note", async () => {
    const { root } = await repo();
    write(root, { "node_modules/dep/index.js": "module.exports = 1;\n" });
    writeFileSync(join(root, ".gitignore"), ".garuda/sessions/\nnode_modules/\n");
    await git(host, root, ["commit", "-qam", "ignore node_modules"]);
    const make = async () => {
      const created = await createJob({
        root,
        executor: new SandboxedHost(),
        approver: new AutoApprover("once"),
        plan: { request: "Fix add", plan: PLAN, sessionId: "s1" },
        modelId: "fake",
        signal: new AbortController().signal,
      });
      if (!created.ok) throw new Error(created.text);
      return created.job.id;
    };
    const a = await make();
    const b = await make();
    const pa = await prepareJob(
      root,
      a,
      undefined,
      quiet,
      host,
      {},
      undefined,
      undefined,
      copyClone,
    );
    const infos: string[] = [];
    const pb = await prepareJob(
      root,
      b,
      undefined,
      { ...quiet, info: (t: string) => infos.push(t) },
      host,
      {},
      undefined,
      undefined,
      noClone,
    );
    if (typeof pa === "number" || typeof pb === "number") throw new Error("not prepared");
    const { lstatSync } = await import("node:fs");
    const copyA = join(pa.job.worktree, "node_modules");
    expect(lstatSync(copyA).isSymbolicLink()).toBe(false);
    expect(lstatSync(join(pb.job.worktree, "node_modules")).isSymbolicLink()).toBe(true);
    expect(infos.join("\n")).toContain("Shared with your checkout");
    // A cache written in job A's copy reaches neither the checkout nor job A's commit.
    write(copyA, { ".vite/deps.json": "{}" });
    expect(existsSync(join(root, "node_modules/.vite"))).toBe(false);
    expect(pa.settings.sandbox?.writePaths).toContain(realpathSync(copyA));
    expect(pb.settings.sandbox?.writePaths).toContain(realpathSync(join(root, "node_modules")));
    write(pa.job.worktree, { "src/math.js": "export const add = (a, b) => a + b;\n" });
    await commitJob(host, pa.job, "test");
    const tree = (await git(host, root, ["ls-tree", "-r", "--name-only", pa.job.branch])).stdout;
    expect(tree).toContain("src/math.js");
    expect(tree).not.toContain("node_modules");
    pa.claim?.release();
    pb.claim?.release();
  });
});

describe("checks decide the verdict (P0 3)", () => {
  const run = (exitCode: number, tail = "1 passed") => ({
    exitCode,
    timedOut: false,
    durationMs: 1000,
    tail,
  });
  const tests = { id: "tests", run: "npm test", required: true };

  it("orders the rules: stopped is saved; a failed, skipped or stale check is a look; else ready", () => {
    const ok = { ...tests, after: run(0, "# pass 2") };
    expect(decideVerdict({ flags: [], checks: [ok], test: "npm test", review: "ready" })).toEqual({
      verdict: "ready",
      open: [],
    });
    expect(
      decideVerdict({
        stopped: "max_steps",
        flags: [],
        checks: [ok],
        test: "npm test",
        review: "ready",
      }).verdict,
    ).toBe("saved");
    const failed = decideVerdict({
      flags: [],
      checks: [ok, { id: "types", run: "tsc", required: true, after: run(2) }],
      test: "npm test",
      review: "ready",
    });
    expect(failed.verdict).toBe("needs-look");
    expect(failed.open[0]).toContain('"types" failed');
    const skipped = decideVerdict({
      flags: [],
      checks: [{ id: "lint", run: "eslint .", required: true }],
      review: "ready",
    });
    expect(skipped.open).toEqual(['The required check "lint" did not run.']);
    // An optional check may fail.
    expect(
      decideVerdict({
        flags: [],
        checks: [ok, { id: "lint", run: "eslint .", required: false, after: run(1) }],
        test: "npm test",
        review: "ready",
      }).verdict,
    ).toBe("ready");
    // The test command must run tests; another check only has to pass.
    expect(
      decideVerdict({
        flags: [],
        checks: [{ ...tests, after: run(0, "# tests 0") }],
        test: "npm test",
        review: "ready",
      }).verdict,
    ).toBe("needs-look");
    const moved = decideVerdict({
      flags: [],
      checks: [ok],
      test: "npm test",
      review: "ready",
      moved: true,
    });
    expect(moved.open).toEqual([
      "The branch changed after the checks ran: they did not check its last commit.",
    ]);
    expect(
      decideVerdict({ flags: [], checks: [ok], review: "ready", reviewFailed: true }).verdict,
    ).toBe("needs-look");
    expect(verdictText("saved")).toBe("saved on a branch");
  });

  it("reads a plan's checks block", () => {
    const plan =
      "1. x\n\n```checks\ntypes: npx tsc --noEmit\n- lint?: npx eslint .\nnot a check\ntypes: again\n```";
    expect(planChecks(plan)).toEqual({
      checks: [
        { id: "types", run: "npx tsc --noEmit", required: true },
        { id: "lint", run: "npx eslint .", required: false },
      ],
      problems: ["not a check", "types: again"],
    });
  });

  it("a whole run: a failing required check gives a look, on the commit the report names", async () => {
    const { root, id } = await newJob();
    const job = await loadJob(root, id);
    job.checks = [
      { id: "has-plus", run: "grep -q 'a + b' src/math.js", required: true },
      { id: "no-wip", run: "! grep -q wip src/math.js", required: true },
      { id: "fails", run: "false", required: true },
    ];
    approveLimits(job);
    await saveJob(job);
    const p = await prepared(root, id);
    const runtime = await runtimeFor(p, root, editModel());
    await testsBefore(p, runtime, quiet, host);
    const result = await runtime.runTurn(p.job.prompt, new AbortController().signal);
    await finishJob(p, { kind: "done", result }, runtime, quiet, host);
    const done = await loadJob(root, id);
    const proof = done.result?.proof;
    expect(done.checksBefore?.["has-plus"]?.exitCode).toBe(1);
    expect(proof?.checks?.map((c) => [c.id, c.after?.exitCode])).toEqual([
      ["has-plus", 0],
      ["no-wip", 0],
      ["fails", 1],
    ]);
    const head = (await git(host, root, ["rev-parse", done.branch])).stdout.trim();
    expect(proof?.checkedCommit).toBe(head);
    expect(proof?.verdict).toBe("needs-look");
    expect(proof?.open).toEqual(
      expect.arrayContaining([expect.stringContaining('"fails" failed')]),
    );
    const report = readFileSync(join(root, ".garuda/jobs", `${id}.md`), "utf8");
    expect(report).toContain(`On commit ${head.slice(0, 12)}:`);
    expect(report).toContain("- fails: `false`: before");

    // The branch moves after the checks; a recovery from "checked" sees it.
    write(done.worktree, { "src/other.js": "export {};\n" });
    await git(host, done.worktree, ["add", "-A"]);
    await git(host, done.worktree, [
      "-c",
      "user.name=x",
      "-c",
      "user.email=x@x",
      "commit",
      "-qm",
      "later",
    ]);
    done.status = "running";
    done.phases = done.phases?.filter((x) => x.name !== "reported");
    await saveJob(done);
    crash(root, id);
    const r = await prepared(root, id, "resume");
    await finishJob(r, undefined, await runtimeFor(r, root, new FakeModelClient([])), quiet, host);
    const after = await loadJob(root, id);
    expect(after.result?.proof?.open).toEqual(
      expect.arrayContaining([expect.stringContaining("changed after the checks")]),
    );
  });

  it("a review model that cannot be used is a failed review, never ready", async () => {
    const { root, id } = await newJob();
    const job = await loadJob(root, id);
    job.review = true;
    job.reviewModel = "no-such-model";
    await saveJob(job);
    const p = await prepared(root, id);
    const runtime = await runtimeFor(p, root, editModel());
    await testsBefore(p, runtime, quiet, host);
    const result = await runtime.runTurn(p.job.prompt, new AbortController().signal);
    await finishJob(p, { kind: "done", result }, runtime, quiet, host);
    const proof = (await loadJob(root, id)).result?.proof;
    expect(proof?.reviewModel).toBe("no-such-model");
    expect(proof?.reviewError).toBeDefined();
    expect(proof?.verdict).toBe("needs-look");
  });
});

describe("a budget for the whole job (P0 4)", () => {
  const price = { input: 3, output: 15, cacheRead: 0.3, cacheWrite: 3.75 };

  it("the cost guard refuses a call that could pass the limit; with no price it cannot", async () => {
    const request = {
      system: "s",
      messages: [
        { role: "user" as const, content: [{ type: "text" as const, text: "x".repeat(4000) }] },
      ],
      tools: [],
      maxTokens: 1000,
    };
    // 1000 tokens in at $3/M and 1000 out at $15/M: about $0.018.
    expect(maxRequestCost(request, price)).toBeCloseTo(0.018, 3);
    const inner = new FakeModelClient([reply([text("ok")])]);
    const tight = new CostGuard(inner, 0.01, () => 0, price);
    await expect(async () => {
      for await (const _ of tight.stream(request)) {
        // drain
      }
    }).rejects.toThrow(/cost limit/);
    expect(tight.stopped).toBe(true);
    const loose = new CostGuard(
      new FakeModelClient([reply([text("ok")])]),
      0.01,
      () => 0,
      undefined,
    );
    expect(loose.unpriced).toBe(true);
    for await (const _ of loose.stream(request)) {
      // drain
    }
    expect(loose.stopped).toBe(false);
  });

  it("the budget is a limit, and its tokens become the session's budget", async () => {
    const { root, id } = await newJob();
    const job = await loadJob(root, id);
    job.budget = { tokens: 50_000, minutes: 30, costUsd: 1 };
    await saveJob(job);
    expect(changedLimits(job)).toEqual(["budget"]);
    approveLimits(job);
    await saveJob(job);
    const p = await prepared(root, id);
    expect(p.settings.tokenBudget).toBe(50_000);
    p.claim?.release();
  });

  it("at the cost limit the work so far is committed, checked and saved on a branch", async () => {
    const { root, id } = await newJob();
    const job = await loadJob(root, id);
    job.budget = { costUsd: 0.5 };
    approveLimits(job);
    await saveJob(job);
    const p = await prepared(root, id);
    // Two calls fit; the third (the answer) would pass the limit.
    let calls = 0;
    const guard = new CostGuard(editModel(), 0.5, () => (calls++ < 2 ? 0 : 10), price);
    const runtime = await Runtime.create({
      root: p.root,
      modelId: "fake",
      model: async () => guard,
      approver: new AutoApprover("deny"),
      store: new FileSessionStore(root),
      settings: p.settings,
      unattended: { reason: JOB_DENIAL, onDeny: () => {} },
      mcp: false,
      hooks: false,
      profiles: [],
    });
    await testsBefore(p, runtime, quiet, host);
    const result = await runtime.runTurn(p.job.prompt, new AbortController().signal);
    expect(result.stopReason).toBe("token_budget");
    expect(guard.stopped).toBe(true);
    p.budget = { stop: "cost" };
    await finishJob(p, { kind: "done", result }, runtime, quiet, host);
    const done = await loadJob(root, id);
    expect(done.result?.stopReason).toBe("budget: cost");
    expect(done.result?.budgetStop).toBe("cost");
    expect(done.result?.commit).toMatch(/^[0-9a-f]{40}$/);
    expect(done.result?.proof?.verdict).toBe("saved");
    const report = readFileSync(join(root, ".garuda/jobs", `${id}.md`), "utf8");
    expect(report).toContain("Stopped at the budget's cost limit");
    expect(report).toContain("- Budget: cost");
  });

  it("at the time limit the turn stops; the job commits, checks and saves what it has", async () => {
    const { root, id } = await newJob();
    const p = await prepared(root, id);
    const runtime = await runtimeFor(p, root, editModel());
    await testsBefore(p, runtime, quiet, host);
    write(p.job.worktree, { "src/math.js": "export const add = (a, b) => a + b;\n" });
    p.budget = { stop: "minutes" };
    await finishJob(p, { kind: "interrupted" }, runtime, quiet, host);
    const done = await loadJob(root, id);
    expect(done.status).toBe("done");
    expect(done.result?.stopReason).toBe("budget: minutes");
    expect(done.result?.commit).toMatch(/^[0-9a-f]{40}$/);
    expect(done.result?.proof).toBeDefined();
    expect(done.result?.proof?.verdict).toBe("saved");
    expect(done.phases?.find((x) => x.name === "change")?.detail).toBe("budget: minutes");
  });
});
