"""Poll visible Windows top-level windows and flag any belonging to an installation.

Maps direct processes under --target as well as conhost.exe, OpenConsole.exe,
WindowsTerminal.exe and shell helpers via the parent-PID tree and terminal titles.
"""
import argparse
import ctypes
from ctypes import wintypes
from datetime import datetime, timezone
import json
import os
from pathlib import Path
import sys
import time

kernel32 = ctypes.WinDLL("kernel32", use_last_error=True)
user32 = ctypes.WinDLL("user32", use_last_error=True)

TH32CS_SNAPPROCESS = 0x00000002
PROCESS_QUERY_LIMITED_INFORMATION = 0x1000
INVALID_HANDLE_VALUE = ctypes.c_void_p(-1).value
CONSOLE_HOSTS = frozenset({"conhost.exe", "openconsole.exe", "windowsterminal.exe"})
SHELL_HOSTS = frozenset({"powershell.exe", "pwsh.exe", "cmd.exe"})
ALLOWED_LAUNCHER_CLASSES = frozenset(
    {
        "MellodifAIStatusWindow",
        "UAC_InputIndicatorOverlayWnd",
        "UAC Input Indicator",
        "MSCTFIME UI",
        "IME",
        "CiceroUIWndFrame",
    }
)


class PROCESSENTRY32W(ctypes.Structure):
    _fields_ = [
        ("dwSize", wintypes.DWORD),
        ("cntUsage", wintypes.DWORD),
        ("th32ProcessID", wintypes.DWORD),
        ("th32DefaultHeapID", ctypes.c_size_t),
        ("th32ModuleID", wintypes.DWORD),
        ("cntThreads", wintypes.DWORD),
        ("th32ParentProcessID", wintypes.DWORD),
        ("pcPriClassBase", wintypes.LONG),
        ("dwFlags", wintypes.DWORD),
        ("szExeFile", wintypes.WCHAR * 260),
    ]


WNDENUMPROC = ctypes.WINFUNCTYPE(wintypes.BOOL, wintypes.HWND, wintypes.LPARAM)

kernel32.CreateToolhelp32Snapshot.argtypes = [wintypes.DWORD, wintypes.DWORD]
kernel32.CreateToolhelp32Snapshot.restype = wintypes.HANDLE
kernel32.Process32FirstW.argtypes = [wintypes.HANDLE, ctypes.POINTER(PROCESSENTRY32W)]
kernel32.Process32FirstW.restype = wintypes.BOOL
kernel32.Process32NextW.argtypes = [wintypes.HANDLE, ctypes.POINTER(PROCESSENTRY32W)]
kernel32.Process32NextW.restype = wintypes.BOOL
kernel32.OpenProcess.argtypes = [wintypes.DWORD, wintypes.BOOL, wintypes.DWORD]
kernel32.OpenProcess.restype = wintypes.HANDLE
kernel32.QueryFullProcessImageNameW.argtypes = [
    wintypes.HANDLE,
    wintypes.DWORD,
    wintypes.LPWSTR,
    ctypes.POINTER(wintypes.DWORD),
]
kernel32.QueryFullProcessImageNameW.restype = wintypes.BOOL
kernel32.CloseHandle.argtypes = [wintypes.HANDLE]
kernel32.CloseHandle.restype = wintypes.BOOL

user32.EnumWindows.argtypes = [WNDENUMPROC, wintypes.LPARAM]
user32.EnumWindows.restype = wintypes.BOOL
user32.IsWindowVisible.argtypes = [wintypes.HWND]
user32.IsWindowVisible.restype = wintypes.BOOL
user32.GetWindowThreadProcessId.argtypes = [wintypes.HWND, ctypes.POINTER(wintypes.DWORD)]
user32.GetWindowThreadProcessId.restype = wintypes.DWORD
user32.GetWindowTextW.argtypes = [wintypes.HWND, wintypes.LPWSTR, ctypes.c_int]
user32.GetWindowTextW.restype = ctypes.c_int
user32.GetClassNameW.argtypes = [wintypes.HWND, wintypes.LPWSTR, ctypes.c_int]
user32.GetClassNameW.restype = ctypes.c_int


