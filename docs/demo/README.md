# The README's demo

`garuda-demo.gif` at the top of the README shows Garuda as a new user meets it: the install, a
project with a failing test, and one task. Garuda reads the code, finds the bug, shows the diff and
asks before it edits; the edit is allowed once (`y`), and Garuda runs the tests in the OS sandbox.

It is recorded again after each release: `node scripts/after-release.mjs` does that with the Homebrew
formula. `version.txt` has the version that it shows, and the release workflow stops when that is
older than the last release line. To record only the demo:

```sh
brew install asciinema agg     # once; ffmpeg too, if you also want the MP4
garuda setup                   # once, if this machine has no model key yet
python3 docs/demo/record.py    # writes garuda-demo.gif (and garuda-demo.mp4) here
```

- The script types into a real terminal (100 × 34) that asciinema records. Before each key, it waits
  for words in the terminal's output: the shell prompt, the model in the chat, each question's
  "1. Yes, once" (it answers `y`), and the receipt after the task ("Turn 1 · done · …"). Then agg
  turns the recording into the GIF, with pauses longer than 1.5 s cut to 1.5 s.
- It reads the output stream, not the screen. The first version used VHS, whose `Wait+Screen` reads
  only the first screen of the terminal's buffer: once the chat scrolled, it could not see the edit
  question, and the recording timed out with the question on the screen.
- Garuda runs as a new user meets it: with a clean `HOME` (`/tmp/garuda-demo-home`) that holds only
  copies of your key, model settings and tour state. Your agents, skills, MCP servers and settings
  stay out of the demo, and the copy is deleted at the end.
- `setup.sh` makes the demo project in `/tmp/garuda-demo`: a cart whose `total` takes the discount
  off in pounds, not percent, and a test that catches it. Its `.npmrc` turns off npm's update
  check: in the sandbox, that check asks to reach `registry.npmjs.org`, and Garuda passes only
  allowlisted variables to commands, so `NPM_CONFIG_UPDATE_NOTIFIER` cannot turn it off.
- The recording runs a real model (Haiku 5.5; `DEMO_MODEL` picks another), so the steps and the
  wording differ a little each time. If a wait times out, the script prints the last output.
- The install step installs the published version from npm, so record after the release is on npm.
  It installs into `/tmp/garuda-demo-npm` (`NPM_CONFIG_PREFIX`, first on `PATH`), so your own
  Garuda, from npm or Homebrew, does not change. Without that, npm refuses to overwrite Homebrew's
  `garuda` (`EEXIST`).
- Watch the GIF before you commit it. Keep it under about 10 MB, so the README loads fast.
  `garuda-demo.mp4` is for the website and social posts.
