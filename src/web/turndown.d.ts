/** The part of turndown that Garuda uses. Its own types need the DOM library, which Garuda does not load. */
declare module "turndown" {
  export interface HtmlNode {
    readonly nodeName: string;
    readonly parentNode: HtmlNode | null;
    readonly nextSibling: HtmlNode | null;
    readonly textContent: string | null;
    readonly children: ArrayLike<HtmlNode>;
    getAttribute(name: string): string | null;
    getElementsByTagName(name: string): ArrayLike<HtmlNode>;
  }
  export default class Turndown {
    constructor(options?: Record<string, string>);
    addRule(
      name: string,
      rule: {
        filter: string | string[] | ((node: HtmlNode) => boolean);
        replacement: (content: string, node: HtmlNode) => string;
      },
    ): this;
    remove(filter: string[]): this;
    turndown(html: string): string;
  }
}
