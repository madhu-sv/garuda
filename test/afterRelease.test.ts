import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
// @ts-expect-error: a plain .mjs script with no types.
import { demoProblem, releases, withRelease } from "../scripts/after-release.mjs";

const read = (path: string) => readFileSync(join(import.meta.dirname, "..", path), "utf8");
const LOG =
  "# Changelog\n\n## Unreleased\n\n## 0.25.0 (2027-01-20)\n\n## 0.24.1 (2027-01-02)\n\n## 0.24.0 (2026-12-31)\n";

describe("after a release", () => {
  it("the demo must show the last release line before the next release", () => {
    expect(releases(LOG)).toEqual(["0.25.0", "0.24.1", "0.24.0"]);
    // 0.25.0 is not on npm yet, so the demo can show at most 0.24.
    expect(demoProblem("0.24.0", "0.25.0", LOG)).toBeUndefined();
    expect(demoProblem("0.25.0", "0.25.0", LOG)).toBeUndefined();
    expect(demoProblem("0.23.0", "0.25.0", LOG)).toMatch(/shows Garuda 0\.23\.0.*is 0\.24\.1/);
  });

  it("writes the version and the hash into the real formula", () => {
    const formula = withRelease(read("packaging/homebrew/garuda.rb"), "9.8.7", "a".repeat(64));
    expect(formula).toContain('/-/garuda-9.8.7.tgz"');
    expect(formula).toContain(`sha256 "${"a".repeat(64)}"`);
    expect(() => withRelease("class Garuda", "9.8.7", "a".repeat(64))).toThrow("no url");
  });

  it("the demo names its version", () => {
    expect(read("docs/demo/version.txt")).toMatch(/^\d+\.\d+\.\d+\n$/);
  });
});
