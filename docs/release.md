# Release

Garuda is published to npm as `@garuda-agent/garuda` (the npm organization `garuda-agent`). The
command is `garuda`. Homebrew installs the same npm package through the tap
`madhu-sv/homebrew-garuda`.

## The package

- `package.json` `files` puts only `dist/**/*.js`, `LICENSE`, `NOTICE`, `README.md`, `SECURITY.md`,
  `CHANGELOG.md` and the macOS helper (`native/bin/garuda-reap` and its source) in the package: no
  source maps, tests or the standalone bundle.
- The `prepack` script runs `pnpm build`, so `npm pack` and `npm publish` always use a fresh build.
- To see what goes in the package: `npm pack --dry-run`.

## A release

0. Check the Node table and the audit: `node scripts/check-node.mjs` and `pnpm audit --prod`
   pass, and no Node.js security release is due with versions newer than `src/nodeFloor.ts`
   (see [security-deps.md](security-deps.md)). `node scripts/after-release.mjs --check` passes: the
   demo shows the last release line. The release workflow runs it too.
1. Set the version in `package.json` and `src/version.ts` (a test checks that they match), add the
   release notes, and merge to `main`. The README, `docs/guide/status.md`, `SECURITY.md` and the
   homepage name the version too: `test/releaseDocs.test.ts` fails when one is old. Then read the
   pages that describe what changed, also the site's own (`site/src/content/docs/docs/*.md`:
   index, quick start, security, editors); no test can check those.
2. Tag the merge commit and push the tag:

   ```sh
   git tag -a v0.14.1 -m "Garuda 0.14.1" && git push origin v0.14.1
   ```

3. The workflow `.github/workflows/release.yml` runs: a macOS job builds the helper `garuda-reap`
   (`node scripts/build-native.mjs --require`: universal arm64 + x86_64, ad-hoc signed) and hands it
   to the publish job, which checks that `npm pack` holds `native/bin/garuda-reap`. Then it checks that the tag matches the version,
   runs `pnpm check`, and publishes with npm trusted publishing. The repository holds no npm token.
   npm adds a provenance statement that links the package to the workflow run.
4. Wait for the registry. For 0.20.1 the Publish step ended at 13:12, and the registry recorded the
   version at 13:16: for those minutes `npm view @garuda-agent/garuda@<version>` answers 404 and
   `latest` does not move. That is a delay, not a failure; publish nothing by hand.
5. Check the package: `npm pack @garuda-agent/garuda@<version>`; its gitHead is the merge commit,
   and it holds `native/bin/garuda-reap`.
6. On an updated `main`, on a Mac with asciinema and agg:

   ```sh
   node scripts/after-release.mjs
   ```

   It checks that npm's package comes from the tag, writes the hash into the Homebrew formula, and
   records the README's demo again, so the GIF shows the new version (see
   [docs/demo/README.md](demo/README.md)). Watch the GIF, commit both in one pull request, and copy
   the formula to the tap (the script prints the commands).

### A hotfix (0.23.1)

When `main` holds work that is not ready to ship, build the patch release from the last tag:

1. `git checkout -b release-0.23.1 v0.23.0`, commit the fix with the new version, run `pnpm check`.
2. Run CI against the old release, not against `main`: `main` has moved on, so a pull request to it has
   conflicts, and GitHub starts no CI for a pull request with conflicts. Push the old release as a
   branch and open the pull request against it:

   ```sh
   git push origin v0.23.0^{commit}:refs/heads/release-0.23
   git push -u origin release-0.23.1   # pull request: base release-0.23, compare release-0.23.1
   ```

   When CI is green, tag the commit of `release-0.23.1` and push the tag. The release workflow runs
   from the tag, and the package's gitHead is this commit, not one on `main`. Then close the pull
   request and delete both branches.
3. Bring the same fix, the version and the release notes to `main` with a pull request of its own.

## The first publish (done for 0.14.1)

npm can configure a trusted publisher only for a package that exists. So the package name was taken
with a placeholder, published by hand, and every real version comes from the release workflow with
provenance. For a new package, do the same:

1. Log in and check the organization:

   ```sh
   npm login                      # opens the browser; use the account that owns garuda-agent
   npm whoami
   npm org ls garuda-agent        # you are listed as owner
   ```

