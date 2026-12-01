# The README's demo

`garuda-demo.gif` at the top of the README shows Garuda as a new user meets it: the install, a
project with a failing test, and one task. Garuda reads the code, finds the bug, shows the diff and
asks before it edits; the edit is allowed once (`y`), and Garuda runs the tests in the OS sandbox.

It is recorded with [VHS](https://github.com/charmbracelet/vhs) from `demo.tape`, so it can be
recorded again for each release with one command:

```sh
brew install vhs            # once; it brings ttyd and ffmpeg
garuda setup                # once, if this machine has no model key yet
vhs docs/demo/demo.tape     # writes garuda-demo.gif and garuda-demo.mp4 here
```

- Garuda runs as a new user meets it: with a clean `HOME` (`/tmp/garuda-demo-home`) that holds only
  copies of your key, model settings and tour state. Your agents, skills, MCP servers and settings
  stay out of the demo, and the copy is deleted at the end. The window is 1000 pixels tall: the
  edit question and its diff must fit below the banner, or the chat cannot draw it.
- `setup.sh` makes the demo project in `/tmp/garuda-demo`: a cart whose `total` takes the discount
  off in pounds, not percent, and a test that catches it.
- The recording runs a real model (Haiku 5.5), so the steps and the wording differ a little each
  time. The tape waits for words on the screen: the model in the banner, the edit question's
  "Yes, once", and the receipt's `✓ passed` when the task is done. If a `Wait` in the tape times out, the screen did not show what it waits for: run the task
  by hand in `/tmp/garuda-demo` once and change the pattern in the tape.
- The install step installs the published version from npm, so record after the release is on npm.
  It installs into `/tmp/garuda-demo-npm` (a hidden `NPM_CONFIG_PREFIX`, first on `PATH`), so your
  own Garuda, from npm or Homebrew, does not change. Without that, npm refuses to overwrite
  Homebrew's `garuda` (`EEXIST`, found in the first recording).
- Keep the GIF under about 10 MB, so the README loads fast. `garuda-demo.mp4` is for the website
  and social posts.
