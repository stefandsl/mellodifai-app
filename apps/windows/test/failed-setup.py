"""Drive the compiled wizard and verify directory busy state, components copy,
failed preparation page, and the graphical uninstaller's keep-data default."""
import ctypes
from ctypes import wintypes
import json
import os
import re
from pathlib import Path
import subprocess
import sys
import time

user32 = ctypes.windll.user32
user32.SetProcessDPIAware()

BM_GETCHECK = 0x00F0
BST_CHECKED = 1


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


def wait_for(check, seconds=60, interval=0.25):
    deadline = time.monotonic() + seconds
    while time.monotonic() < deadline:
        result = check()
        if result:
            return result
        time.sleep(interval)
    raise RuntimeError("Installer did not reach the expected page")


def run(exe, target, screenshots=None):
    if target.exists():
        raise ValueError("The wizard test requires a fresh install directory")
    # Slow down the first folder.mjs preflight so the directory busy state is visible
    # on screen, and simulate the data disk filling up once native preparation begins.
    preload = target.parent / (target.name + "-disk.cjs")
    delay_marker = target.parent / (target.name + "-folder-delayed")
    if delay_marker.exists():
        delay_marker.unlink()
    preload.write_text(f"""
const fs = require('node:fs');
if (/(?:^|[\\\\/])folder\\.mjs$/i.test(process.argv[1] || '')) {{
  const marker = {json.dumps(str(delay_marker))};
  if (!fs.existsSync(marker)) {{
    fs.writeFileSync(marker, '1');
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 2500);
  }}
}}
const original = fs.statfsSync;
fs.statfsSync = function(path, ...args) {{
  const stat = original.call(this, path, ...args);
  if (String(path) === process.env.MELLODIFAI_ROOT) stat.bavail = 0;
  return stat;
}};
require('node:module').syncBuiltinESMExports();
""", encoding="utf-8")
    env = dict(os.environ, NODE_OPTIONS=f'--require "{preload.as_posix()}"')
    proc = subprocess.Popen([exe, "/EMAIL=tester@example.com", f"/D={target}"], env=env)
    uninst_proc = None
    try:
        dialog = wait_for(lambda: next((h for h in windows(proc.pid)
                                        if user32.GetDlgItem(h, 1)), None))

        def controls(pid=proc.pid, dlg=dialog):
            return [label(h) for h in windows(pid, dlg)]

        def advance(dlg=dialog):
            user32.PostMessageW(dlg, 0x111, 1, user32.GetDlgItem(dlg, 1))

        def capture(page, dlg=dialog):
            if screenshots:
                from PIL import ImageGrab
                time.sleep(0.3)
                ImageGrab.grab(window=dlg).save(screenshots / f"after-{page}.png")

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

        def directory_busy():
            texts = controls()
            next_btn = user32.GetDlgItem(dialog, 1)
            return (
                any("Controllo la cartella e lo spazio disponibile..." in text for text in texts)
                and user32.IsWindowEnabled(next_btn) == 0
            )

        wait_for(directory_busy, seconds=15, interval=0.05)
        capture("directory-busy")

        wait_for(lambda: "Il tuo account" in controls())
        advance()
        wait_for(lambda: "Selezione componenti" in controls())
        comp_handles = windows(proc.pid, dialog)
        components = "\n".join(label(h) for h in comp_handles)
        if components.count("Seleziona componenti da installare") > 0:
            raise AssertionError(
                f"Repeated default components text still present:\n{components}"
            )
        desc_handle = next((h for h in comp_handles if "L'app MellodifAI" in label(h)), None)
        if desc_handle is None:
            raise AssertionError(
                f"Expected populated component description on entry:\n{components}"
            )
        if user32.IsWindowEnabled(desc_handle) == 0:
            raise AssertionError("Expected component description text box to be enabled on entry")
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

        # Drive the graphical uninstaller without /S and verify "Mantieni i dati" is selected
        # by default and preserves the data directory.
        uninstaller = target / "Disinstalla MellodifAI.exe"
        if not uninstaller.exists():
            raise AssertionError(f"Uninstaller not written to {uninstaller}")
        keep_marker = target / "data" / "keep-me.txt"
        keep_marker.parent.mkdir(parents=True, exist_ok=True)
        keep_marker.write_text("keep", encoding="utf-8")

        uninst_proc = subprocess.Popen([str(uninstaller), f"_?={target}"])
        uninst_dialog = wait_for(lambda: next((h for h in windows(uninst_proc.pid)
                                               if user32.GetDlgItem(h, 1)), None))
        wait_for(lambda: user32.IsWindowEnabled(user32.GetDlgItem(uninst_dialog, 1)) != 0)
        advance(uninst_dialog)

        wait_for(lambda: "I tuoi dati" in controls(uninst_proc.pid, uninst_dialog))
        data_handles = windows(uninst_proc.pid, uninst_dialog)
        keep_radio = next((h for h in data_handles if "Mantieni i dati" in label(h)), None)
        delete_radio = next((h for h in data_handles if "Elimina anche" in label(h)), None)
        if keep_radio is None or delete_radio is None:
            found_labels = "\n".join(label(h) for h in data_handles)
            raise AssertionError(f"Missing uninstall data radio buttons:\n{found_labels}")
        if user32.SendMessageW(keep_radio, BM_GETCHECK, 0, 0) != BST_CHECKED:
            raise AssertionError('Expected "Mantieni i dati" to be selected by default')
        if user32.SendMessageW(delete_radio, BM_GETCHECK, 0, 0) != 0:
            raise AssertionError('Expected "Elimina anche" to be unselected by default')
        capture("uninstall-data", uninst_dialog)
        advance(uninst_dialog)

        wait_for(
            lambda: (
                any("Completato" in text for text in controls(uninst_proc.pid, uninst_dialog))
                and user32.IsWindowEnabled(user32.GetDlgItem(uninst_dialog, 1)) != 0
            ),
            seconds=120,
        )
        advance(uninst_dialog)
        if uninst_proc.wait(timeout=20) != 0:
            raise AssertionError("Graphical uninstaller must return code 0")
        if not keep_marker.exists():
            raise AssertionError("Default graphical uninstall deleted data instead of keeping it")
        if (target / "app").exists():
            raise AssertionError("Graphical uninstall left app folder behind")
    finally:
        if proc.poll() is None:
            proc.terminate()
            proc.wait(timeout=20)
        if uninst_proc is not None and uninst_proc.poll() is None:
            uninst_proc.terminate()
            uninst_proc.wait(timeout=20)
        if preload.exists():
            preload.unlink()
        if delay_marker.exists():
            delay_marker.unlink()


if __name__ == "__main__":
    run(sys.argv[1], Path(sys.argv[2]).resolve(),
        Path(sys.argv[3]) if len(sys.argv) > 3 else None)