2. Publish a placeholder from an empty folder (only a `package.json`):

   ```sh
   mkdir /tmp/garuda-placeholder && cd /tmp/garuda-placeholder
   printf '{\n  "name": "@garuda-agent/garuda",\n  "version": "0.0.1",\n  "description": "Placeholder. Install 0.14.1 or later.",\n  "license": "Apache-2.0"\n}\n' > package.json
   npm publish --access public    # npm asks for your 2FA code
   ```

3. On npmjs.com, open the package, **Settings**, **Trusted Publisher**, choose GitHub Actions, and
   enter: organization or user `madhu-sv`, repository `garuda`, workflow filename `release.yml`
   (the name only), environment `npm`. Under **Allowed actions**, allow direct publish: a new
   trusted publisher may only stage a version, and the workflow then fails with
   `403 OIDC permission denied for this action`.
4. Set **Publishing access** to "Require two-factor authentication and disallow tokens".
5. On GitHub, **Settings**, **Environments**, make the environment `npm`: a deployment rule for tags
   `v*`, and optionally yourself as a required reviewer (each release then waits for your approval).
6. Push the version tag. The workflow publishes it. If it fails, fix the setting and use **Re-run
   failed jobs**; the tag stays.
7. Deprecate the placeholder:

   ```sh
   npm deprecate @garuda-agent/garuda@0.0.1 "Placeholder. Use 0.14.1 or later."
   ```

The workflow skips a version that is already on npm, so a version published by hand is not an
error.

## Homebrew

The tap is the GitHub repository `madhu-sv/homebrew-garuda`. Its file `Formula/garuda.rb` is a copy
of `packaging/homebrew/garuda.rb` with the release's tarball hash. For each release:

```sh
v=0.14.1
url="https://registry.npmjs.org/@garuda-agent/garuda/-/garuda-$v.tgz"
curl -sSfL "$url" | shasum -a 256
```

Put the version in `url` and the hash in `sha256`, commit to the tap, then check it:

```sh
brew update && brew reinstall madhu-sv/garuda/garuda && brew test madhu-sv/garuda/garuda
brew audit --strict --online madhu-sv/garuda/garuda
```

The first time, `brew trust --formula madhu-sv/garuda/garuda` is necessary before the install:
Homebrew loads a formula from a third-party tap only after you trust it. `brew test` turns on
Homebrew's developer mode; `brew developer off` turns it off.

Users install with:

```sh
brew tap madhu-sv/garuda
brew trust --formula madhu-sv/garuda/garuda
brew install garuda
```

homebrew-core needs a more widely used project, so the tap is the way for now.

## The website: search and share previews

The site (`site/`) has a sitemap (`sitemap-index.xml`), a canonical link per page, share tags with
an image (`site/public/og.png`, 1200×630) on every page, and structured data
(`SoftwareApplication`) on the landing page. The settings are in `site/src/seo.ts`.

Google Search Console, once:

1. In Search Console, add a property of the type **URL prefix**: `https://madhu-sv.github.io/garuda/`.
2. Choose the verification method **HTML tag**. Copy only the value of `content="…"` into
   `GOOGLE_SITE_VERIFICATION` in `site/src/seo.ts`, merge, and wait for the Pages workflow.
3. Click **Verify**. Then, under **Sitemaps**, submit `sitemap-index.xml`, and use **URL
   inspection** → **Request indexing** for the home page, the docs and each blog post.

A new share image: replace `site/public/og.png` (1200×630). LinkedIn keeps a preview for a while; its
Post Inspector (linkedin.com/post-inspector) loads the new one.

## Blog comments and the contact page

The settings are in `site/src/community.ts`. While a value is empty, that part stays hidden: a blog
post then shows a link to GitHub issues instead of comments.

Comments use giscus: one thread per post, stored as a GitHub Discussion, with replies and reactions.
Readers sign in with GitHub. To turn them on, once:

1. On GitHub, **Settings → General → Features**: turn on **Discussions**.
2. In **Discussions**, create a category named `Blog comments` of the type **Announcement** (only
   maintainers and giscus can start threads there; everyone can reply).
3. Install the giscus app on the repo: github.com/apps/giscus → **Install** → only `madhu-sv/garuda`.
4. On giscus.app, enter `madhu-sv/garuda`, choose the category `Blog comments` and the mapping
   "pathname". Copy `data-repo-id` and `data-category-id` into `repoId` and `categoryId`.
5. Merge, wait for the Pages workflow, and open a blog post.

The contact page (`/contact/`) shows GitHub issues and SECURITY.md always, and LinkedIn and the email
address when `linkedin` and `email` are set. The email address is joined in the browser, so simple
harvesters that read the HTML miss it; use an address that can take some spam.
