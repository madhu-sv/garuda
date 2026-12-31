#!/usr/bin/env python3
"""Record the README's demo: Garuda installs, then fixes a failing test.

    python3 docs/demo/record.py            # from the repository's root

It needs asciinema 3 and agg (`brew install asciinema agg`), and a model key (`garuda setup` once).
ffmpeg is optional: with it, the script also writes an MP4. docs/demo/README.md has the details.

The script types into a real terminal that asciinema records, and waits for words in the
terminal's output stream before each next key. It does not read the screen, so a conversation
taller than the window cannot hide what it waits for (VHS's `Wait+Screen` reads only the first
screen of its buffer, so it could not see the edit question once the chat scrolled).
"""

import json
import os
import pty
import re
import select
import shutil
import subprocess
import sys
import tempfile
import time

HERE = os.path.dirname(os.path.abspath(__file__))
PROJECT = "/tmp/garuda-demo"
NPM_PREFIX = "/tmp/garuda-demo-npm"
DEMO_HOME = "/tmp/garuda-demo-home"
# The shell ends the recording at its next prompt once this file exists, with no "exit" on screen.
DONE_FLAG = "/tmp/garuda-demo-done"
CAST = "/tmp/garuda-demo.cast"  # The raw recording; only the GIF and MP4 are committed.
GIF = os.path.join(HERE, "garuda-demo.gif")
MP4 = os.path.join(HERE, "garuda-demo.mp4")
VERSION = os.path.join(HERE, "version.txt")  # The version that the demo shows.

MODEL = os.environ.get("DEMO_MODEL", "claude-haiku-5-5")
TASK = "npm test fails. Find the cause and fix it."
COLS, ROWS = 100, 34
TYPE_DELAY = 0.045
WAIT_SECONDS = 240

ANSI = re.compile(r"\x1b\[[0-?]*[ -/]*[@-~]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b[@-Z\\-_]")
PROMPT = re.compile(r"\$ $")
QUESTION = re.compile(r"1\. Yes, once")
RECEIPT = re.compile(r"Turn \d+ · \S+ · \d+ steps?")


def need(tool: str) -> None:
    if shutil.which(tool) is None:
        sys.exit(f"record.py: {tool} is not installed. Run: brew install asciinema agg")


def wanted_version() -> str:
    """This repository's version. npm's `latest` can lag some minutes behind a release."""
    with open(os.path.join(HERE, "..", "..", "package.json"), encoding="utf8") as file:
        version = json.load(file)["version"]
    latest = subprocess.run(
        ["npm", "view", "@garuda-agent/garuda", "version", "--prefer-online"],
        check=True,
        capture_output=True,
        text=True,
    ).stdout.strip()
    if latest != version:
        sys.exit(f"record.py: npm's latest Garuda is {latest}, not {version}. Record after the release.")
    return version


class Terminal:
    """The recorded terminal: the keys go in, the output is read as text with no escape codes."""

    def __init__(self, argv: list[str], env: dict[str, str]) -> None:
        self.pid, self.fd = pty.fork()
        if self.pid == 0:
            os.execvpe(argv[0], argv, env)
        self.text = ""
        self.mark = 0

    def pump(self, seconds: float) -> None:
        end = time.time() + seconds
        while time.time() < end:
            ready, _, _ = select.select([self.fd], [], [], 0.05)
            if not ready:
                continue
            try:
                data = os.read(self.fd, 65536)
            except OSError:
                return
            if not data:
                return
            self.text += ANSI.sub("", data.decode("utf-8", "replace")).replace("\r", "")

    def type(self, text: str, enter: bool = True) -> None:
        self.mark = len(self.text)
        for ch in text:
            os.write(self.fd, ch.encode())
            self.pump(TYPE_DELAY)
        if enter:
            self.pump(0.4)
            os.write(self.fd, b"\r")

    def wait(self, *patterns: re.Pattern[str], what: str) -> int:
        """Wait for one of the patterns in the output since the last keys. Returns its index."""
        end = time.time() + WAIT_SECONDS
        while time.time() < end:
            self.pump(0.2)
            since = self.text[self.mark :]
            for i, pattern in enumerate(patterns):
                if pattern.search(since):
                    return i
        tail = self.text[-1500:]
        sys.exit(f"record.py: no {what} after {WAIT_SECONDS} s. The last output:\n{tail}")

    def shell(self, command: str, done: re.Pattern[str] = PROMPT, what: str = "prompt") -> None:
        print(f"  $ {command}")
        self.type(command)
        self.wait(done, what=what)


def demo_home() -> None:
    """A new user's home: only the key, the model settings and the tour state are copied in."""
    shutil.rmtree(DEMO_HOME, ignore_errors=True)
    garuda = os.path.join(DEMO_HOME, ".garuda")
    os.makedirs(garuda, mode=0o700)
    mine = os.path.join(os.path.expanduser("~"), ".garuda")
    for name in ("credentials", "models.json", "ui.json"):
        source = os.path.join(mine, name)
        if os.path.isfile(source):
            shutil.copy2(source, garuda)


