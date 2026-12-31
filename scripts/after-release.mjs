#!/usr/bin/env node
// The work after a release is on npm (0.24.1): check the package, write its hash into the Homebrew
// formula, and record the README's demo again. Run it on an updated main:
//   node scripts/after-release.mjs             # the formula and the demo
//   node scripts/after-release.mjs --no-demo   # the formula only
//   node scripts/after-release.mjs --check     # does the demo show the last release line? (no network)
// The release workflow runs --check, so an old demo stops the next release.
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const ROOT = join(import.meta.dirname, "..");
const FORMULA = join(ROOT, "packaging", "homebrew", "garuda.rb");
const NAME = "@garuda-agent/garuda";

/** The versions in the changelog, newest first. */
export function releases(changelog) {
  return [...changelog.matchAll(/^## (\d+\.\d+\.\d+) \(/gm)].map((m) => m[1]);
}

const line = (version) => version.split(".").slice(0, 2).join(".");

/**
 * A reason to stop, or undefined. The demo installs Garuda from npm, so it can show a release only
 * after that release: `version` may go out when the demo shows the release line of the one before it.
 */
export function demoProblem(shown, version, changelog) {
  const before = releases(changelog).find((v) => v !== version);
  if (before === undefined || [version, before].some((v) => line(v) === line(shown))) return;
  return `docs/demo shows Garuda ${shown}, but the last release is ${before}. Run: node scripts/after-release.mjs`;
}

/** The formula with this version's tarball and hash. */
export function withRelease(formula, version, sha256) {
  const next = formula
    .replace(/garuda-\d+\.\d+\.\d+\.tgz/, `garuda-${version}.tgz`)
    .replace(/sha256 "[0-9a-f]{64}"/, `sha256 "${sha256}"`);
  if (!next.includes(`garuda-${version}.tgz`) || !next.includes(sha256)) {
    throw new Error("packaging/homebrew/garuda.rb has no url or sha256 line to change.");
  }
  return next;
}

function check(version) {
  const shown = readFileSync(join(ROOT, "docs", "demo", "version.txt"), "utf8").trim();
  const problem = demoProblem(shown, version, readFileSync(join(ROOT, "CHANGELOG.md"), "utf8"));
  if (problem !== undefined) throw new Error(problem);
  console.log(`The demo shows ${shown}: good for a release of ${version}.`);
}

async function afterRelease(version, demo) {
  const response = await fetch(`https://registry.npmjs.org/${NAME}/${version}`);
  if (!response.ok) {
    throw new Error(
      `npm has no ${NAME}@${version} yet (HTTP ${response.status}). It can take some minutes after the workflow ends.`,
    );
  }
  const meta = await response.json();
  const tagged = execFileSync("git", ["rev-parse", `v${version}^{commit}`], {
    cwd: ROOT,
    encoding: "utf8",
  }).trim();
  if (meta.gitHead !== tagged) {
    throw new Error(`npm's package comes from ${meta.gitHead}, not from the tag (${tagged}).`);
  }
  const tarball = await fetch(meta.dist.tarball);
  if (!tarball.ok) throw new Error(`The tarball answered HTTP ${tarball.status}.`);
  const sha256 = createHash("sha256")
    .update(Buffer.from(await tarball.arrayBuffer()))
    .digest("hex");
  writeFileSync(FORMULA, withRelease(readFileSync(FORMULA, "utf8"), version, sha256));
  console.log(`npm has ${version}, built from the tag. The formula has its hash: ${sha256}`);

  if (demo) {
    const run = spawnSync("python3", [join(ROOT, "docs", "demo", "record.py")], {
      cwd: ROOT,
      stdio: "inherit",
    });
    if (run.status !== 0) throw new Error("The recording failed. The formula is done.");
    console.log("Watch docs/demo/garuda-demo.gif before you commit it.");
  }
  console.log(`
Then commit both, and copy the formula to the tap:
  tap="$(brew --repository madhu-sv/garuda)"
  git -C "$tap" pull && cp packaging/homebrew/garuda.rb "$tap/Formula/garuda.rb"
  git -C "$tap" commit -am "garuda ${version}" && git -C "$tap" push`);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const { version } = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8"));
  try {
    if (process.argv.includes("--check")) check(version);
    else await afterRelease(version, !process.argv.includes("--no-demo"));
  } catch (error) {
    console.error(`after-release: ${error.message}`);
    process.exitCode = 1;
  }
}
