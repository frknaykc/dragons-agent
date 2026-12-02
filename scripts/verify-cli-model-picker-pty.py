#!/usr/bin/env python3
"""POSIX PTY acceptance; run after pnpm build. No provider or personal profile access."""
import fcntl
import json
import os
from pathlib import Path
import pty
import select
import signal
import struct
import subprocess
import tempfile
import termios
import time

REPO = Path(__file__).resolve().parent.parent


class Probe:
    def __init__(self, root, standalone=False):
        self.master, self.slave = pty.openpty()
        self.before = termios.tcgetattr(self.slave)
        fcntl.ioctl(self.slave, termios.TIOCSWINSZ, struct.pack("HHHH", 24, 100, 0, 0))
        self.process = subprocess.Popen(
            ["node", str(REPO / "tests/fixtures/cli-model-picker-pty.mjs"), str(root),
             "standalone" if standalone else "chat"],
            cwd=REPO, stdin=self.slave, stdout=self.slave, stderr=self.slave,
            start_new_session=True,
        )
        self.raw = b""

    def wait(self, text, start=0):
        deadline = time.monotonic() + 6
        while time.monotonic() < deadline:
            if text.encode() in self.raw[start:]:
                return
            if select.select([self.master], [], [], 0.05)[0]:
                self.raw += os.read(self.master, 65536)
            elif self.process.poll() is not None:
                break
        raise AssertionError(f"Missing {text!r}: {self.raw[-1500:]!r}")

    def send(self, text):
        os.write(self.master, text.encode())

    def resize(self, columns, rows):
        fcntl.ioctl(self.slave, termios.TIOCSWINSZ, struct.pack("HHHH", rows, columns, 0, 0))
        os.kill(self.process.pid, signal.SIGWINCH)

    def restored(self):
        deadline = time.monotonic() + 6
        while self.process.poll() is None and time.monotonic() < deadline:
            if select.select([self.master], [], [], 0.05)[0]:
                self.raw += os.read(self.master, 65536)
        assert self.process.poll() == 0, f"Exit failed: {self.raw[-2000:]!r}"
        mask = termios.ICANON | termios.ECHO | termios.ISIG
        assert termios.tcgetattr(self.slave)[3] & mask == self.before[3] & mask
        self.send("canonical-input\n")
        assert select.select([self.slave], [], [], 2)[0]
        assert b"canonical-input\n" in os.read(self.slave, 1024)

    def close(self):
        if self.process.poll() is None:
            self.process.kill()
            self.process.wait(timeout=3)
        os.close(self.master)
        os.close(self.slave)


with tempfile.TemporaryDirectory(prefix="dragons-picker-pty-") as directory:
    root = Path(directory)
    probe = Probe(root)
    try:
        probe.wait("Ask anything")
        probe.send("/model\r")
        probe.wait("Select Provider")
        probe.send("\r")
        probe.wait("Model Picker - PTY Fixture")
        probe.send("42\r")
        probe.wait("Reasoning effort for fixture-42")
        start = len(probe.raw)
        probe.send("\x1b[D")
        probe.wait("Model Picker - PTY Fixture", start)
        start = len(probe.raw)
        probe.resize(40, 12)
        probe.wait("Model Picker - PTY Fixture", start)
        start = len(probe.raw)
        probe.resize(100, 24)
        probe.wait("Model Picker - PTY Fixture", start)
        probe.send("42\r")
        probe.wait("Reasoning effort for fixture-42", start)
        assert not (root / "config.json").exists()
        probe.send("high\r")
        probe.wait("Model changed. Started new session:")
        config = json.loads((root / "config.json").read_text())
        assert config["models"]["fixture"] == "fixture-42"
        assert config["reasoning"]["fixture"]["fixture-42"] == "high"
        probe.send("hello\r")
        probe.wait("PTY_REPLY")
        # A response is emitted before session persistence finishes. Wait for
        # the actual editor, not the reply, before sending the next command.
        probe.wait("\x1b[0J  › \x1b[5G", probe.raw.index(b"PTY_REPLY"))
        probe.send("/exit\r\r")  # complete the slash choice, then submit it
        probe.restored()
    finally:
        probe.close()

with tempfile.TemporaryDirectory(prefix="dragons-picker-cancel-") as directory:
    root = Path(directory)
    probe = Probe(root, standalone=True)
    try:
        probe.wait("Select Provider")
        probe.send("\x03")
        probe.wait("settings unchanged")
        probe.restored()
        assert not (root / "config.json").exists()
        assert not (root / "sessions").exists()
    finally:
        probe.close()

print("CLI_MODEL_PICKER_PTY_OK: selection/filter/back/resize/persist/chat/exit + standalone cancel; termios restored (2/2)")
