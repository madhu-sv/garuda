import { describe, expect, it } from "vitest";
import { ConversionTimeout, htmlToMarkdown } from "../src/web/markdown.js";

const md = async (html: string) => (await htmlToMarkdown(html)).markdown;

describe("HTML to Markdown for web_fetch", () => {
  it("keeps the title apart, and drops scripts, navigation, comments and inline pictures", async () => {
    const page = await htmlToMarkdown(
      '<html><head><title>T &amp; U</title><style>x{}</style></head><body><nav>menu</nav><p>a<!-- hidden --></p><script>steal()</script><form>f</form><img src="data:image/png;base64,AAAA" alt="i"><img src="/p q.png" alt="pic"></body></html>',
    );
    expect(page).toEqual({ title: "T &amp; U", markdown: "a\n\n![pic](/p%20q.png)" });
  });

  it("writes headings, links, code and compact nested lists", async () => {
    expect(await md('<h2>Use<a href="#use"></a></h2><p><a href="/x">the <b>x</b></a></p>')).toBe(
      "## Use\n\n[the **x**](/x)",
    );
    expect(await md('<pre><code class="language-ts">const a = 1;\n  b();</code></pre>')).toBe(
      "```ts\nconst a = 1;\n  b();\n```",
    );
    expect(await md("<ul><li>1<ul><li>1.1</li></ul></li><li>2</li></ul>")).toBe(
      "* 1\n  * 1.1\n* 2",
    );
    expect(await md('<ol start="3"><li>a</li><li>b</li></ol>')).toBe("3. a\n4. b");
  });

  it("writes tables: a pipe in a cell is escaped, an empty cell stays a cell", async () => {
    const html =
      "<table><caption>Cap</caption><thead><tr><th>A</th><th>B</th></tr></thead><tbody><tr><td>x|y</td><td>1<br>2</td></tr><tr><td></td><td>k</td></tr></tbody></table><p>after</p>";
    expect(await md(html)).toBe("Cap\n\n| A | B |\n| - | - |\n| x\\|y | 1 2 |\n|  | k |\n\nafter");
  });

  it("a table around another table is a layout: only the inner one is a table", async () => {
    const html = "<table><tr><td><p>left</p><table><tr><td>in</td></tr></table></td></tr></table>";
    expect(await md(html)).toBe("left\n\n| in |\n| - |");
  });
});

describe("a hostile page", () => {
  it("with very deep nesting converts", async () => {
    // node-html-markdown: 94 s for the first one, a stack overflow for the second.
    expect(await md(`${"<b>".repeat(8_000)}x`)).toContain("x");
    expect(await md(`${"<div>".repeat(5_000)}x`)).toBe("x");
  });

  it("that is slow in the parser stops at the time limit, and the next page works", async () => {
    // Each paragraph opens all the <font> tags again: minutes of work in the parser.
    const fonts = Array.from({ length: 50_000 }, (_, i) => `<font c${i}>`).join("");
    const started = performance.now();
    await expect(htmlToMarkdown(fonts + "<p>x</p>".repeat(2_000), 300)).rejects.toThrow(
      ConversionTimeout,
    );
    expect(performance.now() - started).toBeLessThan(5_000);
    expect(await md("<p>next</p>")).toBe("next");
  });

  it("cannot use a slow regular expression of Garuda's own", async () => {
    await expect(htmlToMarkdown("<title>".repeat(700_000), 300)).rejects.toThrow(ConversionTimeout);
  });
});
