# The README's demo: Garuda installs, then fixes a failing test.
# Record it with VHS (https://github.com/charmbracelet/vhs), from the repository's root:
#
#   brew install vhs
#   vhs docs/demo/demo.tape
#
# It needs a model key (`garuda setup` once) and runs a real model, so each recording differs a
# little. docs/demo/README.md has the details.

Output docs/demo/garuda-demo.gif
Output docs/demo/garuda-demo.mp4

Require node
Require git

Set Shell "bash"
# Tall enough for the banner, the conversation and the edit question with its diff: Ink cannot
# draw a live region taller than the rows left on the screen.
Set FontSize 16
Set Width 1280
Set Height 1000
Set Padding 24
Set Theme "Builtin Dark"
Set TypingSpeed 45ms
Set WaitTimeout 180s

# The project, out of view. npm installs into a throwaway folder that comes first on PATH, so the
# demo's install is real but leaves your own Garuda (npm or Homebrew) as it is.
# Garuda runs with a clean home, as a new user's: only the key, the model settings and the tour
# state are copied in, not your agents, skills, MCP servers or settings. Deleted at the end.
Hide
Type "export NPM_CONFIG_PREFIX=/tmp/garuda-demo-npm PATH=/tmp/garuda-demo-npm/bin:$PATH && rm -rf /tmp/garuda-demo-npm && hash -r"
Enter
Type "rm -rf /tmp/garuda-demo-home && mkdir -p /tmp/garuda-demo-home/.garuda && chmod 700 /tmp/garuda-demo-home/.garuda && for f in credentials models.json ui.json; do [ -f ~/.garuda/$f ] && cp -p ~/.garuda/$f /tmp/garuda-demo-home/.garuda/; done; export HOME=/tmp/garuda-demo-home"
Enter
Type "bash docs/demo/setup.sh /tmp/garuda-demo && cd /tmp/garuda-demo && clear"
Enter
Show

# 1. Install.
Type "npm install -g @garuda-agent/garuda"
Sleep 400ms
Enter
Wait+Screen /added \d+ package|changed \d+ package|up to date/
Sleep 1s
Type "garuda --version"
Enter
Wait+Screen /\d+\.\d+\.\d+/
Sleep 1.5s

# 2. A project with a failing test.
Type "clear && npm test"
Enter
# Node prints `ℹ fail 1` on a terminal and `# fail 1` elsewhere: match both.
Wait+Screen /fail 1/
Sleep 2.5s

# 3. Ask Garuda to fix it. It reads the code, shows the change, and asks first.
Type "clear && garuda -m claude-haiku-5-5"
Enter
Wait+Screen /claude-haiku-5-5/
Sleep 1.5s
Type "npm test fails. Find the cause and fix it."
Sleep 500ms
Enter
# The chat's first choice for an edit is "Yes, once" (the `y` key).
Wait+Screen /Yes, once/
Sleep 3s
Type "y"

# 4. It runs the tests in the OS sandbox and says what it changed.
# The receipt after the task: "Tests  npm test ✓ passed (2 tests)".
Wait+Screen /✓ passed|fail 0/
Sleep 4s
Type "/exit"
Enter
Sleep 1s

# Remove the copied key.
Hide
Type "rm -rf /tmp/garuda-demo-home"
Enter
