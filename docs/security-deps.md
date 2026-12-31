# Node and dependency security

Garuda fetches untrusted pages and talks to MCP servers. So the Node runtime and the npm packages
that handle that data must have their security fixes. Garuda must not carry a known vulnerability
to its users. This page says how the project keeps to that (0.17).

## Node

- [src/nodeFloor.ts](../src/nodeFloor.ts) holds the release with the latest security fixes for
  each supported line: 22.24.0 and 24.24.0 (the Node.js security release of 2026-12-09), and
  26.15.1 (2026-12-17, the `JSON.parse` fix). Odd lines (23, 25) and lines before 22 get no fixes.
- Garuda warns on stderr at start when its Node is older than the entry for its line, or on a line
  with no fixes. It still runs: a user may need a day to update.
- `engines.node` in package.json names the same versions. npm and pnpm warn on install.
- Every workflow (CI, audit, release, website) asks `setup-node` for the newest release of its line
  (`check-latest: true`), not an older one on the runner image. Then
  `node scripts/check-node.mjs` stops the job when that Node is older than the table. So no
  release is built, tested or published with a Node that misses fixes.
- `pnpm package` builds the standalone binary, which holds Node itself. It refuses a Node that
  misses fixes.

- The **Audit** workflow also compares the table with Node's own release list each Monday and on
  `main` (`node scripts/check-node.mjs --table`), and fails when a line has a newer security release.
  The releases of November 11 and December 9, 2026 were missed: every check compared a Node with the
  table, and none checked the table. The list may not mark a fix in a regular release as a security
  release, so step 1 below stays.