def snapshot_processes():
    """Return {pid: (ppid, exe_name_lower)} from Toolhelp32."""
    snap = kernel32.CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0)
    if snap == INVALID_HANDLE_VALUE:
        return {}
    procs = {}
    try:
        entry = PROCESSENTRY32W()
        entry.dwSize = ctypes.sizeof(PROCESSENTRY32W)
        if kernel32.Process32FirstW(snap, ctypes.byref(entry)):
            while True:
                procs[entry.th32ProcessID] = (
                    entry.th32ParentProcessID,
                    entry.szExeFile.lower(),
                )
                if not kernel32.Process32NextW(snap, ctypes.byref(entry)):
                    break
    finally:
        kernel32.CloseHandle(snap)
    return procs


def query_image_path(pid, cache):
    if pid in cache:
        return cache[pid]
    path = ""
    handle = kernel32.OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, False, pid)
    if handle:
        try:
            buf = ctypes.create_unicode_buffer(4096)
            size = wintypes.DWORD(len(buf))
            if kernel32.QueryFullProcessImageNameW(handle, 0, buf, ctypes.byref(size)):
                path = buf.value.lower()
        finally:
            kernel32.CloseHandle(handle)
    cache[pid] = path
    return path


def target_ancestor(pid, procs, path_lookup, target_prefix):
    """Walk parent PIDs (including self) and return the first image path under target_prefix."""
    cur = pid
    seen = set()
    for _ in range(32):
        if not cur or cur in seen:
            return None
        seen.add(cur)
        image = path_lookup(cur)
        if image.startswith(target_prefix):
            return image
        info = procs.get(cur)
        if not info:
            return None
        cur = info[0]
    return None


def visible_top_windows():
    found = []

    @WNDENUMPROC
    def visit(hwnd, _):
        if user32.IsWindowVisible(hwnd):
            owner = wintypes.DWORD()
            user32.GetWindowThreadProcessId(hwnd, ctypes.byref(owner))
            title_buf = ctypes.create_unicode_buffer(512)
            class_buf = ctypes.create_unicode_buffer(256)
            user32.GetWindowTextW(hwnd, title_buf, len(title_buf))
            user32.GetClassNameW(hwnd, class_buf, len(class_buf))
            found.append((int(hwnd), int(owner.value), title_buf.value, class_buf.value))
        return True

    user32.EnumWindows(visit, 0)
    return found


def classify_windows(windows, procs, path_lookup, target, now=None):
    target_norm = os.path.abspath(target).rstrip("\\/").lower()
    target_prefix = target_norm + "\\"
    launcher_image = target_prefix + "mellodifai.exe"

    openconsole_under_target = []
    for pid, (_, name) in procs.items():
        if name == "openconsole.exe":
            anc = target_ancestor(pid, procs, path_lookup, target_prefix)
            if anc:
                openconsole_under_target.append((pid, anc))

    hits = []
    stamp = now or datetime.now(timezone.utc).isoformat()
    for hwnd, pid, title, cls in windows:
        image = path_lookup(pid)
        name = procs.get(pid, (0, ""))[1]
        title_lower = title.lower()
        reason = None
        client = None

        if image.startswith(target_prefix):
            # Allow only the GUI launcher's own non-console Italian status card (and Windows'
            # own IME/InputIndicator helper overlays attached to it); any console window,
            # dialog or other binary under the install still fails.
            if image == launcher_image and cls in ALLOWED_LAUNCHER_CLASSES:
                continue
            reason = "installed-process"
            client = image
        elif name in CONSOLE_HOSTS:
            anc = target_ancestor(pid, procs, path_lookup, target_prefix)
            if anc:
                reason = "console-ancestor"
                client = anc
            elif target_norm in title_lower:
                reason = "console-title-target"
                client = title
            elif title_lower.strip() == "mellodifai":
                reason = "console-title-app"
                client = title
            elif name == "windowsterminal.exe" and openconsole_under_target:
                reason = "windows-terminal-openconsole"
                client = openconsole_under_target[0][1]
        elif name in SHELL_HOSTS:
            anc = target_ancestor(pid, procs, path_lookup, target_prefix)
            if anc:
                reason = "shell-ancestor"
                client = anc
            elif target_norm in title_lower:
                reason = "shell-title-target"
                client = title

        if reason:
            hits.append(
                {
                    "at": stamp,
                    "reason": reason,
                    "pid": pid,
                    "process": name,
                    "path": image,
                    "client": client,
                    "hwnd": hex(hwnd),
                    "class": cls,
                    "title": title,
                }
            )
    return hits


