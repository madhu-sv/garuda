import { randomBytes } from "node:crypto";
import { closeSync, openSync, readFileSync, rmSync, writeSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import { hostname } from "node:os";
import { join } from "node:path";
import { z } from "zod";
import { JOBS_DIR } from "./job.js";

/**
 * The claim (wishlist P0 1, docs/lld/jobs-p0.md): a runner owns a job while it holds
 * `.garuda/jobs/<id>.lock`. The file is made with O_CREAT|O_EXCL, so of two runners that start
 * at once, one wins and the other gets EEXIST. Before, `garuda run` read the status, then wrote it,
 * with time between, so two runners could both start one job.
 */

const claimSchema = z.object({
  pid: z.number().int(),
  host: z.string(),
  startedAt: z.string(),
  token: z.string(),
});

export type ClaimInfo = z.infer<typeof claimSchema>;

export function claimPath(root: string, id: string): string {
  return join(root, JOBS_DIR, `${id}.lock`);
}

/** The claims this process holds: released on exit, also after an error (one listener for all). */
const held = new Set<Claim>();
let exitHook = false;
function track(claim: Claim): void {
  held.add(claim);
  if (exitHook) return;
  exitHook = true;
  process.once("exit", () => {
    for (const c of [...held]) c.release();
  });
}

/** A claim this process holds. `release` removes the file only while it is still ours. */
export interface Claim {
  readonly info: ClaimInfo;
  release(): void;
}

/** The result of a claim: ours, or another runner's (alive or from another host). */
export type ClaimResult = { ok: true; claim: Claim } | { ok: false; holder: ClaimInfo | undefined };

/** Read a job's claim file. Undefined when there is none, or it does not parse. */
export function readClaim(root: string, id: string): ClaimInfo | undefined {
  try {
    const parsed = claimSchema.safeParse(JSON.parse(readFileSync(claimPath(root, id), "utf8")));
    return parsed.success ? parsed.data : undefined;
  } catch {
    return undefined;
  }
}

/** True when the process is alive on this machine (EPERM: alive, but not ours). */
export function pidAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}

/**
 * A claim is stale when its process is gone: on this host, with no live pid. A claim from another
 * host is never stale here (that machine may still run the job). A file that does not parse is
 * stale: a crash while it was written.
 */
export function claimIsStale(info: ClaimInfo | undefined, alive = pidAlive): boolean {
  if (info === undefined) return true;
  return info.host === hostname() && !alive(info.pid);
}

/** The claim's state, for `garuda jobs` and `/jobs`. */
export function claimState(
  root: string,
  id: string,
  alive = pidAlive,
): "none" | "held" | "stale" | "elsewhere" {
  let exists = true;
  try {
    readFileSync(claimPath(root, id));
  } catch {
    exists = false;
  }
  if (!exists) return "none";
  const info = readClaim(root, id);
  if (info !== undefined && info.host !== hostname()) return "elsewhere";
  return claimIsStale(info, alive) ? "stale" : "held";
}

/**
 * Claim a job. A stale claim is removed and the claim tried once more; a second EEXIST means
 * another runner won the race.
 */
export async function claimJob(
  root: string,
  id: string,
  options: { pid?: number; alive?: (pid: number) => boolean } = {},
): Promise<ClaimResult> {
  await mkdir(join(root, JOBS_DIR), { recursive: true, mode: 0o700 });
  const info: ClaimInfo = {
    pid: options.pid ?? process.pid,
    host: hostname(),
    startedAt: new Date().toISOString(),
    token: randomBytes(8).toString("hex"),
  };
  const file = claimPath(root, id);
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const fd = openSync(file, "wx", 0o600);
      try {
        writeSync(fd, `${JSON.stringify(info)}\n`);
      } finally {
        closeSync(fd);
      }
      const claim = ownClaim(root, id, info);
      track(claim);
      return { ok: true, claim };
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
      const holder = readClaim(root, id);
      if (attempt === 0 && claimIsStale(holder, options.alive)) {
        rmSync(file, { force: true });
        continue;
      }
      return { ok: false, holder };
    }
  }
  return { ok: false, holder: readClaim(root, id) };
}

function ownClaim(root: string, id: string, info: ClaimInfo): Claim {
  let released = false;
  const claim: Claim = {
    info,
    release() {
      if (released) return;
      released = true;
      held.delete(claim);
      // Only our own file: a stale claim that another runner took over is theirs now.
      if (readClaim(root, id)?.token === info.token) rmSync(claimPath(root, id), { force: true });
    },
  };
  return claim;
}

/** A line about another runner's claim, for an error message. */
export function holderText(holder: ClaimInfo | undefined): string {
  if (holder === undefined) return "another runner (its claim file does not parse)";
  const where =
    holder.host === hostname() ? `pid ${holder.pid}` : `pid ${holder.pid} on ${holder.host}`;
  return `${where}, since ${holder.startedAt}`;
}