def main() -> None:
    for tool in ("asciinema", "agg", "node", "npm", "git"):
        need(tool)
    version = wanted_version()
    subprocess.run(["bash", os.path.join(HERE, "setup.sh"), PROJECT], check=True)
    shutil.rmtree(NPM_PREFIX, ignore_errors=True)
    if os.path.exists(DONE_FLAG):
        os.unlink(DONE_FLAG)
    demo_home()
    with tempfile.NamedTemporaryFile("w", suffix=".sh", delete=False) as rc:
        rc.write(
            f"cd {PROJECT}\n"
            "PS1='\\[\\e[1;32m\\]$\\[\\e[0m\\] '\n"
            f"PROMPT_COMMAND='[ -f {DONE_FLAG} ] && {{ exec 2>/dev/null; exit; }}'\n"
            "clear\n"
        )
    # npm installs into a throwaway prefix that comes first on PATH, so the demo's install is real
    # but your own Garuda (npm or Homebrew) stays as it is. Without it npm refuses to overwrite
    # Homebrew's garuda (EEXIST).
    env = dict(os.environ)
    env.update(
        HOME=DEMO_HOME,
        NPM_CONFIG_PREFIX=NPM_PREFIX,
        NPM_CONFIG_UPDATE_NOTIFIER="false",
        NPM_CONFIG_FUND="false",
        BASH_SILENCE_DEPRECATION_WARNING="1",  # macOS: no "use zsh" notice in the demo.
        PATH=f"{NPM_PREFIX}/bin:{os.environ['PATH']}",
        TERM="xterm-256color",
        SHELL="/bin/bash",
    )
    asciinema = shutil.which("asciinema") or "asciinema"
    term = Terminal(
        [
            asciinema,
            "rec",
            "--overwrite",
            "--quiet",
            "--idle-time-limit",
            "1.5",
            "--window-size",
            f"{COLS}x{ROWS}",
            "--command",
            f"bash --noprofile --rcfile {rc.name}",
            CAST,
        ],
        env,
    )
    try:
        print(f"Recording into {CAST}")
        term.wait(PROMPT, what="shell prompt")
        term.pump(1)
        # 1. Install.
        term.shell("npm install -g @garuda-agent/garuda")
        term.pump(1)
        term.shell("garuda --version")
        if version not in term.text[term.mark :]:
            sys.exit(f"record.py: the installed Garuda is not {version}.")
        term.pump(1.5)
        # 2. A project with a failing test.
        term.shell("clear && npm test")
        term.pump(2.5)
        # 3. Ask Garuda to fix it. Each question is answered "Yes, once" (y) until the receipt.
        print(f"  $ garuda -m {MODEL}")
        term.type(f"clear && garuda -m {MODEL}")
        term.wait(re.compile(re.escape(MODEL) + r"[\s\S]*›"), what="chat")
        term.pump(1.5)
        print(f"  > {TASK}")
        term.type(TASK)
        while term.wait(QUESTION, RECEIPT, what="question or receipt") == 0:
            print("  > y (Yes, once)")
            term.pump(2.5)
            term.type("y", enter=False)
            term.pump(1)
        # 4. The receipt: what changed, and the tests.
        term.pump(4)
        open(DONE_FLAG, "w").close()
        term.type("/exit")
        term.pump(15)  # Returns when the shell, and so the recording, ends.
    finally:
        os.unlink(rc.name)
        if os.path.exists(DONE_FLAG):
            os.unlink(DONE_FLAG)
        shutil.rmtree(DEMO_HOME, ignore_errors=True)
        try:
            os.waitpid(term.pid, 0)
        except ChildProcessError:
            pass
    print(f"Writing {GIF}")
    subprocess.run(
        [
            "agg",
            "--quiet",
            "--font-size",
            "18",
            "--theme",
            "monokai",
            "--idle-time-limit",
            "1.5",
            "--last-frame-duration",
            "5",
            CAST,
            GIF,
        ],
        check=True,
    )
    if shutil.which("ffmpeg") is not None:
        print(f"Writing {MP4}")
        subprocess.run(
            [
                "ffmpeg",
                "-loglevel",
                "error",
                "-y",
                "-i",
                GIF,
                "-movflags",
                "faststart",
                "-pix_fmt",
                "yuv420p",
                "-vf",
                "scale=trunc(iw/2)*2:trunc(ih/2)*2",
                MP4,
            ],
            check=True,
        )
    with open(VERSION, "w", encoding="utf8") as file:
        file.write(f"{version}\n")
    print("Done. Check the GIF, then commit it.")


if __name__ == "__main__":
    main()
