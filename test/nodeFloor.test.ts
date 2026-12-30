import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { enginesRange, NODE_SECURITY, nodeProblem } from "../src/nodeFloor.js";

const root = join(import.meta.dirname, "..");

describe("Node security floor (0.17)", () => {
  it("warns for a Node without the latest fixes, and for a line with no fixes", () => {
    expect(nodeProblem("22.23.5")).toMatch(/does not have the security fixes of 2026-12-09/);
    expect(nodeProblem("22.23.5")).toContain("Update to 22.24.0 or later");
    expect(nodeProblem("24.22.3")).toContain("24.24.0");
    // 26.15.0 has the fixes of December 9, but not the JSON.parse fix of December 17.
    expect(nodeProblem("26.15.0")).toContain("fixes of 2026-12-17");
    expect(nodeProblem("26.15.0")).toContain("json-parse-vulnerability");
    expect(nodeProblem("26.15.0")).toContain("Update to 26.15.1 or later");
    expect(nodeProblem("v22.9.0")).toBeDefined();
    expect(nodeProblem("20.19.0")).toMatch(/gets no security fixes/);
    expect(nodeProblem("23.11.0")).toMatch(/gets no security fixes/);
    expect(nodeProblem("25.9.0")).toMatch(/gets no security fixes/);
  });

  it("accepts the fixed releases, later ones, and a line newer than the table", () => {
    for (const v of ["22.24.0", "22.25.0", "24.24.0", "24.25.0", "26.15.1", "26.16.0", "28.0.0"]) {
      expect(nodeProblem(v)).toBeUndefined();
    }
  });

  it("package.json engines and the CI check use the same table", async () => {
    // @ts-expect-error: a plain .mjs script with no types.
    const { floors, problem } = await import("../scripts/check-node.mjs");
    const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
    expect(pkg.engines.node).toBe(enginesRange());
    expect(enginesRange()).toBe("^22.24.0 || ^24.24.0 || >=26.15.1");
    const table = floors(readFileSync(join(root, "src", "nodeFloor.ts"), "utf8"));
    expect(table).toEqual(
      Object.fromEntries(Object.entries(NODE_SECURITY.lines).map(([k, v]) => [k, v])),
    );
    expect(problem("22.23.5", table)).toMatch(/older than 22.24.0/);
    expect(problem("25.9.0", table)).toMatch(/not a line/);
    expect(problem("22.24.0", table)).toBeUndefined();
    expect(problem("24.30.0", table)).toBeUndefined();
  });

  it("the audit finds a security release that is newer than the table", async () => {
    // @ts-expect-error: a plain .mjs script with no types.
    const { stale } = await import("../scripts/check-node.mjs");
    const release = (version: string, security = true) => ({
      version,
      date: "2027-01-01",
      security,
    });
    const table = { 22: "22.24.0", 26: "26.15.1" };
    // Up to date: the same release, older ones, a plain release, a line that is not in the table.
    const current = [
      release("v26.16.0", false),
      release("v26.15.0"),
      release("v22.24.0"),
      release("v22.9.0"),
      release("v27.1.0"),
    ];
    expect(stale(table, current)).toEqual([]);
    // 22.24.10 is newer than 22.24.9, in any order of the list.
    const found = stale(table, [...current, release("v22.24.9"), release("v22.24.10")]);
    expect(found).toEqual([
      "Node 22: the table has 22.24.0, but v22.24.10 (2027-01-01) is a security release.",
    ]);
  });
});