With each Node.js security release (announced at
[nodejs.org/en/blog/vulnerability](https://nodejs.org/en/blog/vulnerability)):

1. Wait until the fixed versions are out (the announcement comes a week before).
2. Update the table, the date and the link in `src/nodeFloor.ts`, and `engines.node` in
   package.json (a test checks that they match).
3. Update the versions named in README.md, CONTRIBUTING.md, the user guide and the website's
   install page.
4. Release a patch version, so the start warning reaches users.

## Post-quantum TLS

The near-term quantum risk is "harvest now, decrypt later": traffic recorded today and decrypted
later. The defence is a post-quantum key exchange in TLS, and Garuda gets it from Node:

- Every supported Node line bundles OpenSSL 3.5 or later (Node 22.23.5 bundles 3.5.9). OpenSSL
  3.5 offers the hybrid `X25519MLKEM768` (RFC 10024) first in its default list.
- Garuda never sets its own key exchange list (no `ecdhCurve`, no change to
  `tls.DEFAULT_ECDH_CURVE`), so every connection to the model APIs and the web offers the hybrid,
  and uses it when the server supports it. `test/pqcTls.test.ts` fails if a source file sets one,
  or if Node's default or bundled OpenSSL falls below this.
- The sandbox's network proxy passes encrypted traffic through without decrypting it, so a
  sandboxed tool keeps its own TLS.
- SHA-256 (approval hashes, trust pins, patch ids) keeps about 128-bit security against a quantum
  computer: no change. The key file (`~/.garuda/credentials`, mode 0600) uses no cryptography.
- Out of Garuda's hands: whether each server accepts the hybrid, and npm's package signatures.

## npm packages

- The **Audit** workflow runs `pnpm audit` on each push, each pull request and each Monday. Any
  advisory in a shipped dependency fails it; a high or critical one in a build tool or in the
  website fails it too.
- Dependabot opens update pull requests each week for npm (package and website) and for the
  pinned GitHub Actions (each pinned to a full commit hash, with the tag in a comment; all run on
  Node 24). Turn on **Dependabot security updates** in the repository settings
  (Settings, Code security), so a security fix comes at once.

## Exceptions

An advisory with no fixed version may be ignored only with a reason and a defence in Garuda. Each
one is in `pnpm.auditConfig.ignoreGhsas` in package.json and in this table.

| Advisory | Package | Why Garuda is safe |
| --- | --- | --- |
| [GHSA-vfj7-8cjw-p6xm](https://github.com/advisories/GHSA-vfj7-8cjw-p6xm) | `braces` (through globby, micromatch) | No fixed version. A model pattern reached it through `glob` and `grep`: `{a,b}` 1900 times ran Node out of memory, and a deep nesting overflowed the stack. `assertSafePattern` (src/tools/files.ts) now refuses a pattern that brace expansion makes into more than 1000 patterns, or that nests `{…}` more than 10 deep. The team policy's `denyPaths` reach `braces` too; they come from the administrator, not the model. |
| [GHSA-fc5q-39xc-vjpf](https://github.com/advisories/GHSA-fc5q-39xc-vjpf) (CVE-2026-112366) | `picomatch` (through globby, micromatch) | No fixed version (through 4.0.7). A model pattern reached it through `glob` and `grep`: `+(*a)` blocked Node for 10 s on one file name of 29 characters, and each longer name takes longer. Garuda turns extglobs off in both calls to globby (`extglob: false`, src/tools/files.ts and the policy's `denyPaths` in src/permissions/sandboxPaths.ts), so `+(…)`, `*(…)`, `@(…)`, `?(…)` and `!(…)` are no longer extglobs. `.gitignore` files go through the `ignore` package, not picomatch. The dev tools (tsup, vite) and the website's build (astro, starlight: `site/package.json` ignores it too) use picomatch 4.0.7 only on Garuda's own files and patterns. |

## 0.17 updates

- `@modelcontextprotocol/client` 2.1.0 → 2.3.1: GHSA-6qxp-vccf-f47h (high, the OAuth client could
  send credentials to an authorization server that the MCP server chose) and GHSA-6prh-2h8m-c8cw
  (moderate, HTTP transports followed cross-origin redirects with custom headers and bodies).
  Garuda uses this transport and OAuth for remote MCP servers.
- `undici` 7.30.0 → 7.30.1 (Garuda's Claude client).
- `zod` 4.6.5 → 4.6.7: GHSA-mrhx-c7xc-m3w5 (high), one oversized array made one issue per element
  and could run Node out of memory. zod checks the model's tool input and the MCP SDK's messages
  from servers. The Audit workflow found it on its first run.
- Build and test tools: `@modelcontextprotocol/server` 2.3.1 (tests only), vite 8.3.5, esbuild
  0.28 (override), `source-map-js` 1.2.2; the website's astro, starlight and mermaid.

## 0.19.0 updates

The three majors that Dependabot opened (#25, #26, #27), each checked against its migration guide.
`pnpm audit --prod` finds nothing after them.

- `@anthropic-ai/sdk` 0.128.0 → 1.6.0. API version `2026-10-21`; the key goes out as
  `Authorization: Bearer`; `temperature`, `top_p` and `top_k` are refused (Garuda sends none;
  `test/anthropicSdk1.test.ts` checks the request). The license is now Apache-2.0 (was MIT). New
  transitive dependency: `@opentelemetry/api`. With no key, the SDK also reads the `ant` CLI's
  profiles in `~/.config/anthropic`; its `credentials` folder is now unreadable in the sandbox.
- `undici` 7.30.1 → 8.12.4 (Garuda's Claude client). Needs Node.js 22.19 or newer. HTTP/2 stays off
  for model requests (`STREAM_ALLOW_H2`): the 20-minute wait for quiet streams was checked on
  HTTP/1.1.
- `@agentclientprotocol/sdk` 1.7.0 → 2.4.0. Garuda uses only the stable ACP v1 surface and the app
  API that 2.x keeps. Its optional peer `@modelcontextprotocol/server` is loaded only by an
  experimental entry that Garuda does not use.
- Tests only: `@modelcontextprotocol/server` 2.3.1 → 2.4.0, to match that peer.

## 0.22 updates

Three majors, each checked against its migration notes. `pnpm audit --prod` finds nothing after
them.

- `ink` 7 → 8 (the chat). ink 8 parses the terminal's focus sequences and swallows them before
  `useInput`, so Garuda now reads them from stdin beside ink (`watchFocus`). Shift+Enter still adds
  a new line.
- `tsup` 8.5 → 9 (build only). The build output is unchanged; its Node floor (22.18) is met by
  Garuda's `engines`.
- `vscode-jsonrpc` 9 → 10 (loaded only when a language server starts). Garuda uses only its stable
  core (`createMessageConnection`, the stream reader and writer, `CancellationTokenSource`), so the
  update needed no code change; the LSP tests pass.

After 0.22.0 (Dependabot, #94 and #89), all minor or patch versions:

- `@anthropic-ai/sdk` 1.8.0 → 1.14.0 and `undici` 8.12.4 → 8.13.1 (Garuda's Claude client). The
  request tests pass, and a live run on Haiku 5.5 streamed, reported its usage and cost, and read
  76% of its tokens from the prompt cache.
- `@agentclientprotocol/sdk` 2.6.0 → 2.12.0. It is pinned to an exact version because Dependabot
  keeps the form of the first pin (#69), not for a known problem. The ACP tests pass.
- `@inquirer/prompts` 8.8.1, `vscode-jsonrpc` 10.0.2; build and test tools: `@biomejs/biome` 2.6.9,
  vite 8.4.0, vitest 5.1.2, and the Node and React types.
- Biome 2.6.9 adds a CSS check (descending specificity) with three warnings in the website's
  stylesheet; they are warnings, not errors, and `biome check` still passes.
- The website's `astro` 7.4.12 → 7.4.13. It brings in the `rolldown` bundler with its platform
  builds, a build-time tool only. The 69 built pages are the same, except the generator tag.
- `cross-spawn` 7.0.6 → 7.1.2 (through `@modelcontextprotocol/client`, which starts stdio MCP
  servers): [GHSA-ghv9-86vm-4v8m](https://github.com/advisories/GHSA-ghv9-86vm-4v8m) (critical),
  command injection on Windows when it starts a batch file. Garuda does not support native Windows,
  so its users were not exposed; the Audit workflow failed on it all the same. The MCP client's
  range (`^7.0.5`) already allows the fixed versions, so a lockfile refresh fixed it, with no
  override (`pnpm update cross-spawn --depth Infinity`).

## After 0.23.0

- `css-what` 6.2.2 → 8.1.0, through an override (`pnpm.overrides`), for three moderate advisories:
  [GHSA-4x64-245j-54h4](https://github.com/advisories/GHSA-4x64-245j-54h4) (a selector can carry
  raw CSS delimiters), [GHSA-2xp8-p559-r942](https://github.com/advisories/GHSA-2xp8-p559-r942)
  and [GHSA-9j36-46c5-8qff](https://github.com/advisories/GHSA-9j36-46c5-8qff) (deeply nested
  selectors overflow the stack). The path is `web_fetch` → `node-html-markdown` →
  `node-html-parser` → `css-select` → `css-what`. No release of that chain moves to css-what 8:
  `node-html-markdown` 2.0.0 (the latest) needs `node-html-parser` 6, which needs `css-select` 5.
  css-what 8 is ESM only and keeps the exports that css-select 5 uses (`parse`, `isTraversal`,
  `SelectorType`, `AttributeAction`); Node 22.23 and later load it from css-select's `require`.
  The web fetch tests pass, and `querySelector` and `querySelectorAll` work.
- Garuda was not exposed: the advisories need an attacker's CSS selector, and no selector comes
  from a page. `node-html-markdown` converts the page's HTML and never calls `querySelector`; only
  that function parses a selector.
- The override fixes the repository, the Audit workflow and the standalone binary (its bundle comes
  from this lockfile). An `npm install` of the package does not apply a package's overrides, so it
  still gets css-what 6.2.2 under css-select 5, with the path above unreachable. To carry 8.1.0 to
  npm users too, the HTML-to-Markdown packages would have to go into Garuda's own `dist` bundle.
- The website (`site/`, build only; nothing of it ships in Garuda), four moderate advisories.
  `css-what` 7.0.0 → 8.1.0 for the same three, through an override: astro's `svgo` 4.1.0 (the latest)
  still asks for `^7.0.0`. `semver` 7.8.5 → 7.8.6 for
  [GHSA-rfgr-cjwv-66j6](https://github.com/advisories/GHSA-rfgr-cjwv-66j6) (a slow regular
  expression), through a lockfile refresh. The built site is the same, byte for byte, and `svgo`
  still optimizes an SVG with style selectors. The Audit workflow did not fail on these: for the
  website it stops only at high and critical.
- 2026-12-30: `domutils` 3.2.2 → 4.1.2 through an override, in Garuda and in the website, for six
  advisories: GHSA-42h4-gpjh-8xhf and GHSA-67qx-9g9r-35qr (high), GHSA-qx47-vpjg-465w,
  GHSA-f3vc-4w2g-4762, GHSA-5pwf-qwq7-cwxj and GHSA-pvqx-4ghw-x6gp (moderate): slow or deep recursion on
  nested documents. It sits under `css-select`, which runs only in `querySelector`, so `web_fetch` does
  not reach it. An `npm install` still gets the old version, as for `css-what` above.
- 2026-12-30: `es-toolkit` 1.52.0 → 1.54.0, a lockfile refresh, for GHSA-mc5p-3gj7-h877 (high): its
  `template` runs options as code. `ink` imports only `throttle`. An `npm install` gets the fixed version.

## After 0.24.0: `web_fetch`'s converter

`node-html-markdown` is out, and `turndown` 7.2.5 is in, with one dependency of its own
(`@mixmark-io/domino` 2.3.0). Two reasons:

- The overrides above did not reach npm users: `npm audit` showed them 6 packages with advisories (2
  high), and `npm audit fix --force` offered Garuda 0.0.1, the placeholder. Now an `npm install` has
  none, and the `css-what` and `domutils` overrides are gone, because nothing here uses those packages.
- A page could freeze Garuda. 24 KB of nested `<b>` kept `node-html-markdown` busy for 94 seconds, and
  5,000 nested `<div>` overflowed its stack. Garuda's own patterns, which cut out scripts and
  navigation, took time that grew with the square of the page's size. The conversion is synchronous, so
  Esc did not help. Turndown works on a parsed document, which also does the cutting. Some input is slow
  in any HTML parser (50,000 different `<font>` tags), so V8 stops the conversion after 10 seconds
  (`node:vm`'s `timeout`), and the model gets an error.

The output is about a fifth shorter on Garuda's own 75 site pages, mostly because table columns are not
padded.
