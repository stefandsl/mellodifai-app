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
import winreg

user32 = ctypes.windll.user32
user32.SetProcessDPIAware()
user32.SendMessageW.argtypes = [wintypes.HWND, wintypes.UINT, wintypes.WPARAM, wintypes.LPARAM]
user32.SendMessageW.restype = ctypes.c_ssize_t
user32.GetClassNameW.argtypes = [wintypes.HWND, wintypes.LPWSTR, ctypes.c_int]
user32.GetClassNameW.restype = ctypes.c_int

BM_GETCHECK = 0x00F0
BST_CHECKED = 1
WM_KEYDOWN = 0x0100
WM_KEYUP = 0x0101
WM_CHAR = 0x0102
VK_SPACE = 0x20
TVM_GETNEXTITEM = 0x110A
TVM_SELECTITEM = 0x110B
TVM_GETITEMSTATE = 0x1127
TVGN_ROOT = 0
TVGN_NEXT = 1
TVGN_CARET = 9
TVIS_STATEIMAGEMASK = 0xF000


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


def class_name(hwnd):
    result = ctypes.create_unicode_buffer(256)
    user32.GetClassNameW(hwnd, result, len(result))
    return result.value


def read_reg_value(subkey, name):
    try:
        with winreg.OpenKey(winreg.HKEY_CURRENT_USER, subkey, 0, winreg.KEY_READ) as key:
            val, _ = winreg.QueryValueEx(key, name)
            return val
    except FileNotFoundError:
        return None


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
    # Seed a legacy StartupLink shortcut (simulating an older node.exe install) so clearing
    # "Avvio automatico" on the Components page proves it is removed on update/reinstall.
    app_key = r"Software\MellodifAI"
    prev_startup_link = read_reg_value(app_key, "StartupLink")
    startup_dir = (
        Path(os.environ["APPDATA"])
        / "Microsoft"
        / "Windows"
        / "Start Menu"
        / "Programs"
        / "Startup"
    )
    startup_dir.mkdir(parents=True, exist_ok=True)
    legacy_startup_name = "MellodifAI-legacy-m2.lnk"
    legacy_startup_path = startup_dir / legacy_startup_name
    legacy_startup_path.write_bytes(b"legacy-node-shortcut")
    with winreg.CreateKey(winreg.HKEY_CURRENT_USER, app_key) as key:
        winreg.SetValueEx(key, "StartupLink", 0, winreg.REG_SZ, legacy_startup_name)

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
        # Clear "Avvio automatico" (3rd component) to verify legacy StartupLink removal (M2).
        tree = next((h for h in comp_handles if class_name(h) == "SysTreeView32"), None)
        if tree is None:
            raise AssertionError("Expected SysTreeView32 on Components page")
        item0 = user32.SendMessageW(tree, TVM_GETNEXTITEM, TVGN_ROOT, 0)
        item1 = user32.SendMessageW(tree, TVM_GETNEXTITEM, TVGN_NEXT, item0)
        item2 = user32.SendMessageW(tree, TVM_GETNEXTITEM, TVGN_NEXT, item1)
        if not item2:
            raise AssertionError("Expected 3 component items in SysTreeView32")
        if (user32.SendMessageW(tree, TVM_GETITEMSTATE, item2, TVIS_STATEIMAGEMASK) >> 12) != 2:
            raise AssertionError('Expected "Avvio automatico" to be checked initially')
        user32.SendMessageW(tree, TVM_SELECTITEM, TVGN_CARET, item2)
        user32.SendMessageW(tree, WM_KEYDOWN, VK_SPACE, 0x00390001)
        user32.SendMessageW(tree, WM_CHAR, VK_SPACE, 0x00390001)
        user32.SendMessageW(tree, WM_KEYUP, VK_SPACE, 0xC0390001)
        wait_for(
            lambda: (user32.SendMessageW(tree, TVM_GETITEMSTATE, item2, TVIS_STATEIMAGEMASK) >> 12) == 1,
            seconds=10,
            interval=0.05,
        )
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
        if legacy_startup_path.exists():
            raise AssertionError(
                f'Clearing "Avvio automatico" left legacy startup shortcut behind: {legacy_startup_path}'
            )
        if read_reg_value(app_key, "StartupLink") is not None:
            raise AssertionError('Clearing "Avvio automatico" left StartupLink registry value behind')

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
                any("Disinstallazione completata" in text for text in controls(uninst_proc.pid, uninst_dialog))
                and user32.IsWindowEnabled(user32.GetDlgItem(uninst_dialog, 1)) != 0
            ),
            seconds=120,
        )
        if "Operazione completata" not in controls(uninst_proc.pid, uninst_dialog):
            raise AssertionError("Wrong uninstall progress completion label")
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
        if legacy_startup_path.exists():
            legacy_startup_path.unlink()
        if prev_startup_link is not None:
            with winreg.CreateKey(winreg.HKEY_CURRENT_USER, app_key) as key:
                winreg.SetValueEx(key, "StartupLink", 0, winreg.REG_SZ, prev_startup_link)


if __name__ == "__main__":
    run(sys.argv[1], Path(sys.argv[2]).resolve(),
        Path(sys.argv[3]) if len(sys.argv) > 3 else None)
