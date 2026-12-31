import { runInNewContext } from "node:vm";
import type Turndown from "turndown";
import type { HtmlNode } from "turndown";

/**
 * HTML to Markdown for `web_fetch` (turndown since 0.24.1; node-html-markdown before). The HTML comes
 * from any page, so it can be made to cost time: 24 KB of nested `<b>` took the old converter 94
 * seconds, and some input is slow in every HTML parser. The work is synchronous, so nothing else runs
 * meanwhile, not even Esc. It therefore has a hard time limit.
 */

export const CONVERT_TIMEOUT_MS = 10_000;

export class ConversionTimeout extends Error {
  constructor(ms: number) {
    super(`The page's HTML took more than ${ms / 1000} seconds to convert. Garuda stopped it.`);
  }
}

/** Not content: scripts, navigation, forms and embedded things. The title goes out on its own. */
const DROP = [
  "script",
  "style",
  "noscript",
  "template",
  "iframe",
  "svg",
  "canvas",
  "nav",
  "footer",
  "aside",
  "form",
  "button",
  "select",
  "object",
  "embed",
  "title",
];

export interface MarkdownPage {
  title?: string;
  markdown: string;
}

export async function htmlToMarkdown(
  html: string,
  timeoutMs: number = CONVERT_TIMEOUT_MS,
): Promise<MarkdownPage> {
  // Loaded on first use, not at startup (N3).
  const { default: Converter } = await import("turndown");
  // A new converter per page: one that the limit stopped may be in a broken state.
  return withTimeLimit(timeoutMs, () => {
    const title = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1]?.trim();
    return { ...(title ? { title } : {}), markdown: converter(Converter).turndown(html).trim() };
  });
}

/** Run synchronous code; V8 stops it after `ms`, also inside a library or a regular expression. */
function withTimeLimit<T>(ms: number, work: () => T): T {
  try {
    return runInNewContext("work()", { work }, { timeout: ms }) as T;
  } catch (error) {
    if ((error as { code?: unknown } | null)?.code === "ERR_SCRIPT_EXECUTION_TIMEOUT") {
      throw new ConversionTimeout(ms);
    }
    throw error;
  }
}

function converter(Converter: typeof Turndown): Turndown {
  const turndown = new Converter({
    headingStyle: "atx",
    codeBlockStyle: "fenced",
    bulletListMarker: "*",
    hr: "---",
  });
  turndown.remove(DROP);
  turndown.addRule("listItem", {
    filter: "li",
    replacement: (content, node) => {
      const marker = listMarker(node);
      const text = content
        .trim()
        .replace(/\n{2,}(?=\s*(?:\*|\d+\.) )/g, "\n")
        .replace(/\n(?=.)/g, `\n${" ".repeat(marker.length)}`);
      return `${marker}${text}${node.nextSibling === null ? "" : "\n"}`;
    },
  });
  // A picture inside the page (data:) is only noise for the model.
  turndown.addRule("image", {
    filter: "img",
    replacement: (_content, node) => {
      const src = node.getAttribute("src") ?? "";
      if (src === "" || /^data:/i.test(src)) return "";
      return `![${oneLine(node.getAttribute("alt") ?? "")}](${src.replace(/\s/g, "%20")})`;
    },
  });
  // A link with no text (an anchor beside a heading) says nothing.
  turndown.addRule("emptyLink", {
    filter: (node) => node.nodeName === "A" && node.textContent?.trim() === "",
    replacement: (content) => content,
  });
  addTables(turndown);
  return turndown;
}

function listMarker(item: HtmlNode): string {
  const list = item.parentNode;
  if (list?.nodeName !== "OL") return "* ";
  const start = Number(list.getAttribute("start") ?? "1");
  const index = Array.prototype.indexOf.call(list.children, item);
  return `${(Number.isInteger(start) ? start : 1) + index}. `;
}

/** Markdown tables. A table that holds another table is a page layout: its cells are blocks. */
function addTables(turndown: Turndown): void {
  const known = new WeakMap<HtmlNode, { layout: boolean; first: HtmlNode | undefined }>();
  const tableOf = (node: HtmlNode) => {
    let table: HtmlNode | null = node;
    while (table !== null && table.nodeName !== "TABLE") table = table.parentNode;
    if (table === null) return { layout: true, first: undefined };
    let info = known.get(table);
    if (info === undefined) {
      info = {
        layout: table.getElementsByTagName("table").length > 0,
        first: table.getElementsByTagName("tr")[0],
      };
      known.set(table, info);
    }
    return info;
  };
  turndown.addRule("cell", {
    filter: ["th", "td"],
    replacement: (content, node) =>
      tableOf(node).layout
        ? `\n\n${content.trim()}\n\n`
        : ` ${oneLine(content).replace(/(?<!\\)\|/g, "\\|")} |`,
  });
  turndown.addRule("row", {
    filter: "tr",
    replacement: (content, node) => {
      const { layout, first } = tableOf(node);
      if (layout) return `\n\n${content}\n\n`;
      const line = `|${content}\n`;
      return node === first ? `${line}|${" - |".repeat(node.children.length)}\n` : line;
    },
  });
  turndown.addRule("tableParts", {
    filter: ["thead", "tbody", "tfoot"],
    replacement: (content) => content,
  });
  turndown.addRule("caption", {
    filter: "caption",
    replacement: (content) => `${oneLine(content)}\n\n`,
  });
  turndown.addRule("table", {
    filter: "table",
    replacement: (content) => `\n\n${content.trim()}\n\n`,
  });
}

const oneLine = (text: string) => text.replace(/\s+/g, " ").trim();
