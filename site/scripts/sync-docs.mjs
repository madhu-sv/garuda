// Copy the repository's Markdown docs into the site, so the docs have one source: docs/ and
// README.md (the user guide: README.md and docs/guide/). Each file gets Starlight front matter (its first "# " heading becomes the title), and
// relative links are rewritten: to the site page when the target is a synced doc, otherwise to the
// file on GitHub. The output folders are generated (see site/.gitignore); edit the sources instead.
import { mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, posix, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const site = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const repo = resolve(site, "..");
const BASE = "/garuda";
const GITHUB = "https://github.com/madhu-sv/garuda";
const OUT = join(site, "src/content/docs/docs");

/** Repository path (posix) → site path below /docs/, for every synced file. */
// The README is the user guide's first page; docs/guide/ holds its other pages; the rest of docs/ is
// the design section.
const pages = new Map([["README.md", "guide/index"]]);
for (const file of walk(join(repo, "docs"))) {
  const path = posix.normalize(relative(repo, file).split("\\").join("/"));
  if (!path.endsWith(".md")) continue;
  // Published eval runs (0.18.1): raw data with its own README, read on GitHub, not site pages.
  if (path.startsWith("docs/quality-baseline/evals/")) continue;
  const inner = path.slice("docs/".length, -".md".length).replace(/(^|\/)README$/, "$1index");
  pages.set(
    path,
    inner.startsWith("guide/") ? inner : `design/${inner.replace(/^quality-baseline/, "quality")}`,
  );
}

rmSync(join(OUT, "design"), { recursive: true, force: true });
rmSync(join(OUT, "guide"), { recursive: true, force: true });
rmSync(join(OUT, "guide.md"), { force: true });

for (const [source, target] of pages) {
  const text = readFileSync(join(repo, source), "utf8");
  const lines = text.split("\n");
  const at = lines.findIndex((line) => line.startsWith("# "));
  // Titles are plain text in the sidebar and the page header: no Markdown code marks.
  const title = (at >= 0 ? lines[at].slice(2).trim() : posix.basename(target)).replaceAll("`", "");
  if (at >= 0) lines.splice(at, 1);
  // README.md starts with the CI badge; the site shows its own header.
  const body = mermaidBlocks(rewriteLinks(lines.join("\n"), source))
    .replace(/^\[!\[CI\]\([^)]*\)\]\([^)]*\)\n+/m, "")
    .trimStart();
  const front = [
    "---",
    `title: ${JSON.stringify(source === "README.md" ? "User guide" : title)}`,
    `editUrl: ${JSON.stringify(`${GITHUB}/edit/main/${source}`)}`,
    "---",
    "",
    `> This page is generated from [\`${source}\`](${GITHUB}/blob/main/${source}) in the repository.`,
    "",
    "",
  ].join("\n");
  const file = join(OUT, `${target}.md`);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, `${front}${body}`);
}
console.log(`sync-docs: ${pages.size} pages`);

/**
 * A ```mermaid block becomes <pre class="mermaid"> (raw HTML), so the code highlighter leaves it
 * alone and the browser draws it (src/components/MarkdownContent.astro). Without JavaScript the
 * reader still sees the diagram's source.
 */
function mermaidBlocks(text) {
  const html = (s) => s.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
  return text.replace(
    /^```mermaid\n([\s\S]*?)^```[ \t]*$/gm,
    (_all, source) => `<pre class="mermaid">\n${html(source.trimEnd())}\n</pre>`,
  );
}

/** Rewrite relative Markdown links `](path)` of one source file. */
function rewriteLinks(text, source) {
  let fence = false;
  return text
    .split("\n")
    .map((line) => {
      if (/^\s*```/.test(line)) fence = !fence;
      if (fence) return line;
      // An image in the repository (the README's demo): the file itself, not GitHub's page for it.
      const images = line.replace(/!\[([^\]]*)\]\(([^)\s]+)\)/g, (all, alt, href) => {
        if (/^(https?:|\/)/.test(href)) return all;
        const target = posix.normalize(posix.join(posix.dirname(source), href));
        // An SVG goes with the site (GitHub serves raw SVG files as text, so an <img> of it fails).
        if (target.endsWith(".svg")) {
          const copy = join(site, "public", "repo", target);
          mkdirSync(dirname(copy), { recursive: true });
          writeFileSync(copy, readFileSync(join(repo, target)));
          return `![${alt}](${BASE}/repo/${target})`;
        }
        return `![${alt}](${GITHUB}/raw/main/${target})`;
      });
      return images.replace(/\]\(([^)\s]+)\)/g, (all, href) => {
        if (/^(https?:|mailto:|#|\/)/.test(href)) return all;
        const [path, anchor] = href.split("#");
        const target = posix.normalize(posix.join(posix.dirname(source), path));
        const page = pages.get(target);
        if (page !== undefined) {
          const url = `${BASE}/docs/${page.replace(/(^|\/)index$/, "$1")}`.replace(/\/?$/, "/");
          return `](${url}${anchor === undefined ? "" : `#${anchor}`})`;
        }
        const kind = isFolder(target) ? "tree" : "blob";
        return `](${GITHUB}/${kind}/main/${target}${anchor === undefined ? "" : `#${anchor}`})`;
      });
    })
    .join("\n");
}

function isFolder(path) {
  try {
    return statSync(join(repo, path)).isDirectory();
  } catch {
    return false;
  }
}

function* walk(folder) {
  for (const name of readdirSync(folder)) {
    const full = join(folder, name);
    if (statSync(full).isDirectory()) yield* walk(full);
    else yield full;
  }
}

// The homepage's test count (2026-12-09): the site said "800+" long after the suite passed 1,500.
// Count the test calls in test/ (it, test, and their .each/.skipIf/... forms) and round down to the
// hundred, so the number is a lower bound and never stale. `.each` counts once, so the real number
// of tests is higher.
let tests = 0;
for (const file of walk(join(repo, "test"))) {
  if (!/\.test\.(ts|tsx|mjs|js)$/.test(file)) continue;
  const text = readFileSync(file, "utf8");
  tests +=
    text.match(/\b(?:it|test)(?:\.(?:each|skipIf|runIf|fails|skip|todo|only)\b[^(]*)?\(/g)
      ?.length ?? 0;
}
const STATS = join(site, "src/generated/stats.json");
mkdirSync(dirname(STATS), { recursive: true });
writeFileSync(STATS, `${JSON.stringify({ testsAtLeast: Math.floor(tests / 100) * 100 })}\n`);