def scan_once(target):
    procs = snapshot_processes()
    path_cache = {}
    return classify_windows(
        visible_top_windows(),
        procs,
        lambda pid: query_image_path(pid, path_cache),
        target,
    )


def write_status(path, status):
    tmp = path.with_suffix(path.suffix + ".tmp")
    tmp.write_text(json.dumps(status), encoding="utf-8")
    for attempt in range(5):
        try:
            os.replace(tmp, path)
            return
        except PermissionError:
            if attempt == 4:
                raise
            time.sleep(0.02)


def parse_iso(value):
    if not value or not isinstance(value, str):
        return None
    try:
        dt = datetime.fromisoformat(value.replace("Z", "+00:00"))
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=timezone.utc)
        return dt
    except ValueError:
        return None


def cmd_probe(args):
    hits = scan_once(args.target)
    print(json.dumps({"hits": hits}, ensure_ascii=False))
    return 2 if hits else 0


def cmd_watch(args):
    out = Path(args.out)
    stop_file = Path(args.stop_file)
    status_file = Path(args.status_file)
    out.parent.mkdir(parents=True, exist_ok=True)
    status_file.parent.mkdir(parents=True, exist_ok=True)
    if out.exists():
        out.unlink()
    out.write_text("", encoding="utf-8")

    started_at = datetime.now(timezone.utc).isoformat()
    last_poll_at = started_at
    seen = set()
    polls = 0
    total_hits = 0
    errors = []
    interval = max(0.05, args.interval_ms / 1000.0)

    def save_status(stopped_cleanly=False, stopped_at=None):
        payload = {
            "pid": os.getpid(),
            "target": os.path.abspath(args.target),
            "polls": polls,
            "hits": total_hits,
            "errors": errors,
            "errorCount": len(errors),
            "startedAt": started_at,
            "lastPollAt": last_poll_at,
            "stoppedCleanly": stopped_cleanly,
        }
        if stopped_at is not None:
            payload["stoppedAt"] = stopped_at
        write_status(status_file, payload)

    def poll():
        nonlocal polls, total_hits, last_poll_at
        polls += 1
        try:
            hits = scan_once(args.target)
            for hit in hits:
                key = (hit["pid"], hit["hwnd"], hit["reason"], hit["title"])
                if key in seen:
                    continue
                seen.add(key)
                total_hits += 1
                with out.open("a", encoding="utf-8") as fh:
                    fh.write(json.dumps(hit, ensure_ascii=False) + "\n")
        except Exception as exc:
            if len(errors) < 50:
                errors.append(
                    {
                        "at": datetime.now(timezone.utc).isoformat(),
                        "poll": polls,
                        "error": f"{type(exc).__name__}: {exc}",
                    }
                )
        last_poll_at = datetime.now(timezone.utc).isoformat()
        save_status(stopped_cleanly=False)

    poll()
    while not stop_file.exists():
        time.sleep(interval)
        poll()
    save_status(
        stopped_cleanly=True,
        stopped_at=datetime.now(timezone.utc).isoformat(),
    )
    return 1 if errors else 0


def read_hits(out_path):
    p = Path(out_path)
    if not p.exists():
        return []
    lines = [line for line in p.read_text(encoding="utf-8").splitlines() if line.strip()]
    return [json.loads(line) for line in lines]


