# Jobs you can trust (wishlist P0): design

Status: built (2026-12-01), in four steps, one patch each; see
[jobs.md](jobs.md#the-claim-the-phases-and-recovery-wishlist-p0-1). Where the build differs from
this design, the text says so. The
[wishlist](../agent-wishlist.md) gives the four items and their "done when" tests; this document
says how. It builds on [jobs](jobs.md) and changes no behaviour of the chat.

## 1. A job that survives a crash

**The problem.** A job's only state is `status`. A crash between `prepareJob` and `finishJob`
leaves "running", or "failed" from the exit handler, with no record of what finished. Two runners
can start one job: `garuda run` checks the status, then writes it, with time between. To try again,
the user edits the JSON by hand.

**The claim.** A runner owns a job while it holds `.garuda/jobs/<id>.lock`. It creates the file
with `O_CREAT | O_EXCL` (`open(…, "wx")`), so one runner in a race wins and the other gets
`EEXIST`. The file holds the runner's pid, host name, start time and a random token. The runner
removes the file at the end, also on an error (`finally`, and the process `exit` handler).

- **A stale claim.** The pid is not alive on this host (`kill(pid, 0)` gives `ESRCH`). A new
  runner then removes the file and claims again, once; a second `EEXIST` means another runner
  won. A claim from another host is never stale here: the user must stop or recover it.
- **Status and claim.** "running" now means "claimed". A job file that says "running" with no live
  claim is shown as "interrupted" (a word for display, not a new status in the file).

**The phases.** The job file gets `phases`: a list of `{ name, endedAt, detail? }`, one entry when
each phase ends, saved at once (temp file and rename, as today):

| Phase | Ends when | Its record |
| --- | --- | --- |
| `prepared` | the worktree, scope and settings are ready | the worktree's HEAD |
| `tests-before` | the test run at the base ended, and the worktree is clean again | the result |
| `change` | the agent's turn ended | the stop reason, steps, usage |
| `committed` | the commit exists, or there was nothing to commit | the commit id, or none |
| `checked` | the checks ran on the commit | the results, the commit they ran on |
| `reported` | the verdict, the report and the notification are done | the verdict |

**Recovery** (`garuda jobs recover <id>`) starts after the last finished phase:

- After `committed` or later: no new turn and no second commit. Run the phases that are missing.
- After `change` but before `committed`: the worktree holds the change. Commit it, as `finishJob`
  does, with "(recovered)" in the message, then go on.
- During `change` (no `change` record): the turn did not end. Recovery offers two ways, and the
  user picks one: `--keep` commits what the worktree holds and goes on, with a STOP flag ("the
  change did not finish"); `--again` resets the worktree to the base and runs the turn again.
- Before `prepared`: the same as a new run.

**The commands.** `garuda jobs` (list, with the last phase and "interrupted"), `garuda jobs
status <id>`, `garuda jobs stop <id>` (SIGTERM to the claim's pid on this host, then the job
records "stopped"), `garuda jobs retry <id>` (a job that ended "failed" or "stopped" goes back to
"scheduled"; the branch keeps its commits, and the turn starts from the branch), and `garuda jobs
recover <id>`. The chat's `/jobs` shows the same states. No command needs a hand edit of the JSON.

**The night shift.** `runQueue` already runs each job as its own process. With the claim, two
`garuda night` processes, or `garuda night` and a `garuda run`, can no longer run one job twice:
the loser logs "claimed by pid N" and goes on to the next job.

**Done when:** two runners started at once get one job between them (a test with two claims in
one tick). A job killed during `change` and one killed after `committed` both keep their worktree
and show their last phase; `recover` finishes each without a hand edit and without a second
commit.

## 2. A job's limits, approved with the job

**The problem.** The limits are in the job file, but nothing proves they are the ones the user
saw. Links such as `node_modules` are writable for the job, and jobs that run in parallel write to
the same folder. A job with no `writeScope` may write the whole worktree, and nobody chose that.

**The approval record.** At `/schedule`, after "Yes", the job gets `approved: { at, hash }`. The
hash is SHA-256 over the limits in a fixed order: `allow`, `writeScope`, `network`, `links`,
`test`, `checks`, `budget`. `prepareJob` computes the hash again. A different hash stops the job
before the worktree changes: "The job's limits changed after approval: <fields>. Run /schedule
again, or approve with `garuda jobs approve <id>`." `jobs approve` shows the limits and asks once.
Jobs from before this change have no record; they run as today, and the report says "limits not
approved (an old job)".

**Writes to the whole worktree.** `/schedule` proposes a scope as today. When it has none, the
"Yes" choice itself says "it may write anywhere in its worktree", and the job records
`writeAnywhere: true` (a limit, so it is in the hash). So a job with no scope and no
`writeAnywhere` is an old job, and `writeAnywhere` is a choice. (The first draft used
`writeScope: ["."]`; a scope entry may not be the root, so a separate field is clearer.)

**Shared folders.** Today each link (`node_modules`, `.venv`, `venv`) is a symlink to the
checkout's folder, and the sandbox may write there, so parallel jobs share one writable folder.
Instead, each job gets its own copy of each link, made with copy-on-write where the file system
has it: an APFS clone on macOS (`cp -cR`), `cp -R --reflink=auto` on Linux. A clone costs almost
no disk and is the job's own, so a build may write its caches (`node_modules/.vite`, `.cache`)
and parallel jobs never share them. The copy is out of the commit, as links are today
(`NEVER_COMMIT` plus the link names), and the copies are sandbox write paths even under a narrow
write scope, as the links' real paths are today. When the file system cannot clone (ext4, for example), the job
falls back to today's shared, writable link and says so in its first lines. A full byte copy is
not a fallback: a large `node_modules` would make it slow and big. (The first draft fell back to a
read-only link; that would break every build on such a file system that writes a cache.)

**The checks run under the job's limits.** They do today: `runtime.runCheck` uses the job's
execution policy, write scope included. The design adds a test that proves it, and the checks of
item 3 use the same path.

**Done when:** a job with a narrow write scope builds a Vite project (its cache goes to the job's
own copy of `node_modules`). Two jobs that run in parallel write to separate caches. A job whose limits changed
since approval stops before its worktree changes, and says why and what to do.

## 3. A "ready" verdict that the checks decide

**The problem.** `jobVerdict` takes the risk flags and the review's opinion. A job can be "ready"
with no test command, and the report does not say which commit the checks ran on.

**Checks in the job.** The job file gets `checks`: a list of `{ id, run, required }`. `/schedule`
fills it from the plan (a ```` ```checks ```` block, one `id: command` per line, like the
permissions block) and from `test` (as the check `tests`, required). Old jobs map `test` to one
required check. Each check runs in the sandbox under the job's limits, before the change (a
record only) and after the commit.

**The verdict** (`jobVerdict`, pure), in this order:

1. **stopped**: the turn did not end `done` (stopped, a limit, an error). Result: "saved on a
   branch", never "ready".
2. **needs a look**: a required check failed, timed out or did not run; or the diff changed after
   the checks ran (the branch head is not the commit in the `checked` record); or a STOP flag.
3. **ready**: every required check passed on the final commit, no STOP flag, and the review says
   ready (or the job has `review: false`).

The report names the commit the checks ran on, and lists each check with its result before and
after. "Saved on a branch" and "ready to merge" are two different results in the report, the
digest and the notification.

**The review model.** `reviewModel` in the job (default: the job's model). The report names it.
A model that cannot be used is a failed review, so the verdict is never "ready".
The picocli benchmark found a judge from another vendor stricter than the person who checked it,
so the user may want one.

**Done when:** a stopped run, a required check that failed or was skipped, or a diff that changed
after the checks cannot give "ready" (a test for each). The report names the check or condition
that is still open.

## 4. A budget for the whole job

**The problem.** The token budget covers the session's turn and, since 1370184, the review. It
has no time or cost limit, and a job that hits a limit ends as a plain error.

**The budget.** The job gets `budget: { tokens?, minutes?, costUsd? }`, approved with the job
(it is in the hash). None is required. (As built: `/schedule` sets no budget; you add one in the
job file and approve it with `garuda jobs approve <id>`. Defaults from the settings come later.)

- **Tokens.** One `TokenBudget` for the job: the turn, its subagents and the review all reserve
  from it (the review already reserves from the session's budget; the job's budget becomes the
  session's).
- **Time.** A timer from the claim. At the limit, it aborts the turn's signal; the job then commits
  what it has and runs the checks (they have their own time limit), so the result can be reviewed.
- **Cost.** A model client wrapper (`CostGuard`) refuses a call when the cost so far plus the
  call's most (its whole input at the input price, its largest answer at the output price) could
  pass the limit. The refusal ends the loop as the token budget does, and the job records
  `budget: cost`. A model with no price cannot keep the limit: the report says so. Usage with no reported cost counts as "unmeasured" and the report shows it; it never
  counts as zero.
- **At a limit.** The stop reason is `budget: tokens|minutes|cost`. The work so far is committed
  ("(stopped at the budget)" in the message), the checks run, and the verdict is "saved on a
  branch".

**Done when:** a job that hits each limit gives a partial result that you can review: the commit,
the checks, the reason it stopped, its usage, and the usage it could not measure.

## The order of the build

| Step | Patch | Tests |
| --- | --- | --- |
| 1 | The claim, the phases, the `garuda jobs` commands, recovery. | Two claims in one tick; a stale claim; recovery from each phase with a fake model and a real git worktree; the night queue skips a claimed job. |
| 2 | The approval hash, `"."` for the whole worktree, a job's own copy of each link. | A changed field stops the job; an old job runs with the note; two jobs' copies are separate; a write into a copy stays out of the checkout (sandbox tests skipped where no sandbox exists). |
| 3 | `checks`, the verdict order, the checked commit, `reviewModel`. | One test per verdict rule, and the report text. |
| 4 | The job budget: tokens, minutes, cost, unmeasured usage. | Each limit with a fake model and a fake clock; the partial result. |

Each step updates [jobs.md](jobs.md), the [jobs guide](../guide/jobs.md) and the CHANGELOG, and
ticks its item in the wishlist.
