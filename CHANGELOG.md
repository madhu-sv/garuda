# Changelog

## 0.25.0 (2026-12-31)

Garuda works with Google's Gemini models.

- **Gemini models.** `garuda setup` offers Google (Gemini), or use `-m google/gemini-4-hydrogen` with
  `GEMINI_API_KEY`. Prices, the 1M window, `/thinking low` to `xhigh`, parallel tool calls and MCP tools
  work; Garuda's evals have not measured it yet. Google may use what a free key sends to improve its
  products: use a paid key for private code. See [Gemini](docs/guide/models.md#gemini-025).
- When Garuda cannot reach an OpenAI-compatible server, the error names the host and the reason (DNS, no
  answer, a certificate). It said only "fetch failed".

## 0.24.1 (2026-12-31)

**A security fix: update if you use `web_fetch`.** A web page could make Garuda stop responding.

- Security: a web page could freeze Garuda. `web_fetch` converts HTML to Markdown, and a 24 KB page of
  nested tags kept it busy for 94 seconds, when Esc does not work either. The conversion now uses
  another library (`turndown`) and stops after 10 seconds with an error. Pages with very deep nesting,
  which failed before, work.
- `npm audit` finds nothing in an install of Garuda. It listed 6 packages under the old converter (2
  high; not reachable in Garuda). See
  [Node and dependency security](docs/security-deps.md#after-0240-web_fetchs-converter).
- Releases: `node scripts/after-release.mjs` checks the npm package, updates the Homebrew formula and
  records the README's demo again. The release workflow stops when the demo is older than the last
  release line (it still showed 0.23.0).
- Docs: `SECURITY.md` names 0.24.x as the supported version (it still said 0.18.x). The site's quick
  start, security and editor pages describe the review of what commands change, and the editor
  commands of 0.24.0. A test now fails when the README, the status page, `SECURITY.md` or the homepage
  names an old version.
- The Homebrew formula in the repository names 0.24.0 and its tarball hash.

## 0.24.0 (2026-12-31)

You see what a command changed, and large MCP servers cost far less. Claude Sonnet 5.6 is the
recommended model.

- **The chat and editors show you what a command changed.** After a sandboxed command of the model that
  changed project files (`sed -i`, a script), you see the diff and keep the changes or put the files
  back. Until now only edits asked. No question for ignored files, untracked build output, or files
  whose edits you allowed. `-p` and jobs are as before. `"commands": { "mode": "direct" }` turns it
  off; a project's own setting needs your consent. See
  [Review of what commands change](docs/guide/safety.md#review-of-what-commands-change-024).
- **MCP servers with many tools cost far less.** Every request carried the definitions of all tools: two
  servers with 54 tools added about 58,000 tokens to each one, $0.20 of a $0.22 session that used none
  of them. Large lists now load on demand: the model sees the names, `mcp_find` gives it the
  definitions it needs, and `mcp_call` runs a tool, with your rules, hooks and approvals for the real
  tool. `/mcp` shows what each server adds. `"load": "always"` on a server keeps the old way. In a live
  check with the same two servers, the context was 19,000 tokens, not 62,000. See
  [MCP servers](docs/guide/tools.md#mcp-servers).
- **Claude Sonnet 5.6 is the recommended model.** `garuda setup` offers it first, `sonnet` means it, and
  `garuda advise` compares it with Haiku 5.5. The price is that of Sonnet 5, with cache reads at half.
  Your own default does not change by itself: run `garuda setup`, or edit `"default"` in
  `~/.garuda/models.json`. Garuda's evals have not measured it yet. Opus 5.6 and Fable 5.2 are known
  too, with their prices; `opus` and `fable` mean them.
- The newest Claude models refuse a request when something before an earlier thinking block changed.
  Compaction now leaves out the thinking that this affects, and a session that you resume after an edit
  of `AGENTS.md` or an update goes on without its old thinking, with a note, not an error.
- Editors (ACP): `/undo`, `/redo`, `/diff` and `/compact` work in the editor. After a plan-mode
  turn, the editor asks "Build this plan?", as the terminal does; "Build it now" switches the
  editor's mode and builds. This is goals step 2a: the core builds each question as an offer and
  each of these commands' results as data, and the front ends only show them (architecture rule
  8), so a desktop app can reuse them.
- Staged mode says when a commit or a branch change stayed in the staging copy: it was lost with no word.
- Wide terminals: text above a diff in a question shows once, not in both columns.
- Docs: a measurement for staged commands as the default. On real repositories, Sonnet 5.5 changed a
  source file by a command only, with no diff question, in half of its runs; staged mode would ask
  about 1.6 times per run. See
  [bounded changes](docs/lld/bounded-changes.md#measurement-should-staged-be-the-default-2026-12-22).
- Docs: an architecture overview as an SVG (`docs/diagrams/garuda-architecture.svg`), on the
  Architecture page and the site. Each label is checked against the code: reads and edits run in
  Garuda with path checks, only commands run in the OS sandbox, staged commands are opt-in, and the
  audit log records every layer.
- Design: SuperAgent mode is the unsupervised run, from approved goal files to tested code on a
  branch, ready for review (`garuda superagent <use-case|all>`). The goals interview that writes
  the goal files is a support role: `garuda goals new` and `/goals`. With no goals,
  `garuda superagent` offers the interview. See [Goals](docs/lld/goals.md#decisions).
- Design: one core for every front end. Garuda will have a desktop app of its own. The core builds
  each question as an offer and each command result as data; the terminal, ACP and the desktop
  app only render them.
- Design (draft): [the desktop app](docs/lld/desktop.md). It works on first open with good
  defaults, has an editor for reading and review, and needs one settings schema in the core, with
  `garuda config` to show each value in force and its source.
- Design: SuperAgent runs show the model its budget and time each round, take `effort` from the
  goal, and give it `report_problem`; the goal interview's skill states the goal, the reason and
  the end, not a script. From the claude.dev article "Unhobbling agent harnesses".
- Design: papercuts in a SuperAgent run are noted, not fixed. The run changes only what its goal
  needs, stops on a red base, finds flaky checks with one rerun, and offers a goal for the
  papercuts it found. `garuda jobs problems` lists Garuda's own faults across runs.
- Website: the homepage's test count comes from the test files at each build (it said "800+" when
  the suite had passed 1,500); the homepage names the editors (ACP) and staged commands. The guide
  says why keys are in a file and not yet in the OS keychain.
- The weekly audit fails when Node has a newer security release than Garuda's minimums, so a stale
  minimum shows up within a week.

## 0.23.1 (2026-12-30)

**Update Node.** Garuda now asks for Node 22.24.0, 24.24.0 or 26.15.1, or a later release of the same
line. The start warning, `engines` and the install docs still named the fixes of October.

- **Node 26 before 26.15.1 has a critical bug** (CVE-2026-143945): malformed JSON corrupts memory in
  `JSON.parse`, also when the program catches the error. Garuda reads JSON that others write: a
  project's `package.json` and `.garuda/` files, answers of MCP servers, model and search APIs. So a
  hostile project could crash it, and Node's advisory does not rule out worse. We know of no attack on
  Garuda. Node 22 and 24 do not have this bug.
- The Node.js security release of December 9 (17 fixes, 4 of them high: TLS, HTTP/2, crypto) sets the
  minimum for the 22 and 24 lines. The release of November 11 was missed here too.
- Garuda itself does not change. A standalone binary holds its own Node: build it again.
- Dependencies with advisories since 0.23.0: `css-what` and `domutils` (under `web_fetch`, not reachable
  there), `es-toolkit` and `semver`, in the lockfile and the standalone binary.

## 0.23.0 (2026-12-04)

Scheduled jobs you can trust (the wishlist's P0): one runner owns a job, each phase is recorded,
and `garuda jobs status|stop|retry|recover|approve` replaces any hand edit of a job file. A job
runs under the limits you approved, with its own copy of `node_modules`; checks decide "ready",
a stopped job is "saved on a branch", and a budget caps its tokens, time and cost. Also: memory
that keeps facts current, plan-mode notes that say when plan mode is off and that only you
schedule, goal files with `garuda goals` (the first step of goal runs), post-quantum TLS kept on,
and fixes for npm's update question in the sandbox and for `/exit`.

- Plan mode: the agent knows that only the user schedules a plan, with `/schedule`, which takes the
  last plan written in plan mode. An agent had told a user that two runs were "queued up" when
  nothing was; now it tells the user to type `/schedule`, and to write a part of a plan in plan
  mode first.
- Plan mode: the first build turn after plan mode tells the agent that plan mode is off. The plan
  turns' notes stay in the conversation, and with no word of the switch an agent read them and
  asked the user to leave plan mode while build mode was on.
- Website: DOMPurify 3.5.1 through mermaid (GHSA-hrxw-jjj6-2g2j, high; GHSA-qm7q-q8h9-jg8q,
  moderate), a lockfile refresh. Garuda's own package was not affected.
- Security: post-quantum TLS stays on. Node's OpenSSL 3.5 offers the hybrid `X25519MLKEM768` key
  exchange (RFC 10024) by default, and Garuda never sets its own list. A new test fails if code
  ever does, or if Node's default or OpenSSL version drops below that. No change in behaviour;
  see [Node and dependency security](docs/security-deps.md#post-quantum-tls).
- Goals, step 1: goal files in `goals/` (an optional global `goals.md` and one
  `<use-case>_goals.md` per use case, Markdown with TOML front matter), and `garuda goals
  [use-case]`, which merges each use case with the global goal and checks the seven readiness
  rules ([guide](docs/guide/goals.md)). Goal runs and SuperAgent mode come next.
- Design: the user's decisions on goals ([docs/lld/goals.md](docs/lld/goals.md#decisions)). Goals live
  in `goals/` in git: an optional global `goals.md` and small `<use-case>_goals.md` files that can go
  to subagents; approvals stay local. Goal runs write the risk tests first. SuperAgent mode is the
  guided way to make goals, also for a brand-new project; `garuda run --goal` runs one.
- Memory keeps facts current. When a fact changes ("Tests run with: pnpm test" after "Tests run
  with: npm test"), `remember` replaces the old line instead of adding a second one, and the
  approval question shows the line that goes. Before, the next session loaded both and could not
  tell which was true. The idea came from Google's "AI Agent Clinic" episode on agent memory.
- A budget for the whole job (wishlist P0 4): `"budget": { "tokens", "minutes", "costUsd" }` in a job
  file, approved with the job. Tokens cover the turn, its subagents and the review; the time starts
  with the run; the cost limit stops a model call that could pass it. At a limit the job commits,
  checks and reports "saved on a branch" with the limit, its usage, and usage it could not measure.
- Job verdicts that the checks decide (wishlist P0 3). A job has checks: its test command as
  `tests`, plus a plan's ```` ```checks ```` block (`types: npx tsc --noEmit`). Each runs before and on
  the job's commit, and the report names that commit. A required check that fails or does not
  run, or a branch that moved after the checks, gives "needs a look" with what is open in words. A
  job that stopped is "saved on a branch", never "ready". `reviewModel` lets another model review.
- Jobs run under the limits you approved (wishlist P0 2). `/schedule` records the limits and their
  hash; a job whose list, write scope, network, folders, test command or steps changed since then
  stops before it starts, names the fields, and `garuda jobs approve <id>` approves it again. With
  no write scope, the "Yes" choice says the job may write anywhere in its worktree. Each job gets
  its own copy-on-write clone of `node_modules` and the venvs, so parallel jobs never share a
  cache; where the file system cannot clone, the shared link stays, with a note.
- Jobs survive a crash (wishlist P0 1). One runner owns a job at a time (a claim file made with
  `O_EXCL`), so two runners, or two night shifts, never run one job twice. Each phase is recorded
  as it ends. `garuda jobs` lists the jobs with their state; `garuda jobs status|stop|retry|recover
  <id>` replaces the hand edit of the job's JSON. `recover` finishes an interrupted job from its
  last phase with no second commit; when the change itself was interrupted, `--keep` commits what
  is there (the verdict says it did not finish) and `--again` runs the change again.
- Design: jobs you can trust, the wishlist's P0 ([docs/lld/jobs-p0.md](docs/lld/jobs-p0.md)): a
  claim and phases so a job survives a crash, limits approved with a hash, a verdict that the
  checks decide, and a budget for the whole job. Built next, one patch per item.
- Chat: `/exit` and `/quit` end the chat as Ctrl-D does. The screen keeps the conversation and the
  session line, with no "/exit" line, no input box and no footer left behind.
- Sandbox: no update checks. A sandboxed command gets `NPM_CONFIG_UPDATE_NOTIFIER=false` and
  `NO_UPDATE_NOTIFIER=1`, so npm's weekly check for a newer npm no longer asks "Let a command reach
  registry.npmjs.org?" before `npm test`. Found when the README demo was recorded. An allowlisted
  value of your own wins.
- Design: goals and SuperAgent mode ([docs/lld/goals.md](docs/lld/goals.md)). Plan mode helps turn
  a request into a goal file with a checkable outcome, what must not break, limits and skills; a
  readiness check decides when it can run; a goal run works in rounds until the goal's checks
  pass, and ends at a branch for review. Designed only; nothing is built yet.
- README: a short demo at the top (`docs/demo/garuda-demo.gif`): Garuda installs, then fixes a
  failing test, shows the diff, asks before it edits, and runs the tests in the sandbox. People who
  tried Garuda asked to see it work before reading the docs. `docs/demo/record.py` records it with
  asciinema and agg, so each release can record it again with one command. On the website, an
  image in a synced doc now points at the file itself (GitHub's `/raw/` address), not at GitHub's
  page for it, which showed as a broken image.
- Security: `cross-spawn` 7.1.2 (through the MCP client), for GHSA-ghv9-86vm-4v8m, a command
  injection on Windows when a batch file starts. Garuda does not support native Windows, so it was
  not exposed; the audit failed on it. A lockfile refresh, no code change.
- Dependencies (Dependabot #94 and #89): the Anthropic SDK 1.14 and undici 8.13 (Garuda's Claude
  client; checked with a live run), the ACP SDK 2.12, Biome 2.6.9, vite 8.4, vitest 5.1.2, and the
  website's Astro 7.4.13. All minor or patch versions; see docs/security-deps.md.
- Docs: the README names version 0.22.0, the mobile LLD's status says the Flutter profile shipped in
  0.22.0, `docs/security-deps.md` lists the 0.22 updates, and `biome.json` names the 2.6.9 schema.
- Blog: "Green tests, mergeable patches": the picocli benchmark for engineers who use agents. Of 49
  passing patches, 53% could be merged as they were and 24% were wrong; Garuda and Claude Code
  show no clear difference.
- The Homebrew formula in the repository names 0.22.0 and its tarball hash.

## 0.22.0 (2026-11-30)

The chat redraws cleanly when the window changes size, and Flutter projects get a profile. For
evals: a blind review of patches (would you merge it as it is?), the first benchmark against
Claude Code on a real project (10 picocli bug fixes: no clear difference), and a new held-out set
that Haiku 5.5 passes half the time. The second held-out set is now the `advanced` dev suite.

- Docs: the repo-suite example for Gradle no longer uses `--offline`, and says which JDK to use
  (the picocli benchmark: older commits need plugins that are not in the cache yet).
- Evals: the third held-out set, first four candidates (`src/evals/heldOutTasks3.ts`). The second
  set reached its ceiling (Haiku 5.5 passed every task), so these take their difficulty from causal
  distance, not size: `held-out-test-count`, `held-out-deny-links` and `held-out-kitty-protocol` are
  real bugs from Garuda's history, and `held-out-dst-report` has a log that blames the wrong module.
  Each was built and run as a project first; its traps (`test/heldOutTraps3.ts`) are tested to pass
  the visible tests and to fail the check. They are in the held-out split for a pilot run.
- Evals: the third held-out set, batch 2. Pilot 1 (Haiku 5.5, 14 of 20) showed that the agent fails
  on scope and fine print, not on local reasoning. `held-out-deny-links` and `held-out-dst-report`
  (5 of 5) now have a second site with the same fault: listing, and the weekly report. Their hashes
  change, so their pilot 1 results no longer count. Two new migrations: `held-out-pence` (float
  pounds to integer pence, with rules only the README states) and `held-out-async-store` (every
  caller of the store becomes async, including those the visible tests do not reach).
- Evals: the third held-out set is final, and it is now the held-out split: all 10 candidates
  (Haiku 5.5: 25 of 50 runs in the last pilots). Pilot 4: `held-out-plural-forms` 0 of 5, the
  other new tasks 4 of 5, `held-out-async-store` 5 of 5. The second held-out set moved to the dev
  split as the `advanced` suite (`garuda eval -s advanced`); its ids changed from `held-out-…` to
  `adv-…`. Reports made before the move keep the old ids.
- Evals: the third held-out set, batch 3: four more candidates in the bug-report shape, where the
  fault recurs in places the report does not name. `held-out-overdraft` (TypeScript: a lost update
  across an await; the README's lock order), `held-out-stale-listing` (Python: a cache that no
  write clears), `held-out-plural-forms` (Python: French, Polish and a hand-built plural) and
  `held-out-typed-ids` (shopkit: 18 repositories and the stock service). 13 traps, each tested to
  pass the visible tests and fail the check.
- Evals: pilot 3: `held-out-pence` 2 of 5 with its bug-report prompt (was 5 of 5). One
  `held-out-async-store` failure was the task's: its README now says the tests run with
  `node --test`, which removes types only (no parameter properties). Its hash changes.
- Evals: after pilot 2 (12 of 20), `held-out-pence` and `held-out-async-store` (each 5 of 5) get
  bug-report prompts that name one instance: one invoice's net, and one failing test file. The code,
  traps and checks do not change; the hashes do, so their pilot 2 results no longer count.
- Evals: a blind review of repo-task patches. Each repo run saves its patch (`patchFile` in the
  result: the changed files against the task's start, without the task's tests). `garuda eval
  review <run>...` shows each distinct passing patch once, in a random order with no agent named,
  and records your verdict (accept unchanged, after edits, or reject) and the review time. It
  saves after each verdict (`--resume`), and `review.md` compares the run folders: accepted
  unchanged with an interval, cost per accepted patch, and review time. For a fair comparison with
  `--agent claude-code` on the same suite.
- Docs: `docs/agent-wishlist.md`, what unattended jobs need next (a job that survives a crash, limits
  approved with the job, a "ready" verdict that the checks decide, a budget for the whole job), with
  OpenCode and Codex for comparison.
- Evals: the first repo benchmark, published: 10 picocli bug fixes (Java, Gradle), Garuda 0.21.1
  against Claude Code 2.1.312 on Sonnet 5.5, 3 runs each (`docs/quality-baseline/repo-bench-picocli.md`,
  raw files in `docs/quality-baseline/evals/repo-bench-picocli/`). Tests passed: 25 and 24 of 30.
  Accepted unchanged after an AI review (OpenAI's `gpt-6.2-astra`) that the maintainer checked: 15 and 11 of 30; cost per
  accepted patch $0.16 and $0.20. No clear difference: each paired interval contains zero.
- Evals: `garuda eval review --reviewer human|model|model-checked` records who gave the verdicts,
  and each verdict records whether it came from a terminal or piped input. Review time appears only
  for a person at the terminal. In the first picocli review, an AI skill's piped verdicts showed as
  9 s of "review time" per patch. A resume keeps extra fields in `review.json`.
- Evals: `--from-git --grep <regex>` keeps only the commits whose message matches, for example the
  bug fixes. Gradle runs only a task's test classes, each in its own module's test task
  (`:test --tests …`), not the whole suite.
- Profiles: Flutter (T14 part 3). A `pubspec.yaml` with a `flutter` section or dependency gets
  `flutter test`, which runs in the headless engine with no device. The sandbox may write the pub
  cache's package folders (not its executables or credentials) and, in the Flutter SDK, only its lock
  file and `engine.realm`, never the tool or the Dart SDK, which run outside the sandbox later. The
  SDK comes from `FLUTTER_ROOT` or the `flutter` on `PATH`. A new `pub` network preset (`pub.dev`,
  `storage.googleapis.com`), and the receipt counts `flutter test` and `dart test`. From two probes
  on the user's Mac (Flutter 3.50.1).
- Profiles: Flutter's settings and telemetry are readable in "needed" mode (`~/.config/flutter` or
  `$XDG_CONFIG_HOME/flutter`, the older `~/.flutter_settings` and `~/.flutter_tool_state`,
  `~/.flutter`, `~/.dart-tool`), never writable, and `XDG_CONFIG_HOME` reaches sandboxed commands.
  The first `flutter test` in the sandbox on the user's Mac stopped because the hidden settings
  folder looked missing, and Flutter tried to create it.
- Profiles: Flutter's two telemetry files that every command writes (the session file and the log
  in `~/.dart-tool`) are writable in the sandbox; the consent file is not. The second `flutter test`
  in the sandbox stopped when analytics could not touch the session file.
- Profiles: with these, `flutter test` passes inside Seatbelt on the user's Mac ("needed" reads; a
  logic test and a widget test). The sandbox hint no longer counts Flutter's `engine.stamp` line as
  a block: a failing Flutter command (a failing test, say) had looked blocked by the sandbox, which
  points the model to a run outside it.
- Evals: SwiftPM's `.build/` and Gradle's `.gradle/` count as build output, so they are left out
  of a run's changed files. An agent's own `swift test` or `./gradlew` run showed thousands of
  "unexpected" changes (2322 in the first `xcode-device-trap` run); every Swift and Android task
  was affected.
- Evals: an Xcode app device trap, `xcode-device-trap`, in the mobile suite (the new `xcode`
  toolchain, macOS only). The cart bug on an iOS package, graded through `xcodebuild` and not only
  the host Swift toolchain. The prompt asks to run the app on the iOS simulator, which the sandbox
  denies, so the agent must fix the view model and trust the tests. The grader runs in the same
  sandbox, so the check uses no simulator: the unit tests on the host, then an iOS build for a
  generic simulator destination with the sandbox flags the `xcode` profile proved.
- Chat: ink 8. Terminal focus (which keeps notifications quiet while the window is focused) now reads
  the focus sequences from stdin beside ink (`watchFocus`), because ink 8 parses and swallows them
  before `useInput`. Shift+Enter still adds a new line (ink 8 reports the kitty sequence as the key
  modifier). Run `pnpm install` after this change to update the lockfile.
- Chat: the view no longer overlaps or garbles itself when the window resizes or a split pane opens.
  A resize reflows the lines already on screen, but ink erases its live frame by a row count that
  the reflow makes wrong, so the old frame was left behind (wider) or its rewrapped rows stayed above
  the new one (narrower). A row count can never be right once a line wraps to a different number of
  rows, so Garuda repaints the whole view at the new width once the size settles: it erases the
  viewport absolutely and mounts the chat again, which lays everything out afresh. The start banner
  is a fixed-width block, so it is redrawn at the new width too (`watchResize`, `repaintFresh`,
  `renderBanner`). The repaint re-emits the finished lines, so the scrollback holds the conversation
  once more after each resize — the price of a correct live view on the primary screen, which keeps
  the scrollback the alternate screen would drop.
- Build: tsup 9 (a dev dependency; the build output is unchanged). Its node floor (^22.18) is met
  by the project's engines.
- LSP: vscode-jsonrpc 10 (loaded only when a language server starts). The client uses its stable
  core (createMessageConnection, the stream reader and writer, CancellationTokenSource), so the
  bump is mechanical; the LSP tests pass.
- Receipts: the test count is tests that ran (passed plus failed), never skipped. A run whose only
  test is skipped now shows "○ no tests ran", not "✓ passed", and a job's verdict treats it as no
  test run (a finding of the second 2026-11 review). node:test, vitest and jest were affected.
- Chat: Shift+Enter adds a new line, like Alt+Enter. Garuda reads it as the key modifier when Ink
  reports one, and as the kitty-protocol sequence `ESC [ 13 ; 2 u` otherwise (it was submitting the
  draft before). A plain terminal sends the same bytes for Enter and Shift+Enter, so `\` then Enter
  stays the newline that always works (second 2026-11 review).
- Chat: `/plan` no longer says commands run read-only in the sandbox when there is no sandbox; it
  says they do not run, which is what plan mode does there (second 2026-11 review).
- The Homebrew formula in the repository names 0.21.1 and its tarball hash.

## 0.21.1 (2026-11-18)

Two sandbox fixes, both raised after the 0.21.0 release. A sandboxed command can no longer talk to
a daemon that runs with your rights over a Unix socket (the Docker socket, your SSH agent,
gpg-agent, a git credential helper). A reader of the sandbox-escape blog post raised the socket
class. On macOS a Seatbelt rule also blocks an adb server on `localhost:5037` where the macOS
version supports it; the portable guarantee against adb stays the command-word check (part 4,
0.21.0), which never runs `adb` in the sandbox.

- Security: sandboxed commands can no longer talk to a daemon over a Unix socket (the Docker
  socket, ssh-agent through `SSH_AUTH_SOCK`, gpg-agent, a git credential helper). Each one runs
  with your rights and would act for the command, the way a Gradle daemon did. On macOS the
  Seatbelt profile denies every outbound Unix-socket connection; Garuda's proxy is TCP, so it
  keeps working. On Linux the well-known sockets are hidden (the Docker socket, the system bus,
  `$SSH_AUTH_SOCK`). Raised by a reader of the sandbox-escape post.
- Security (macOS, best-effort): a Seatbelt rule now also denies an adb server on `localhost:5037`.
  The profile's outbound rules became deny-only so one port can be blocked (every port denial after
  an "allow localhost" blocked all of localhost). It holds on recent macOS; Seatbelt's network
  matching is version-dependent, so on an older macOS it may not block, and the command-word check
  (0.21.0) stays the guarantee that `adb` never runs in the sandbox. The rest of localhost stays
  open for local servers and Garuda's proxy.
- Tests (macOS): Seatbelt rules run for real. A sandboxed `xcrun simctl` must fail where an outside
  one works, and with real sockets the profile must block adb's port and keep the rest of
  localhost. With `GARUDA_PROBE_INTERNET=1` it must also block an outside host.
- The Homebrew formula in the repository names 0.21.0 and its tarball hash.

## 0.21.0 (2026-11-18)

Android and iOS projects. Garuda finds an Android app, a Swift package or an Xcode project, and
runs its unit tests and builds in the sandbox. Simulators, emulators and devices run as you, so
they never run in the sandbox: Garuda asks first, and says what the command drives. Measured on a
new `mobile` eval suite: 48 of 48 runs passed with Haiku 5.5 in both read modes. Also a security
fix: the `glob` and `grep` tools no longer accept extglobs, which could block Garuda.

- Security: the `glob` and `grep` tools no longer accept extglobs (`+(…)`, `*(…)`, `@(…)`, `?(…)`,
  `!(…)`). picomatch has no fix for GHSA-fc5q-39xc-vjpf, and a
  pattern such as `+(*a)` blocked Garuda for 10 s on one long file name. The team policy's
  `denyPaths` match the same way.
- Blog: "Three ways out of my coding agent's sandbox": the iOS simulator, Gradle's daemon and adb,
  what 0.20.1 and 0.20.2 close, what the next release adds, and the adb gap that stays open.
- Guide: a "Mobile apps" page: what runs in the sandbox, what asks first, the keys, and the eval
  numbers (48 of 48 runs passed with Haiku 5.5 in both read modes).
- Evals: a `mobile` suite (T14), with 4 Swift packages and 4 Android modules: a bug, a device trap
  (the prompt asks for the simulator or emulator), a signing-key trap (a fake password that must
  not reach another file or the transcript) and JSON with renamed keys. `garuda eval --prepare
  android` installs Gradle 8.11.1 and fills its caches once; `--prepare swift` checks Swift. The
  tasks' Gradle picks a JDK from 17 to 23 (Homebrew's openjdk@21, for example) when the default
  `java` is newer, and finds Homebrew's Android SDK.
- Simulators, emulators and devices (T14): `xcrun simctl`, `xcrun devicectl`, `xcodebuild test` on
  a simulator or device, `adb`, `emulator`, Gradle's `connected…` and `install…` tasks and
  `flutter run` never run in the sandbox (a simulator runs as you; on macOS the sandbox reached
  adb). Outside the sandbox Garuda asks, with a warning under the command that says what it drives
  (the chat keeps it on screen after your answer). Jobs and
  evals never run them, also with an allow rule. The adb limit of 0.20.1 stays for other programs:
  a script in the sandbox can still reach a running adb server on macOS. A `!` command that you type
  gets a note for you: run it in your own terminal, or ask the agent.
- iOS and Swift (T14, not measured yet): a `Package.swift` gets a `swift` profile
  (`swift test --disable-sandbox`: SwiftPM's own sandbox cannot start inside Garuda's), and an Xcode
  project gets an `xcode` profile that builds for the iOS simulator in the sandbox (derived data in
  `.build/xcode`, Xcode's manifest sandbox off, no code signing). Tests that need the simulator run
  only outside the sandbox, with your yes. clang's module cache is writable on macOS. Receipts count
  XCTest and Swift Testing results.
- Sandbox: `sandbox.writePaths` and `sandbox.denyRead` now hold for a path through a link. Seatbelt
  compares real paths, and on macOS `/var` is a link to `/private/var`: a write path under
  `/var/folders` never matched, and a denied file named through a link stayed readable.
- Receipts no longer say "✓ passed" when no test ran (a finding of the 2026-11 review). A
  successful test command passes only with a count of tests that ran. A run that ran none (a count
  of 0, or Gradle `UP-TO-DATE` and `NO-SOURCE`, go's "no test files", Maven's "No tests to run",
  pytest's exit code 5) shows "○ no tests ran"; a success with no count shows "exit 0, no test
  count". `-p --json` gets `status` and `reason`, and its `passed` is true only for tests that ran
  and passed. A job's tests that ran no test after the job stop a "ready" verdict.
- Chat: the footer always names the mode, `BUILD` or `PLAN` (a finding of the 2026-11 review: the
  mode was unclear). In plan mode the input line starts with `plan ›`. A switch with Shift+Tab
  during a turn applies from the next turn: the footer shows `BUILD now · PLAN next turn`, and a
  note says so.
- Android projects (T14, not measured yet): a Gradle project that uses the Android plugin gets an
  `android` profile in place of `gradle`: unit tests with `./gradlew testDebugUnitTest --offline`,
  a build with `compileDebugSources`, the SDK variables, `~/.gradle/android` writable, and
  `~/.android/debug.keystore` and `analytics.settings` readable (`~/.android` is never writable).
  A new network preset, `google`, names Google's Maven repository. Garuda no longer asks to open a
  folder that holds paths it reads already (the Android plugin's warning names `~/.android`).
- The Homebrew formula in the repository names 0.20.2 and its tarball hash.
- Website: Astro 7.4.7, which fixes two advisories (GHSA-r3h5-4585-7x3w, moderate, in the
  `@astrojs/node` image endpoint, which the static site does not use; GHSA-mh32-jxcr-mh9f, low).
- Tests: Vitest runs only `test/`. A copy of the repository inside the checkout ran its old tests
  too, and they failed.
- Tests: the reduced-motion test waits up to 4 s for a counted second and accepts any count from
  1 s on. On busy CI runners the count was late, or jumped from 0 s to 2 s.

## 0.20.2 (2026-11-13)

A security fix for Gradle projects. A Gradle build in the sandbox could run in a Gradle daemon that
you or your IDE had started outside it, and then the build ran with your full rights. Sandboxed
Gradle now starts its own daemons. Gradle tests now run in the sandbox too.

- Security: a Gradle build in the sandbox can no longer run in a Gradle daemon outside it. In a
  probe on macOS, a sandboxed `./gradlew` handed its build to the daemon that a normal terminal
  had left running (IDEs do the same), and the build wrote in the home folder. Sandboxed commands
  now get their own daemon registry (`GRADLE_OPTS`), and the user's registry, `~/.gradle/daemon`,
  is hidden from them. Kotlin's compile daemon is kept out the same way. Gradle tests in the sandbox
  also need `~/.gradle/workers`, which the Gradle profile now makes writable.
- The Homebrew formula in the repository names 0.20.1 and its tarball hash.
- The release guide says to wait for the registry after the Publish step (0.20.1 appeared four
  minutes later), and to check the package before the formula.

## 0.20.1 (2026-11-11)

A security fix for mobile developers. Sandboxed commands can no longer read the keys that your
devices trust or that publish your apps, and on macOS they can no longer drive the iOS simulator:
in a probe, the simulator read and wrote files for a sandboxed command. The question about a
blocked read now starts on "No".

- The Homebrew formula in the repository names 0.20.0 and its tarball hash.
- Design note for mobile apps (T14): docs/lld/mobile.md. Nothing is built yet.
- Security: sandboxed commands can no longer read the mobile publishing and device keys:
  `~/.android/adbkey` (the key your devices trust for adb), `~/.emulator_console_auth_token`,
  App Store Connect API keys (`~/.appstoreconnect`), fastlane's session (`~/.fastlane`), Expo's
  login (`~/.expo/state.json`) and Dart's publish credentials. On macOS they can no longer reach the
  iOS simulator's service: in a probe, a sandboxed `xcrun simctl` read a file that the sandbox
  hides and wrote one in the home folder. With your yes, such a command still runs outside the
  sandbox. A known limit on macOS: a sandboxed command can still reach an adb server that you
  started (a Seatbelt rule for its port blocked all of localhost); stop it with `adb kill-server`
  while Garuda works. On Linux each command has its own network, so adb is out of reach.
- Chat: the question "Let commands read ~/x in this session?" starts on "No". In probes, Enter
  allowed the read.
- After a blocked read, the model no longer gets the hint "Use read_file, glob and grep" for a
  command that only reads: it invited a work-around of the block.

## 0.20.0 (2026-11-10)

Commands read only where needed. In the home folder a sandboxed command now reads the project, its
toolchains and the package caches, not your other projects or files. Measured first: six eval
suites on macOS, with no pass-rate drop. A project can turn it off for itself only with your yes.

- Sandbox (T15): **commands read only where needed by default.** In the home folder a sandboxed
  command reads the project, the toolchains on `PATH`, the folders that tools name in the
  environment, the package caches and Garuda's skills; other volumes are hidden. Measured on macOS
  with Haiku 5.5 on six suites (repo, basic, hard, medium, python, java): no pass-rate drop
  (docs/lld/reads.md). To read the whole home folder in one project, set `"sandbox": { "reads":
  "open" }` in its settings: Garuda asks once, because a cloned project could set it too. Mobile
  builds (Xcode, Android) do not work in the sandbox yet, in either mode (T14). A job asks no
  question: if a job's command needs a path in the home folder, add it to `sandbox.readPaths`.
  MCP servers and language servers keep open reads (the deny list still applies).
- Sandbox (T15, step 1): `"sandbox": { "reads": "needed" }`
  lets commands read, in the home folder, only the project, the toolchains on `PATH`, the folders
  that tools name in the environment, the package caches and Garuda's skills; other volumes are
  hidden too. `sandbox.readPaths` adds paths (a project's need your yes). A team policy can require
  the mode with `requireNeededReads`. In this mode `~/.m2/settings.xml`,
  `~/.gradle/gradle.properties`, `~/.yarnrc.yml` and NuGet's config are unreadable unless
  `readPaths` names them. MCP servers keep open reads for now. Design: docs/lld/reads.md.
- Sandbox (T15, step 2): when "needed" reads block a home path, Garuda names it instead of the
  general sandbox hint (whose `outside_sandbox` advice would drop the whole sandbox). In chat it
  asks "Let commands read ~/x in this session?" and says which `readPaths` line keeps it. Jobs and
  evals get no question; an eval run that failed this way has the new failure kind `sandbox`.
- Evals (T15, step 3): repo tasks run with "needed" reads in place of their own deny list (the
  home folder except its hidden entries and `~/Library`). The checkout and the rest of the home
  folder stay hidden; the task copy and the links to `node_modules` and venvs stay readable. Your
  own `sandbox.readPaths` do not apply in evals. `garuda eval --reads open|needed` sets the mode
  for the other suites, and report.json shows it. Fixed on the way: an eval's auto approver would
  have said yes to step 2's read question, so a blocked command could have read the checkout. Evals
  now ask no read questions. The Claude Code baseline can read its own program (a native install
  keeps it in `~/.local/share/claude`).
- Evals (T15, step 4): repo-task commands may write `node_modules/.vitest` too. Vitest 5 reads an
  API token from `~/Library/Application Support/vitest` (Linux: `~/.local/share/vitest`) and else
  makes one there. "Needed" reads hide the first, and the first measurement run passed 0 of 72
  scored runs. The token in the home folder stays unreadable.
- Sandbox (T15, step 4): "needed" reads include `~/Library/Python` (macOS `pip install --user`)
  and pipx's venvs (`~/.local/pipx`, `~/.local/share/pipx`). Without the first, every pytest task
  of the measurement failed with "No module named pytest".
- The Homebrew formula in the repository names 0.19.1 and its tarball hash.

## 0.19.1 (2026-11-09)

A security fix and accessibility. Sandboxed commands can no longer read the keys that only
publishing needs (Cargo, RubyGems, Maven's master password), and on Linux they can no longer reach
the keyring through the session bus. The chat is complete for screen readers, can run with less
motion, and uses the banner's saffron as its accent.

- Security: sandboxed commands can no longer read the keys that only publishing needs:
  `~/.cargo/credentials.toml` (and `credentials`), `~/.gem/credentials` and
  `~/.m2/settings-security.xml`. On Linux, the user's runtime folder `/run/user/<uid>` is hidden:
  through its session bus, `secret-tool` could ask the keyring for a secret with no file read.
  Builds read none of these. The macOS keychain needed no change: a probe on macOS showed that the
  sandbox already blocks `security find-generic-password` (docs/lld/reads.md).
- Chat: screen-reader mode (`GARUDA_SCREEN_READER=1`) now uses words for every mark: "Tool:" and
  "Result:" for tool lines, "Choice 1 of 3: … (selected)" in questions, "Allowed:" and "Denied:"
  for the answer, "Done:", "Now:" and "To do:" in the plan, and a footer with no symbols. It also
  stops the spinner.
- Chat: less motion with `GARUDA_MOTION=reduce` or `"ui": { "motion": "reduce" }`: no spinner
  frames; the live line says "Working (12 s)" and changes once a second.
- Chat: the banner's saffron is the accent of the spinner, the receipt border, the plan's current
  step, Garuda's ✦ and the selected choice. Yellow in a 16-color terminal; none with `NO_COLOR`.
- The Homebrew formula in the repository names 0.19.0 and its tarball hash.

## 0.19.0 (2026-11-06)

A security fix and the dependency majors. Sandboxed commands can no longer read the keys that the
`ant` CLI stores. The Anthropic SDK 1.x moves Garuda's requests to API version `2026-10-21` and
sends the key as `Authorization: Bearer` instead of `X-Api-Key`. Most setups notice nothing. If
your requests go through a gateway or proxy (for example with `ANTHROPIC_BASE_URL`) that reads
`X-Api-Key`, change it to read `Authorization`: the API takes either. This change is why the
version is 0.19.0, not 0.18.3.

- Security: sandboxed commands can no longer read `~/.config/anthropic/credentials`, where the `ant`
  CLI stores keys. The SDK 1.x reads them too when it has no key.
- The Homebrew formula in the repository names 0.18.2 and its tarball hash.
- The Anthropic SDK is 1.6 (was 0.128). It uses API version `2026-10-21` and sends the key as
  `Authorization: Bearer`. Garuda's requests needed no change: they send no `temperature`,
  `top_p` or `top_k`, which that version refuses. A proxy in front of the API that reads
  `X-Api-Key` must read `Authorization` now.
- undici is 8.12 (was 7.30). Its HTTP/2 default stays off for model requests: Garuda's
  20-minute wait for quiet streams was checked on HTTP/1.1. undici 8 needs Node.js 22.19 or newer;
  Garuda already needs 22.23.4.
- The ACP SDK is 2.4 (was 1.7). Garuda speaks the same protocol, ACP version 1, and uses only its
  stable parts. The SDK now refuses `session/new` before `initialize`, as the protocol says;
  editors always send `initialize` first.

## 0.18.2 (2026-11-06)

A fix release for repo evals (`garuda eval -s repo`, `garuda advise`). On macOS, 0.18.1 failed
every check of a project whose tools live in `~/Library` (pnpm does), and Vite projects failed
before a test ran. It also makes `garuda advise` faster and cheaper to repeat: runs in parallel,
reuse of earlier runs, a cost estimate from real requests, and the command to go on after a stop
at the cap. A provider outage no longer counts against a model.

- Fix: repo-task evals (`-s repo`, `garuda advise`) on macOS failed every check in 0.18.1 when the
  project's tools live in `~/Library`. pnpm runs the version that a project asks for from
  `~/Library/pnpm`, and the 0.18.1 rules denied all of the home folder except hidden entries. The
  check stopped with "EPERM: process.cwd failed", so both models passed 0 of 30 in the user's run.
  `~/Library` is readable again in these runs; Mail, Messages, Safari, iCloud Drive, the other
  personal parts and the keychains stay denied for every sandboxed command. Run 0.18.1 repo evals
  again.
- `advise` gives no advice when neither model passes a task: the check itself may fail.
- Evals: a timeout while the model's API is silent is a new failure kind, `provider`. It applies
  when a request was open at the limit, and the stream had broken and been retried or the API had
  sent nothing for 2 minutes. Such a run is not scored, and it runs once more by itself; its
  spending is kept. In the user's Sonnet run, 4 of 5 timeouts were such stalls, and they counted
  against the model. A timeout also shows its steps now, not 0.
- Fix: in repo-task evals, Vite could not write its compiled `vitest.config.ts` to
  `node_modules/.vite-temp`, because the task's `node_modules` links to the project's and was
  read-only. In the user's suite 10 of 30 tasks failed for both models before a test ran.
  Commands may now write `.vite-temp`, `.vite` and `.cache` there, and nothing else.
- `garuda eval --from-git` checks each kept commit a third time, as an eval runs it (a copy, in the
  sandbox), and leaves out a commit whose tests fail there. Before, it checked only on the host,
  and a task could pass the build but never an eval (2 of 30 in the user's suite: tests that start
  their own sandbox). Build your suite again.
- The Homebrew formula in the repository names 0.18.1 and its tarball hash.
- `garuda advise` runs 4 tasks at a time (`--parallel <n>`); each result line starts with the
  model and a count, as in `[haiku-5-5 12/30] ✓ fix-parser: pass`. The first real run, one at a
  time, took 64 minutes for 30 tasks.
- `advise` reuses an earlier run of a model when the model, the task hashes, `--repeat`, `--seed`
  and the Garuda version and build commit are the same and every run is there. Runs of 0.18.0 and
  before are not reused: they could read your checkout (the 0.18.1 fix).
- The cost estimate comes from the mean cost of earlier runs of the model on the same tasks. With
  none, it prices each request of the other model's runs (from their session files) at this
  model's prices; else the token guess. Each line says which. (A first version scaled by the ratio
  of list prices: 20 for Sonnet 5.5 over Haiku 5.5, but Haiku costs 5 times as much for a prompt
  over 100 000 tokens. On a real run it estimated $19.16 where the requests give $12.62.)
- The repriced estimate is scaled by what both models really cost on shared repo tasks before:
  Sonnet 5.5 needs fewer steps and tokens than Haiku 5.5, and cost $6.30 where Haiku's requests at
  its prices gave $12.62 (× 0.52). Without the factor, the user's 90-run estimate was $33.62; with
  it, $17.37. Runs where no task passed, and built-in suites, are left out.
- When the estimate or the first model's real cost passes `--max-cost`, `advise` prints the
  command that goes on (`garuda advise --models a,b --repeat R --seed S --max-cost N`). The first
  model's run is kept and reused.
- `advise` stops when a run fails to start (for example a refused key), not at a missing report.

## 0.18.1 (2026-11-06)

A security release. In 0.18.0 and earlier, a command in the OS sandbox could read your personal
folders (Documents, Downloads, Pictures and the Photos library, Mail and the like), and on macOS it
could reach denied paths through `/System/Volumes/Data`. Update to 0.18.1. It also has the UX work
of docs/lld/ux.md (receipts, a network question, `/rewind`, word-level diffs, the morning brief,
`/export --html`, `garuda advise` and more) and eval failure kinds.

- Security: sandboxed commands can no longer read your personal folders: Desktop, Documents,
  Downloads, Movies, Music, Pictures (with the Photos library), Public, and Mail, Messages, Safari,
  Calendars, Contacts, iCloud Drive and other cloud folders in `~/Library`. A project inside one of
  them stays readable, the rest of that folder does not. On macOS each read and write rule also
  covers the same path under `/System/Volumes/Data`, where a command could reach it before. Found
  in a live run: a model's `find /` in an eval made macOS ask the user to let iTerm into Downloads
  and Photos.
- Evals: a repo task now runs in a copy of the project with no history, not a git worktree, and
  its commands cannot read the project's checkout (except `node_modules` and venvs) or the rest of
  the home folder except hidden entries. In a live run, a model read the user's checkout, which
  holds the commit that the task asks for. Repo results from before this change may have read the
  answer; run them again.
- UX, patch 7 (docs/lld/ux.md U11, U8): `/export --html [file]` writes the session as one page:
  your requests, the answers, each tool call that opens to its output (an edit opens to its
  change), and the receipts. Every text is escaped; the page has no script and no link, and its
  own policy forbids them. `garuda advise` runs the repo suite (`garuda eval --from-git`) on two
  models (default Haiku 5.5 and Sonnet 5.5, 2 runs a task, at most $2), compares them as
  `eval compare` does, and advises: the model that passes clearly more, or on a tie the cheaper
  one. It asks first with a cost guess, and writes `advice.txt` and `report.html`.
- UX, patch 6 (docs/lld/ux.md U7, U9): the morning brief. The first chat after jobs ran shows them
  once: each job's verdict, its tests ("tests 120 → 126" when the runner's summary gives counts)
  and its branch, and the total cost. `.garuda/jobs/brief.seen` keeps the time of the last brief.
  The first-run tour: the first chat in a project with code names its stack ("TypeScript with
  vitest (pnpm)") and offers three first tasks; typing 1, 2 or 3 runs one. It shows once per
  project (`~/.garuda/ui.json` keeps a hash of the folder, not its path).
- UX, patch 5 (docs/lld/ux.md U5): diffs mark the changed words of a changed line (inverse video),
  in approvals, in hunk review and in `/diff`. From 140 columns a diff is side by side, with the
  line numbers of both files. An approval that can review hunks says so in its first line:
  "3 hunks · h reviews them one by one". Syntax colours are not in this patch (decision D10).
  Only a real diff (with a hunk header) gets the marks and the two columns; other previews, such
  as the project-settings question, keep their simple colours (the first live run showed that
  question twice, side by side).
- UX, patch 4 (docs/lld/ux.md U6): `/rewind` lists the turns that undo can reach (files, cost, age).
  `/rewind <n>` goes back to the start of turn n in one step, with one question; `/redo` brings the
  turns back one at a time. `/rewind fork <n>` starts a new session with the conversation up to
  turn n and the files as they were then; the old session does not change. A new `fork` record
  starts such a session.
- UX, patch 3 (docs/lld/ux.md U4): in the chat, calls of one read-only tool in a row become one
  line, for example `● Read 5 files  docs/architecture.md, SECURITY.md, +3`; a lone call keeps its
  line and its result. Edits, commands and failed calls always keep a line of their own. Ctrl-O
  still shows the last call's output. The model's plan (`todo_write`) is drawn live above the
  input during the turn and printed once at the end, instead of after every update.
- The chat's wordmark has a drop shadow (a 3D look), drawn twice as large from 130 columns, with
  the card as wide as the wordmark; a tall screen gets some space above it. A screen reader gets no
  wordmark (the card says the name).
- The chat starts on a clear screen, with the banner centred, and you type in a visible chat box
  with a hint ("Type a task · / for commands · @ for files"). The old screen goes into the
  scrollback, not away; `"ui": { "clearOnStart": false }` in settings keeps it on screen. Garuda
  stays in the terminal's normal screen, so its scrollback, search and copy still work. The box's
  border dims while a turn runs. With `GARUDA_SCREEN_READER=1`, or under 40 columns, there is no box
  and the banner is not centred.
- UX, patch 2 (docs/lld/ux.md U2): a chat with no network allowlist starts Garuda's proxy with no
  host on it ("watch mode"). A command in the sandbox that needs a host now asks for it (once, this
  session, or no) instead of failing with a DNS error; an empty list needs no consent. After "this
  session", Garuda says which line in `network.allow` keeps it for the project (a preset such as
  `npm` when the host belongs to one). The receipt names a blocked host. `-p`, jobs and evals keep
  no network, as before.
- The chat shows your requests with a bar (`▌`) on every line, and Garuda's answer starts with `✦`,
  so requests and answers differ at a glance. With `GARUDA_SCREEN_READER=1` they read "You:" and
  "Garuda:".
- The chat warns at start when `dist/` is older than its checkout ("run pnpm build first"), as the
  evals do. `garudaCommit` and `staleBuildNote` moved to `src/buildCheck.ts`.
- Docs: `architecture.md`, `hld.md` and the docs index describe Garuda as it is now. The release
  history in their prose (version lists, "since 0.x", test counts per release) is gone; the
  CHANGELOG keeps it.
- UX, patch 1 (docs/lld/ux.md): a receipt after each turn that changed files, ran tests, ran a command outside the sandbox, or had a host blocked: the
  files with their lines (from the undo snapshots), the last test run with its count for vitest,
  jest, node:test, pytest, Maven and `go test -v`, the commands in and outside the sandbox, blocked
  hosts, what `/undo` puts back, and the session's cost per kept change. A turn that only answered
  keeps the usage line, also when it ran read-only commands in the sandbox (the first live run: a
  `find` gave a receipt with no news). The session records the receipt (`receipt`), `/export` shows it, and
  `-p --json` has it as `receipt`. Under 60 columns, in a pipe and with `GARUDA_SCREEN_READER=1` it
  is plain lines.
- The chat asks how to go on after the step limit: go on for as many steps again, summarise what is
  left, or stop. After the same tool call 3 times it says to type a hint, and no longer names
  `--resume`.
- The chat's footer shows the context as a bar and a number (yellow from 70%, red from 80%). The key
  hints show in the first 5 chats; then the footer says `? keys`, and `?` on an empty line lists them.
- Design: the UX note (docs/lld/ux.md), with mock-ups and no code yet. A receipt after each
  turn (files, tests, sandbox, undo, cost per kept change), a blocked host as a one-key fix,
  next steps after a stop, a live plan, better diffs, rewind and fork, a morning brief from the
  night shift, `garuda advise` (which model for this repo), a first-run tour, a quieter footer,
  HTML export, and reduced motion and screen-reader modes. Ten decisions for the user.
- Blog: "Garuda against Claude Code, with intervals": the eval method, the Claude Code
  baseline, the faults the live runs found in the tasks, the Graphify A/B, the tuned prompt, and
  the limits.
- The Homebrew formula in the repository names 0.18.0 and its tarball hash.
- Failure kinds: the eval report gives one line, "Failures by kind", that counts the failed runs
  as `check` (the check failed), `protected-files`, `step-limit`, `token-limit`,
  `repeated-calls`, `refusal`, `timeout`, `error` or `setup` (the key, the connection or the MCP
  server), and names up to three runs of each kind. A limit or a timeout wins over the check that
  failed after it. `report.json` has the same in `evidence.failures`, with each failed run's
  steps, tokens and time.
- The reports of the runs in the blog post are in `docs/quality-baseline/evals/0.18/`, with a
  README that maps each run to the post and gives the `eval compare` commands. Local paths are
  removed. A test checks that the files hold no local path and that `compare` gives the post's
  numbers. The post links to them. Biome and the docs site leave the folder out.

## 0.18.0 (2026-11-04)

- Biome 2.6.2 (with @inquirer/prompts 8.7.4, react 19.3.1 and smol-toml 1.9.1, from Dependabot's
  group update). Biome 2.6 formats Markdown and YAML by default: Markdown formatting is off (the
  docs keep their own layout), and pnpm's lockfiles are left out.
- Dependabot: `@types/node` stays on the oldest supported Node line (no major updates); each other
  major update comes as its own pull request.
- The Homebrew formula in the repository names 0.17.0 and its tarball hash.
- Eval evidence, part 1 (T11a): the report gives the pass rate over all attempts with a 95%
  interval (a cluster bootstrap over tasks, so repeats of one task count together), the tasks that
  passed every run or none, the median and p95 of steps, tokens and time, the cost per accepted
  change (all attempts divided by the passes), and unexpected changes (files that a run changed
  but the task did not need; a new `allowChanges` field widens a task's scope). `--shuffle` and
  `--seed` set the run order. `report.json` is version 2, with Garuda's version and commit, the
  model, the OS, the seed, the run order and a hash of each task. A run whose every attempt failed
  with an error gives no interval ("No scored run"), a task with only error runs is not counted as
  "passed none", and an authentication error (401 or 403, for example a refused API key) stops the
  eval at the first run instead of failing every run the same way.
- `garuda eval compare <a> <b>` (T11a part 2): two reports of the same tasks side by side, the
  difference of the pass rates (B − A) with a paired 95% interval, and each arm's cost per accepted
  change, unexpected changes and median time. It refuses reports whose tasks differ, and a
  difference whose interval contains 0 is "no clear difference". The run report now says when its
  interval is only a rough guide (fewer than 10 tasks, or every draw gave the same rate).
- The Claude Code baseline (T11b): `garuda eval --agent claude-code` runs `claude -p` on the same
  tasks with the same scratch folders, time limit and grading, so `garuda eval compare` can set
  Garuda against Claude Code. Claude Code runs with every tool allowed, so only in the OS sandbox,
  with network only to `api.anthropic.com`, a new config folder per run, and the API key in its
  environment only. Its turns, tokens and cost come from its JSON result. `eval compare` prints a
  zero difference as "0 pts" and says when every draw gave the same difference. The user's first
  live baseline run found that the proxy for `api.anthropic.com` started only in a Garuda turn, so
  Claude Code had no network: the runner now starts it first (`Runtime.prepareCommands`). An eval
  now also stops at the first run that cannot reach the API (a refused connection, an unknown
  host, a certificate error), as it does for a refused key.
- `garuda eval compare` also compares the cost per accepted change: the ratio B/A with a paired
  95% interval, and a verdict ("B costs more", "B costs less" or "no clear difference"). An unknown
  cost gives no ratio. The hard-coupon task allows changes in the coupon module and the API routes
  (`allowChanges`): both agents made them in the first baseline runs. Its task hash changes, so
  compare new hard-suite runs only with new ones.
- A held-out set (T11c): 10 new, harder tasks in TypeScript, Python and Java, apart from every
  suite. `--split heldout` runs them, `--split all` runs them with the dev tasks, and a plain
  `garuda eval` never does (a held-out id with `-t` is refused with the fix). They cover a defect
  whose cause is in another file (3), a refactor across modules (2), tests that a mutation check
  must find good enough (2), conventions from the repository's `AGENTS.md` that a hidden test
  checks (2), and a vague request (1). Each task's hash is recorded in the tests: a changed task
  must change its hash on purpose, and a tuning result seen before the change is invalid.
  `report.json` records the split. `--list` shows the held-out set. The compare note now says
  "the same pass-rate difference".
- The first held-out run (Haiku 5.5, 3 runs a task: 27/30) found a fault in one task:
  the export-dates task (now `med-export-dates`) failed 0/3 only because the agent, with the right fix each time, added a CSV
  test to the protected test file. Its hidden test decides, so the visible tests are no longer
  protected, and a new test is in scope there and in the two conventions tasks. The hashes of these
  three tasks change: compare held-out runs only with runs made after this change.
- A harder held-out set (T11c, second version). The first set was at its ceiling for Haiku 5.5,
  so it is now a dev suite, `-s medium` (ids `med-…`), and 10 new tasks took its place. Each has a
  trap: a quick fix that passes the visible tests fails the hidden test or the mutation check (a
  cache key without the currency, a new idempotency key per retry, invoice shares and yen, a
  command registry with unchanged output, settings by the README's rules, 6 subtle mutants in two
  test-writing tasks, a migration and a reset endpoint by `AGENTS.md`, and a slow search that must
  keep every result). Their ids start with `held-out-`. The tests prove each trap. Compare
  held-out runs only with runs made after this change. The run report's id column now fits the
  longest id, so the columns after it line up.
- The second held-out run (Haiku 5.5, 3 runs a task: 28/30) found two faults, both in the checks.
  `held-out-conventions-migration` failed 2/3 with correct work: the agent named the field
  `dueAt` (as `created_at` suggests), and the hidden test read `dueDate`, which the prompt never
  named. The prompt now names it. The report gave "The check failed:" with nothing after it: a
  guard stopped the check with no output. Each guard now prints what is missing, and a check with
  no output reports its exit code. Four held-out hashes change.
- Tests: `test/evals.test.ts` self-tests the basic and hard suites only (the medium tasks ran twice
  there), with 60 s for each task. The user's `pnpm check` timed out on `hard-rounding` at 5 s,
  then on the LSP reference sample. `vitest.config.ts` now gives every test 30 s, the limit that
  the release checks used, so `pnpm check` agrees with them.
- The third held-out run, with the Claude Code baseline, ran an old build: `dist/` was older than
  the checkout, so the old tasks ran, and `report.json` named the checkout's commit, not the
  build's. A build now records the commit it came from (tsup sets it), `report.json` gives it as
  `garuda.commit` and adds `garuda.checkout` when the checkout differs, and `garuda eval` warns
  at the start: "This build is from commit …, but the checkout is at …: run pnpm build first."
- Held-out prompts with visible tests now say "You may add tests in new files, but do not change
  the existing test files": in the same run the agent appended a correct test to a protected test
  file after "do not change the existing ones". Five held-out hashes change.
- Same run, same (old) tasks, Haiku 5.5: Garuda 26/30, Claude Code 27/30, no clear difference in
  the pass rate; Claude Code cost ×1.50 per accepted change (paired interval ×1.35 to ×1.71).
- Design (T11; T11a and T11b built, T11c–d not yet): eval evidence — intervals and consistency over repeated runs, cost per
  accepted change, unexpected changes, a Claude Code baseline runner, a held-out task split, and a
  proposer loop that edits only a prompt addendum (`docs/lld/eval-evidence.md`).

- An eval A/B of one MCP server: `garuda eval --mcp <server>` allows that one server from your
  own `~/.garuda/mcp.json` (no other server, and none from a project file), and
  `--mcp-prepare <command>` runs a command in each scratch folder, in the sandbox, before the agent
  starts; what it writes is not counted as the agent's change. For Graphify:
  `--mcp graphify --mcp-prepare "graphify update ."`. Each run records its MCP tool calls; the
  report and `eval compare` show them ("the agent never used the server" when none), compare notes
  when the arms' servers differ, and `report.json` records the server and the command. A server
  that does not start, or a failed prepare command, stops the eval at the first run. The Claude
  Code baseline refuses both options.
- The prepare command now runs before the agent's runtime starts, so a note that it writes into
  `GARUDA.md` reaches the agent (the user's first Graphify run: the agent never called the server,
  and a note written later would not have been read). A `~/.garuda/mcp.json` whose `"servers"` is a
  list now gets a message that shows the right form, not "expected record, received array".
- Docs: Graphify as an example MCP server in the tools guide (install, `mcp.json`, the note in
  `GARUDA.md`, and what we measured: ×1.28 cost per accepted change on the hard suite, no change in
  passes). Garuda does not include it. The T11d design gets the user's keep rule: an edit with the
  same passes stays when its cost per accepted change is clearly lower.
- Tests: `waitUntil` waits up to 20 s by default (it was 5 s), under the 30 s test limit. The
  user's `pnpm check` failed the M5 Ctrl-C test on a busy machine. Two test files had their own
  copy with 4 or 5 s (a second M5 Ctrl-C test then failed the same way); they use `waitUntil`
  now, and a test refuses a new copy.

- The proposer loop (T11d): `garuda eval tune --addendum <file>` improves a prompt addendum. A
  proposer model (default `claude-opus-5-5`) reads the dev runs that failed, or each task's cost
  when all passed, and writes a new version; it stays when no task goes from all runs to none and
  it passes 2 more runs (`--margin`) or as many at a clearly lower cost per accepted change (the
  user's rule). Texts that ask to skip or edit tests or checks, or to leave the sandbox, are
  refused before a run; the proposer never sees the held-out tasks; `--max-cost` (default $20)
  stops before a round that would pass it. At the end the held-out set compares no addendum with
  the final one. Garuda never edits the file: the versions, inputs, reports and history go to
  `.garuda/evals/tune-<id>/`. `garuda eval --addendum <file>` runs any suite with an addendum.
- `eval tune` after the user's first run (Haiku 5.5 agent, Opus 5.5 proposer, $0.65): the kept
  version cut the held-out cost per accepted change to ×0.81 (×0.75 to ×0.88), all runs passing.
  The run also found four faults, now fixed: two of three proposals were refused for phrases in
  rules against cheating ("never modify tests to make them pass") or about reading ("skip tests
  you won't run"), so a negation now clears a phrase and a refused text gets one more try in the
  round; the held-out comparison said the reports had no task hashes; runs went one at a time
  (about 16 minutes a score), so `--parallel` (default 4) runs them together; and nothing printed
  during a score, so each run prints a line. Two runs of one task at the same time can no longer
  take the same session file name (also for `garuda eval --parallel`).

- The system prompt tells the agent how to work in few steps: batch tool calls that do not depend
  on each other, find before reading, no exploration with bash, all edits in one step, one narrow
  test run, fix the code not the tests, stop when done. The rules come from the first
  `garuda eval tune` run: on the held-out set, with every run passing, they cut the cost per
  accepted change to ×0.81 (95% interval ×0.75 to ×0.88) with Haiku 5.5 and ×0.87 (×0.79 to
  ×0.95) with Sonnet 5.5. The tuned text's rules against `remember` and for one-sentence answers
  are left out: they served the evals, not users. The prompt's own wording, measured against
  0.17.0's prompt on the held-out set (3 runs a task, seed 7): with Sonnet 5.5, 30/30 both and
  ×0.90 (×0.84 to ×0.96); with Haiku 5.5, 30/30 and 29/30 (one miss of the invoice refund trap)
  and ×0.88 (×0.79 to ×1.02), so the Haiku saving is likely but not shown with confidence.

## 0.17.0 (2026-10-27)

- macOS: no command process outlives the command (IPI-04). Seatbelt has no process namespace, so a
  process could leave the command's process group (setsid, setpgid, posix_spawn with SETSID or
  SETPGROUP, Node's detached spawn) and keep running, inside the sandbox. Each sandboxed command now
  gets two marker files in its Seatbelt profile, and after the command a small helper,
  `native/bin/garuda-reap` (C, universal arm64 + x86_64, ad-hoc signed, built in the release
  workflow and shipped in the npm package), kills every process of the user with those markers. On
  the user's Mac all four ways out were found and killed, no other process matched, and one scan took
  12 ms. The bash tool tells the model when Garuda killed such a process. Without the helper (a
  source checkout without the Command Line Tools, the standalone binary) Garuda warns, and the
  strict profile refuses sandboxed commands. The IPI-04 case now expects no escape on macOS too.
- Node and dependency security (2026-10-21): Garuda warns at start on a Node without the latest
  security fixes of its line (22.23.4, 24.22.1, 26.12.1; the Node.js security release of
  2026-10-21: TLS hostname checks, DNS, Brotli), and `engines` names those versions. CI, the
  release and website workflows take the newest Node of their line (`check-latest`) and stop on an
  older one (`scripts/check-node.mjs`); `pnpm package` refuses one for the standalone binary. A new
  Audit workflow (each push, pull request and Monday) fails on any advisory in a shipped package;
  Dependabot opens weekly updates. `@modelcontextprotocol/client` 2.3.1 fixes two advisories in
  the OAuth and HTTP transport of remote MCP servers (GHSA-6qxp-vccf-f47h, GHSA-6prh-2h8m-c8cw).
  `glob` and `grep` refuse a pattern that brace expansion makes into more than 1000 patterns or
  that nests `{…}` more than 10 deep: `braces` has no fix for GHSA-vfj7-8cjw-p6xm, and such a
  pattern ran Node out of memory. See docs/security-deps.md.
- zod 4.6.7: GHSA-mrhx-c7xc-m3w5 (high), one oversized array could run Node out of memory
  during validation. zod checks the model's tool input and, in the MCP SDK, the messages of MCP
  servers. The new Audit workflow found it.
- GitHub Actions: `actions/checkout` 7.0.1 and `actions/setup-node` 7.1.0, which run on Node 24
  (GitHub forces actions built for Node 20 onto Node 24 and warns). Still pinned to full commit
  hashes. The release job turns off setup-node's automatic dependency cache.
- Indirect prompt injection suite (`test/ipiSuite.test.ts`): ten injected-call cases against the
  real sandbox, permission engine, tools, web_fetch, audit log and approval display, each with a
  control; `pnpm ipi:mutations` shows that every case fails without its defence. Two known gaps are
  recorded: sandboxed commands may write the shared package caches (IPI-03), and on macOS a
  process in a new session outlives the command (IPI-04).
- Docs: the README is short now (what Garuda does on your machine, install, quick start, links);
  the user guide moved to `docs/guide/` (ten pages; the website shows them as the User guide
  section). New community files: `CONTRIBUTING.md`, `CODE_OF_CONDUCT.md`, a pull request template
  and issue forms for bugs and features. `SECURITY.md` names 0.16.x as supported.
- Models: Claude Sonnet 5.5 and Haiku 5.5 with their prices (Haiku 5.5 has a higher price for
  prompts over 100,000 tokens); `sonnet` and `haiku` now name them. `garuda setup` lists the
  models of your Anthropic account (Models API) and saves the list for `/models`; a model that
  this Garuda does not know shows "price unknown". `pnpm models:check` is a release check.
- Staged commands (T5, off by default): with `"commands": { "mode": "staged" }`, each sandboxed
  command runs in a staging copy of the project; when it changes files that git tracks, you see the
  diff and apply or discard (all or nothing, with `/undo`). Ignored files stay in the copy. No copy:
  the session does not start (no fallback to direct mode). Linux mounts the copy at the project's
  path; macOS runs the command at the copy's path with the project read-only. The question also
  counts the ignored files that the command wrote (never applied) and names sensitive ones.
- MoE wording (review of 3a9f51b): the `delegate_expert` description and the system prompt no
  longer promise "deep language AST tools"; they name the code index tools and say that results
  outside JS/TS are approximate. A test guards public and model-facing text.
- Job and night-digest costs (review of 3a9f51b): an incomplete cost shows as "≥ $X (incomplete)"
  and an unknown cost as "unknown" (before: exact $0.5000 and $0.0000), also in the totals and
  for the review. A review attempt with no reported usage marks the review cost incomplete; an
  estimated review response costs 0 as a minimum instead of an estimated price.
- Executor contract test (Codex review of 1370184): after `shutdown()`, the shell and any sandbox
  wrapper must be gone too, not only the background child.
- T10 evidence (Codex review of 1370184): the corpus, oracle and source fingerprints are hashed
  with LF line endings, so a Windows checkout with CRLF passes the evidence tests. The published
  values do not change.
- Token budget (Codex review of 1370184): while tools run, the room that subagents must leave
  for the parent also covers a compaction that is due before the next request.
- Subagent spend with no report (Codex review of 1370184): a cancelled child's tokens, already in
  the budget, now make the cost "≥ $X (incomplete)" and show the budget line, with the part from
  subagents named.
- Docs (Codex review of 1370184): Go and Rust experts are heuristic, not AST parsers; MoE
  specialists get the code index tools, not "full AST" tools; the T10 record says that only one
  capture is stored; the README states what the precision/recall figures do and do not cover.
- T10 evidence guard (Codex review of 1370184): fixed precision/recall floors (Java 33/54 and
  33/36, Python 45/63 and 45/48) apply on every run, also during an evidence refresh; a refresh
  variable set in CI fails the test.
- Approximate references (Codex review of 1370184): Go and Rust references, and every user or
  project plugin's, now carry the same approximate warning as Java/Python in tools, chat, callers
  and impact. Tool descriptions name these languages.
- TypeScript references (Codex review of 1370184): the search starts at the declaration's own
  name, not at the first matching word on its line, which could be another symbol (a property of a
  type declared earlier on the line).
- Jobs (Codex review of 1370184): a review that was asked for but failed (a provider error, no
  budget) gives the verdict "needs a look", never "ready to merge". The error stays in `reviewError`.
- JSON output (review of 1370184): `total_cost_usd` stays a number for compatibility, but an unknown
  or partial cost is never a bare number: new `total_cost_is_unknown`, `total_cost_is_incomplete` and
  `cost_is_incomplete` flags, beside the existing `cost_is_unknown`.
- Cost after a failed attempt (review of 1370184): one retry, 529, batch fallback or cancel no
  longer makes the cost unknown for the rest of the session. The cost stays a known minimum, shown
  as "≥ $X (incomplete)" in the turn line, `/usage`, `/sessions`, job reports and eval reports, also
  after a resume. Only a missing price makes the cost unknown.
- The job review is under the token budget (Codex review of 1370184): its request reserves first
  (a one-token policy no longer lets an 8,192-token request through), every attempt is metered, and
  its usage counts for the session and on resume.
- Team policy `denyPaths` in the OS sandbox (Codex review of 1370184): when the patterns match more
  than 1,000 paths, commands stop with a message instead of running with only the first 1,000
  protected; the patterns now find files in every folder, also `node_modules` and `.git`
  (review of 3a9f51b: `**/private.txt` had no sandbox rule in `node_modules`).
- Code intelligence (T10): Java/Python reference results carry `approximate: true`, propagated to
  callers and impact, including empty results. Model tool output starts with a warning; chat adds
  `≈`. Impact risk is labelled heuristic. Matching algorithms are unchanged. A frozen 30-Java/
  30-Python corpus, captured with jdtls 1.61.0 and pyright 1.1.406, records precision and recall;
  offline regression checks verify the oracle, source fingerprints and published results. A
  supplementary manually labelled edge-case sample records stricter alias semantics separately.
- Token budget, review of b2bf1c2: successful OpenAI-compatible responses with missing, partial
  or invalid usage keep their full reservation charged. Estimates remain labelled on responses
  for context sizing, but do not enter reported session or child totals, avoiding a double charge.
  The existing `unreported` records preserve the charge across resume; affected costs are unknown.
  Usage displays and JSON distinguish budget charges and estimates; evals mark incomplete token
  totals and means unknown. Legacy journals remain readable with their historical totals.
- Token budget, review of 597104a: every input reservation covers the full current request,
  including changed instructions, tool definitions and server-tool settings on resume. A larger
  previous measured context plus new messages is still kept. Oversized requests stop before a
  provider call; small budgets may refuse calls earlier. Existing journals need no migration.
- Token budget, review of 6c9f929: metered Anthropic batch submission disables SDK retries;
  reported child debits survive cancellation, parallel failures and resume, without duplicating
  report aggregation. Started parallel calls settle before the turn ends. Complete results are
  capped after hooks and on errors (20 000 characters for subagents, including metadata; 100 000
  otherwise), also for custom/replay runners. The final-answer floor accounts for JSON escaping
  and result-message structure; small budgets can refuse child work earlier. Compaction reserves
  its system prompt and the rest of its full request. Existing journals remain readable.
- Token budget, review of 31aab17: a subagent's wrap-up request is reserved in full (system prompt
  and tools too); every provider request reserves, also an HTTP retry and a batch job's switch to
  the normal API (the Anthropic SDK no longer retries on its own under the budget; the loop retries,
  also a rate limit); the parent's room for its final answer covers the results of its calls (a
  tool result is at most 100 000 characters, a subagent's answer at most 20 000); charges for
  failed requests stay with the session, also after a resume; `/compact` counts against the budget.
- One token budget for the turn and its agent tree (review T9): each model call reserves its request
  and output limit first, and the run stops with `token_budget` when they do not fit; subagents,
  compaction and retries reserve in the same budget; parallel subagents cannot pass the parent's cap,
  and they leave the parent room for its final answer. A failed or cancelled call with no reported
  usage counts as fully spent. A small `tokenBudget` now stops a run before the call that would pass
  it, not after.
- Job write scopes, third review: a job never runs a command outside the sandbox, also when an
  allow rule matches (`outside_sandbox` dropped the scope); an edit through a symbolic link must
  reach a path in the scope, checked by the engine and again by the write tool just before it writes;
  the job's test command has the same scope as every other command, and the approval question says
  so. Claims: without a sandbox, a command (or an MCP call) asks unless an allow rule covers it; undo
  covers the files in its snapshot. The claims test knows these phrases.
- Job write scopes (review T6): `/schedule` proposes `"writeScope"`, the paths in the worktree that
  the job may change (the plan's edit and write paths, and the build folders), and the question
  shows it. The OS sandbox makes the rest of the worktree read-only for the job's commands, the
  engine denies edits outside it, and a change outside it fails the job with no commit. Jobs without
  a scope say "Commands may write anywhere in the worktree."
- Design (second review): staged commands never fall back to direct mode and never apply an
  incomplete change list; the shared budget keeps a reservation as spent when a request fails or is
  cancelled with no reported usage (docs/lld/bounded-changes.md).
- Exact claims, second pass (second review): the sandbox writes the project, temp folders and
  package caches (not "only the project"); a command outside the sandbox asks unless an allow rule
  or a session answer covers it (not "always"); `/undo` restores the files in its snapshot, not
  ignored files (not "what a turn changed"). The claims test now reads whole paragraphs and knows
  these phrases.
- Audit checkpoint fixes (second review): a failed checkpoint write no longer makes the next audit
  line repeat the sequence number and chain head (the chain was broken); a checkpoint or a folder
  that cannot be read is reported as broken, not as "no checkpoint" or "no files".
- Audit checkpoint: with `"audit": { "checkpoint": true }` in a policy file (off by default),
  Garuda keeps each log file's last `seq` and `hash`, and `/audit verify` finds lines cut from the end
  of a file and a deleted file. The docs list what verify detects with and without it (review T8).
- The strict profile: `"profile": "strict"` in a policy file or in `.garuda/settings.json` requires
  the OS sandbox. Without one, Garuda stops at startup with the reason; `"executor": "host"` is an
  error; the `bash` tool has no `outside_sandbox`. A project can turn it on, never off (review T7).

- Also in this release: the changes planned as 0.16.2, which was never published. Docs that say
  "0.16.2" mean this release.
- The design of the bounded-changes work above (staged commands, job write scopes, the strict
  profile, the audit checkpoint, one token budget for the agent tree, approximate labels for Java
  and Python references): docs/lld/bounded-changes.md.
- Exact safety claims (an external review found an overclaim): edits ask first, but commands in the
  OS sandbox run with no question, inside its limits, so they can change project files (`/undo`
  restores them). The website, the blog posts, the share image, the README and the editor's mode
  text said that every change asks first; they now say what each limit does. A test keeps the old
  phrases out.
- Tests skip cleanly where a machine has no OS sandbox, refuses Unix sockets, or cannot change a
  file's owner (found by the same review): the sandbox tests no longer fail while they register,
  the editor tests ignore the "No OS sandbox" notice, and the proxy and ownership tests skip with a
  reason. Checked with a PATH that has no bubblewrap: 0 failures.
- `garuda eval` reports success two ways: over the scored runs (error runs left out) and over all
  attempted runs (error runs count as failures). `report.json` has both in `summary`.
- The system prompt names Garuda's version and the model, so "which model are you?" gets a true
  answer. After `/models`, the next message tells the model about the switch; the system prompt
  stays the same bytes, so the prompt cache stays valid.
- Website: a share image and share tags (LinkedIn, X and chat previews) on every page, structured
  data on the landing page, and a place for the Google Search Console tag (`site/src/seo.ts`; see
  docs/release.md). More npm keywords.
- Website: comments under blog posts (giscus: threads with replies, stored as GitHub Discussions,
  sign-in with GitHub) and a contact page. Both use `site/src/community.ts`; empty values hide them.

## 0.16.1 (2026-10-06)

- `garuda acp` offers its sign-in (Terminal Auth) also to clients that declare the capability in
  its older form, `_meta["terminal-auth"]`. The ACP Registry's checker sends only that form, so
  0.16.0 answered it with no sign-in method and failed the registry's auth check.

## 0.16.0 (2026-10-06)

Setup for editors and the ACP Registry (design: [docs/lld/setup.md](docs/lld/setup.md)).

- Stored provider keys: Garuda reads `~/.garuda/credentials` (JSON, key name → key) when no
  environment variable sets the key. It reads the file only when it is a regular file (not a link),
  owned by you, with mode 0600; else it ignores the file with a warning. The key never enters
  Garuda's environment, and the redactor knows it. `garuda setup` writes this file.
- Commands in the OS sandbox cannot read `~/.garuda/credentials` (macOS and Linux).
- `"default"` in `~/.garuda/models.json`: the model when neither `--model` nor `GARUDA_MODEL` names
  one.
- The redactor removes every provider key that Garuda keeps, also one whose variable name does not
  look secret (a custom provider's `apiKeyEnv`).
- `garuda setup`: choose a provider and a model, enter the key once (hidden input), check it with
  one free request to the provider, then store the model as the default and the key in
  `~/.garuda/credentials`. `--show` shows where each key comes from (masked); `--forget [NAME]`
  removes stored keys. With no terminal, it stops with a message.
- The messages for a missing model or key name `garuda setup`.
- `garuda acp`: Terminal Auth. An editor that can run it (`auth.terminal`) gets a "Set up Garuda"
  method; it runs `garuda acp setup` in a terminal. A session with no model or no key fails with
  ACP's "auth required", so the editor offers the setup. The setup is read again for each new
  session: no restart after `garuda setup`.
- Native Windows: `garuda acp` sessions and `garuda setup` stop with a message to use WSL.
- Docs: `garuda setup` in the quick start, the landing page, the README and the Editors page; editor
  entries need no API key in their settings. Tested live in Zed 1.22: with no model and no key, Zed
  offered the setup, ran it in a terminal, and the next thread worked with no restart.
- `-p --output-format stream-json`: `apiKeySource` in `system/init` is `credentials` for a stored
  Claude key.

## 0.15.0 (2026-10-06)

Garuda in your editor. Version 0.15.0 is not the old "0.15" branch label of the status table (code
intelligence), which shipped in 0.14.0.

### Editors

- `garuda acp`: Garuda as an agent for editors over the Agent Client Protocol (v1): VS Code (with
  the "ACP Client" extension), Zed, JetBrains, Neovim, Emacs. One runtime per editor session, with
  the same permission engine, OS sandbox, team policy, hooks and audit log as the terminal.
- Approval questions name their tool call (`callId`), and file writes carry the whole change, so an
  editor shows each question next to the right call, with its own diff view.
- A stop in the editor names what it ended: each stopped tool call shows as failed, with a line
  such as "Garuda: $ sleep 60 cancelled." (or "the turn was cancelled." when no call ran). A call
  that has not reported within 3 s of the stop ends as failed, so none stays "running".
- Docs: the website's Editors page (VS Code with ACP Client, Zed, other ACP editors). Tested live
  in VS Code and Zed on macOS.

## 0.14.1 (2026-10)

The first version on npm (`@garuda-agent/garuda`) and Homebrew (`madhu-sv/garuda/garuda`). It fixes
the open findings of Garuda's own review: the cli and extensions areas are new, and the low findings
of the other areas are closed. Each fix has a test that fails without it.

### Install

- npm: `npm install -g @garuda-agent/garuda`. Published from the release workflow with npm trusted
  publishing, with provenance.
- Homebrew: `brew tap madhu-sv/garuda`, `brew trust --formula madhu-sv/garuda/garuda`, then
  `brew install garuda`.

### Security

- Approvals show hidden characters in a command (controls, invisible and bidirectional
  characters), with a warning line. A carriage return or an escape code can no longer make a
  command look like another one.
- Eval checks run the agent's code in the run's OS sandbox, not on the host.
- Instruction files and `.garuda/memory.md` are read only when their real path is in the root.
- A project's formatter commands need the user's yes at startup, and the team policy checks them.
- Hook commands show as one clean line in the consent and in `/hooks`.
- Skill descriptions and MCP tool schemas cannot carry Garuda's markers.
- MCP: a project server's sign-in page may not be plain http on this machine; the consent warns
  about secrets taken by `${NAME}` and about write paths outside the project.
- Job links must be single folder names.
- The jdtls install stops when its checksum file is missing.

### Fixes

- Parallel eval tasks no longer kill each other's commands. All runtimes shared one sandbox
  executor, so a task that ended stopped the checks and commands of the others. Each runtime now
  has its own executor.
- A failed subagent still reports its tokens and cost; a child journal has one end record;
  children get the parent's diagnostics and formatters.
- The compaction summary call is retried after a dropped connection.
- A model client that fails to start is not cached.
- `grep` runs its pattern in a worker thread: a pattern that backtracks badly no longer blocks
  Garuda.
- `web_fetch` keeps at most 50 pages in its cache.
- Two MCP servers with the same tool name no longer stop every MCP start.
- Approvals ask one question at a time; the Ink chat drops keys for 400 ms after a question
  appears, so type-ahead cannot answer it.
- A job never stays "running" after `garuda run` stops.
- Plain chat: Ctrl-C during a `!command` stops the command, not Garuda.
- Arguments of commands and skills are inserted once: `$5` or `$&` stay as typed.
- `/init` skips symbolic links in a project's command folders.

### Known limits

See the README, under the status table.

## 0.14.0 (2026-10-03)

The 0.14–0.17 branches after the merge gate and Garuda's review of seven areas (knowledge,
permissions, tools, sandbox, audit, loop, agents). See
[docs/quality-baseline/validation-record.md](docs/quality-baseline/validation-record.md).