def cmd_assert(args, expect_hits):
    status_path = Path(args.status_file)
    if not status_path.exists():
        print(f"Window poller status file missing: {status_path}", file=sys.stderr)
        return 1
    status = json.loads(status_path.read_text(encoding="utf-8"))
    errors = status.get("errors") or []
    error_count = int(status.get("errorCount", len(errors)))
    if error_count > 0 or errors:
        print(
            f"Window poller recorded {max(error_count, len(errors))} poll error(s):",
            file=sys.stderr,
        )
        for err in errors:
            print(f"  - {json.dumps(err, ensure_ascii=False)}", file=sys.stderr)
        return 1
    if args.require_clean_stop and status.get("stoppedCleanly") is not True:
        print(
            "Window poller did not stop cleanly (possible premature exit or crash)",
            file=sys.stderr,
        )
        return 1
    polls = int(status.get("polls", 0))
    if polls < args.min_polls:
        print(
            f"Window poller ran only {polls} poll(s), expected at least {args.min_polls}",
            file=sys.stderr,
        )
        return 1
    if args.max_stale_seconds is not None:
        last_poll = parse_iso(status.get("lastPollAt"))
        if last_poll is None:
            print(
                "Window poller status is missing a valid lastPollAt timestamp",
                file=sys.stderr,
            )
            return 1
        ref_time = (
            parse_iso(args.stop_requested_at)
            if args.stop_requested_at
            else (parse_iso(status.get("stoppedAt")) or datetime.now(timezone.utc))
        )
        if ref_time is None:
            print(
                f"Invalid --stop-requested-at timestamp: {args.stop_requested_at}",
                file=sys.stderr,
            )
            return 1
        stale = (ref_time - last_poll).total_seconds()
        if stale > args.max_stale_seconds:
            print(
                f"Window poller heartbeat is stale: last poll was {stale:.2f}s before stop (max {args.max_stale_seconds}s)",
                file=sys.stderr,
            )
            return 1
    hits = read_hits(args.out)
    if expect_hits:
        if not hits:
            print(
                f"Negative control failed: poller ran {polls} poll(s) and detected 0 visible windows",
                file=sys.stderr,
            )
            return 1
        print(
            f"Negative control passed: detected {len(hits)} visible window(s) across {polls} poll(s):"
        )
        for hit in hits:
            print(f"  - {json.dumps(hit, ensure_ascii=False)}")
        return 0
    if hits:
        print(
            f"Unexpected visible window(s) detected across {polls} poll(s):",
            file=sys.stderr,
        )
        for hit in hits:
            print(f"  - {json.dumps(hit, ensure_ascii=False)}", file=sys.stderr)
        return 1
    print(f"Window poller clean: {polls} poll(s), 0 visible windows")
    return 0


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    sub = parser.add_subparsers(dest="mode", required=True)

    p_probe = sub.add_parser("probe")
    p_probe.add_argument("--target", required=True)

    p_watch = sub.add_parser("watch")
    p_watch.add_argument("--target", required=True)
    p_watch.add_argument("--out", required=True)
    p_watch.add_argument("--stop-file", required=True)
    p_watch.add_argument("--status-file", required=True)
    p_watch.add_argument("--interval-ms", type=int, default=500)

    for mode in ("assert-clean", "assert-detected"):
        p_check = sub.add_parser(mode)
        p_check.add_argument("--out", required=True)
        p_check.add_argument("--status-file", required=True)
        p_check.add_argument("--min-polls", type=int, default=1)
        p_check.add_argument("--max-stale-seconds", type=float, default=None)
        p_check.add_argument("--stop-requested-at", default=None)
        p_check.add_argument("--require-clean-stop", action="store_true")

    args = parser.parse_args(argv)
    if args.mode == "probe":
        return cmd_probe(args)
    if args.mode == "watch":
        return cmd_watch(args)
    return cmd_assert(args, expect_hits=(args.mode == "assert-detected"))


if __name__ == "__main__":
    raise SystemExit(main())
