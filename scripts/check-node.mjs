#!/usr/bin/env node
// CI check (0.17): this Node has the latest security fixes of its line. It reads the table in
// src/nodeFloor.ts, so CI and Garuda's start warning use the same versions. It exits 1 when the
// Node is older, or on a line that gets no fixes. It needs no dependencies (it runs before install).
//   node scripts/check-node.mjs [version]
// With --table it checks the table itself against Node's own list of releases: a newer security
// release of a line means that Garuda's start warning, `engines` and docs are out of date (the
// releases of November and December 2026 were missed). The weekly Audit workflow runs it.
//   node scripts/check-node.mjs --table
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

/** The table's lines, from the source text: { 22: "22.24.0", ... }. */
export function floors(source) {
  const block = /lines:\s*\{([^}]*)\}/.exec(source)?.[1] ?? "";
  return Object.fromEntries(
    [...block.matchAll(/(\d+):\s*"(\d+\.\d+\.\d+)"/g)].map((m) => [m[1], m[2]]),
  );
}

const parse = (v) =>
  v
    .replace(/^v/, "")
    .split(/[.-]/)
    .slice(0, 3)
    .map((n) => Number.parseInt(n, 10) || 0);

/** A reason to fail, or undefined. */
export function problem(version, table) {
  const [major] = parse(version);
  const floor = table[major];
  if (Object.keys(table).length === 0) return "src/nodeFloor.ts has no table.";
  if (floor === undefined)
    return `Node ${version} is not a line with security fixes in src/nodeFloor.ts.`;
  const [a, b] = [parse(version), parse(floor)];
  for (let i = 0; i < 3; i++) {
    if (a[i] < b[i])
      return `Node ${version} is older than ${floor}, the release with the latest security fixes.`;
    if (a[i] > b[i]) break;
  }
  return undefined;
}

/**
 * The lines whose newest security release is newer than the table. `releases` is Node's own list
 * (https://nodejs.org/dist/index.json): { version: "v22.24.0", date, security }.
 */
export function stale(table, releases) {
  const older = (a, b) => {
    const [x, y] = [parse(a), parse(b)];
    const i = x.findIndex((n, k) => n !== y[k]);
    return i >= 0 && x[i] < y[i];
  };
  return Object.entries(table).flatMap(([line, floor]) => {
    let newest;
    for (const r of releases) {
      if (r.security !== true || String(parse(r.version)[0]) !== line) continue;
      if (newest === undefined || older(newest.version, r.version)) newest = r;
    }
    return newest !== undefined && older(floor, newest.version)
      ? [
          `Node ${line}: the table has ${floor}, but ${newest.version} (${newest.date}) is a security release.`,
        ]
      : [];
  });
}

const RELEASES = "https://nodejs.org/dist/index.json";

async function checkTable(table) {
  const response = await fetch(RELEASES, { signal: AbortSignal.timeout(30_000) });
  if (!response.ok) throw new Error(`${RELEASES} answered ${response.status}.`);
  const releases = await response.json();
  // An empty or changed list must not look like "all is well".
  if (!Array.isArray(releases) || !releases.some((r) => r.security === true)) {
    throw new Error(`${RELEASES} has no security releases: its format changed.`);
  }
  return stale(table, releases);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const root = join(import.meta.dirname, "..");
  const table = floors(readFileSync(join(root, "src", "nodeFloor.ts"), "utf8"));
  if (process.argv[2] === "--table") {
    const problems = await checkTable(table);
    for (const line of problems) console.error(`check-node: ${line}`);
    if (problems.length > 0) {
      console.error("check-node: update src/nodeFloor.ts; the steps are in docs/security-deps.md.");
      process.exit(1);
    }
    console.log("check-node: the table has the newest security release of each line.");
    process.exit(0);
  }
  const version = process.argv[2] ?? process.versions.node;
  const reason = problem(version, table);
  if (reason !== undefined) {
    console.error(`check-node: ${reason}`);
    process.exit(1);
  }
  console.log(
    `check-node: Node ${version} has the latest security fixes (${table[parse(version)[0]]}).`,
  );
}
