"""Drive the compiled wizard and check what a failed preparation actually shows."""
import ctypes
from ctypes import wintypes
import os
import re
from pathlib import Path
import subprocess
import sys
import time

user32 = ctypes.windll.user32
user32.SetProcessDPIAware()


def windows(pid, parent=None):
    handles = []

    @ctypes.WINFUNCTYPE(wintypes.BOOL, wintypes.HWND, wintypes.LPARAM)
    def visit(hwnd, _):
        owner = wintypes.DWORD()
        user32.GetWindowThreadProcessId(hwnd, ctypes.byref(owner))
        if owner.value == pid and user32.IsWindowVisible(hwnd):
            handles.append(hwnd)
        return True

    if parent:
        user32.EnumChildWindows(parent, visit, 0)
    else:
        user32.EnumWindows(visit, 0)
    return handles


def label(hwnd):
    result = ctypes.create_unicode_buffer(2048)
    user32.GetWindowTextW(hwnd, result, len(result))
    return result.value


def wait_for(check, seconds=60):
    deadline = time.monotonic() + seconds
    while time.monotonic() < deadline:
        result = check()
        if result:
            return result
        time.sleep(0.25)
    raise RuntimeError("Installer did not reach the expected page")


def run(exe, target, screenshots=None):
    if target.exists():
        raise ValueError("The wizard test requires a fresh install directory")
    # Keep the real directory preflight. Simulate the data disk filling up
    # only after the dependencies are installed and native preparation begins.
    preload = target.parent / (target.name + "-disk.cjs")
    preload.write_text("""
const fs = require('node:fs');
const original = fs.statfsSync;
fs.statfsSync = function(path, ...args) {
  const stat = original.call(this, path, ...args);
  if (String(path) === process.env.MELLODIFAI_ROOT) stat.bavail = 0;
  return stat;
};
require('node:module').syncBuiltinESMExports();
""", encoding="utf-8")
    env = dict(os.environ, NODE_OPTIONS=f'--require "{preload.as_posix()}"')
    proc = subprocess.Popen([exe, "/EMAIL=tester@example.com", f"/D={target}"], env=env)
    try:
        dialog = wait_for(lambda: next((h for h in windows(proc.pid)
                                        if user32.GetDlgItem(h, 1)), None))

        def controls():
            return [label(h) for h in windows(proc.pid, dialog)]

        def advance():
            user32.PostMessageW(dialog, 0x111, 1, user32.GetDlgItem(dialog, 1))

        def capture(page):
            if screenshots:
                from PIL import ImageGrab
                time.sleep(0.3)
                ImageGrab.grab(window=dialog).save(screenshots / f"after-{page}.png")

        wait_for(lambda: any("Questo programma" in text for text in controls()))
        capture("welcome")
        advance()
        wait_for(lambda: any("Scegli dove installare" in text for text in controls()))
        directory = "\n".join(controls())
        figures = re.findall(r"\b\d+(?:[.,]\d+)?\s+GB\b", directory)
        if len(figures) != 1 or "," not in figures[0]:
            raise AssertionError(f"Expected one localized directory budget, found {figures}")
        capture("directory")
        advance()
        wait_for(lambda: "Il tuo account" in controls())
        advance()
        wait_for(lambda: "Selezione componenti" in controls())
        components = "\n".join(controls())
        if components.count("Seleziona componenti da installare") > 0:
            raise AssertionError(
                f"Repeated default components text still present:\n{components}"
            )
        if "L'app MellodifAI" not in components:
            raise AssertionError(
                f"Expected populated component description on entry:\n{components}"
            )
        capture("components")
        advance()
        wait_for(lambda: "Installazione incompleta" in controls(), 480)
        text = "\n".join(controls())
        for expected in ["Spazio insufficiente", str(target.drive), "GB",
                         str(target / "data" / "logs"), "Riprova la preparazione"]:
            if expected not in text:
                raise AssertionError(f"Failure page is missing {expected}")
        capture("finish")
        advance()
        if proc.wait(timeout=20) != 2:
            raise AssertionError("Failed graphical installation must return code 2")
    finally:
        if proc.poll() is None:
            proc.terminate()
            proc.wait(timeout=20)
        preload.unlink()


if __name__ == "__main__":
    run(sys.argv[1], Path(sys.argv[2]).resolve(),
        Path(sys.argv[3]) if len(sys.argv) > 3 else None)
