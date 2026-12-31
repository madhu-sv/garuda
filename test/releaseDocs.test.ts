import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { VERSION } from "../src/version.js";

/** SECURITY.md said "0.18.x" until 0.24.0: a page that names the version must follow the release. */
const read = (path: string) => readFileSync(join(import.meta.dirname, "..", path), "utf8");
const line = VERSION.split(".").slice(0, 2).join(".");

describe("pages that name the current version", () => {
  it.each([
    ["README.md", `This is version\n${VERSION}.`],
    ["docs/guide/status.md", `Known limits\nin ${VERSION}:`],
    ["docs/guide/status.md", `Done (${VERSION})`],
    ["SECURITY.md", `| ${line}.x | Yes |`],
    ["site/src/pages/index.astro", `<b>v${VERSION}</b>`],
    ["CHANGELOG.md", `\n## ${VERSION} (`],
  ])("%s has %j", (path, text) => {
    expect(read(path)).toContain(text);
  });

  it("SECURITY.md supports one release line", () => {
    expect(read("SECURITY.md").match(/\| Yes \|/g)).toHaveLength(1);
  });
});
