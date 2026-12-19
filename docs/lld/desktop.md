# The desktop app

Status: draft (2026-12-08). The requirements are the user's; the open decisions are at the end.
Nothing is built.

## Purpose

Garuda gets a desktop app, built and published as a product of its own, next to the terminal and
the editors (ACP). The app must:

1. **Reuse the core.** Every interaction and decision comes from the core, as the terminal and ACP
   get them. The app only renders. See
   [One core for every front end](goals.md#one-core-for-every-front-end-the-desktop-app).
2. **Work on first open, with good defaults.** No setup steps before the first useful turn, other
   than a model key. Every default is visible and can be changed.
3. **Have a layout with an editor in it,** so a user can read the code, review a change and follow
   a SuperAgent run in one window.

## What the app reuses

| Need | Core part | Today |
|---|---|---|
| Chat, modes, models, stop | `Runtime`, `AgentEvent` | Ready. |
| Approvals and questions | `Approver`, later `Asker` + `Offer` | `Approver` is ready. `Offer` comes with goals step 2. |
| Open a folder: migrate, git, `AGENTS.md` | `src/init/` (`runInit` asks through `Approver`) | Ready. It moves to offers with the rest. |
| First run: provider, model, key | `garuda setup` | In `src/cli/setupCommand.ts`. It moves to the core as offers before the app needs it. |
| Jobs, goals, SuperAgent runs | `src/jobs/control.ts`, `src/goals/` | Ready for jobs and goal files; SuperAgent runs come with goals step 3. |
| Diagnostics in the editor | `src/lsp/` | Ready. |
| Undo, sessions, audit log | `src/undo/`, `src/session/`, `src/audit/` | Ready. The chat's commands for them return text today; they move to data. |

## Defaults and settings, for every front end

Today the settings are in about ten files under `~/.garuda/` and `.garuda/` (`settings.json`,
`models.json`, `mcp.json`, `hooks.json`, `lsp.json`, `policy.json`, `search.json`, `trust.json`,
`ui.json`, `credentials`). Each has its own defaults in code. This works, but a user cannot see
what is in force, or why. The app makes this worse, because a settings screen needs one model of
all of it. So the core gets one, and the terminal gains from it too.

- **One settings schema in the core.** Each setting has a name, a type, a default, a description
  and its file. The CLI flags, `garuda config` and the app's settings screen come from it. The
  files stay as they are; no user must move a file.
- **The effective value, with its source.** For each setting: the value in force and where it
  comes from (default, user file, project file, environment, flag). `garuda config` prints it;
  the app shows it next to each field.
- **A default profile that works.** Build mode; ask before edits; commands in the sandbox with no
  network; the recommended model for the provider; the review model as the side model; job
  budgets with set defaults (tokens, minutes, cost). A user changes one value, not a file.
- **Init offers the defaults.** Opening a folder (in the app) and `garuda init` (in the terminal)
  run the same steps, as offers: migrate other agents' files, `git init`, `AGENTS.md`, and, when
  `goals/` is empty, "Write a first goal with the goals interview?".

## The layout

```
┌──────────────┬───────────────────────────────┬──────────────────────┐
│ Project      │ Editor (tabs)                 │ Chat                 │
│  files       │  code, with diagnostics       │  Build / Plan / Goals│
│  goals       │  diff review of a change      │  offers and approvals│
│  jobs        │  goal files, with the         │  as cards            │
│  SuperAgent  │  readiness check inline       │                      │
│  runs        │                               │                      │
├──────────────┴───────────────────────────────┴──────────────────────┤
│ Output: sandboxed commands, test results, the audit log              │
└─────────────────────────────────────────────────────────────────────┘
```

- **The editor is for reading and review first.** Open a file, see a change as a diff and accept
  hunks (the core already supports `selectHunks`), make a small edit by hand. It is not a full IDE:
  the user keeps their own IDE for big work, and the app opens a file there on request.
- **Goal files in the editor** show the readiness check inline, from `src/goals/ready.ts`.
- **A SuperAgent run** has its own view: the rounds, the checks, the verdict, and the branch's diff
  in the editor, ready for review.
- **Approvals and offers** are cards in the chat, with the preview. A notification goes out when a
  run in the background needs you or ends.

## Safety

The app changes nothing in the trust model. The sandbox, the approvals, the audit log and the
credentials file stay in the core. The app's own window process never runs a project command and
never reads the credentials file; only the core does.

## Open decisions

1. **The toolkit.** Electron (the core runs in its main process; one language) or Tauri (smaller
   app; the core runs as a Garuda sidecar process over a protocol: ACP with `_garuda/` extension
   methods, or Garuda's own).
2. **The editor component.** Monaco (VS Code's editor; known keys, large) or CodeMirror 6 (small,
   flexible).
3. **How far the editor goes.** Reading and review first (above), or a full editor.
4. **Platforms.** macOS first (as the CLI), then Linux. Windows waits for a Windows sandbox.
5. **Distribution.** Signing and notarization on macOS, updates, a Homebrew cask, the website.

## The order of work

| # | Step | Done when |
|---|---|---|
| 1 | The front-end contract in the core: `Offer`, `Asker`, command results as data (goals step 2). | The terminal and ACP use only the contract for the goals and SuperAgent work. |
| 2 | Settings schema and `garuda config` (effective values and sources); `garuda setup` as offers. | `garuda config` explains every value in force; setup runs the same through the terminal and ACP. |
| 3 | The open decisions above. | Recorded here. |
| 4 | A first app: open a folder (init), chat, approvals, the editor for reading and diffs. | A new user opens a folder and gets a reviewed change with no terminal. |
| 5 | Goals and SuperAgent views; notifications. | A SuperAgent run starts, runs and is reviewed in the app. |
| 6 | Packaging and publication. | A signed build installs and updates on macOS. |
