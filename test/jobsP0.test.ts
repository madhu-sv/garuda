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
import { claimJob, claimPath, claimState } from "../src/jobs/claim.js";
import { jobStatusText, retryJob, shownStatus, stopJob } from "../src/jobs/control.js";
import { createJob } from "../src/jobs/create.js";
import { git } from "../src/jobs/git.js";
import { type Job, loadJob, saveJob, settleJob } from "../src/jobs/job.js";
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
    expect(kept.result?.proof?.verdict).toBe("needs-look");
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
