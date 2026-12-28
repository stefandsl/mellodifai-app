"""Run a launcher inspector from stdin and reap its Windows process tree on exit."""

import ctypes
from ctypes import wintypes
from contextlib import ExitStack
import subprocess
import sys
import time

kernel32 = ctypes.WinDLL("kernel32", use_last_error=True)


def checked(name, result, *args):
    fn = getattr(kernel32, name)
    fn.restype = result
    fn.argtypes = args

    def check(value, _func, _args):
        if not value:
            raise ctypes.WinError(ctypes.get_last_error())
        return value

    fn.errcheck = check
    return fn


HANDLE = wintypes.HANDLE
DWORD = wintypes.DWORD
SIZE_T = ctypes.c_size_t
close = checked("CloseHandle", wintypes.BOOL, HANDLE)
create_job = checked("CreateJobObjectW", HANDLE, ctypes.c_void_p, wintypes.LPCWSTR)
assign = checked("AssignProcessToJobObject", wintypes.BOOL, HANDLE, HANDLE)
open_process = checked("OpenProcess", HANDLE, DWORD, wintypes.BOOL, DWORD)
set_info = checked("SetInformationJobObject", wintypes.BOOL, HANDLE, ctypes.c_int,
                   ctypes.c_void_p, DWORD)
query_info = checked("QueryInformationJobObject", wintypes.BOOL, HANDLE, ctypes.c_int,
                     ctypes.c_void_p, DWORD, ctypes.POINTER(DWORD))
terminate = checked("TerminateJobObject", wintypes.BOOL, HANDLE, wintypes.UINT)
wait = kernel32.WaitForSingleObject
wait.argtypes = (HANDLE, DWORD)
wait.restype = DWORD

JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE = 0x2000
PROCESS_SET_QUOTA = 0x100
PROCESS_TERMINATE = 1


class BasicLimits(ctypes.Structure):
    _fields_ = [
        ("process_time", ctypes.c_int64), ("job_time", ctypes.c_int64),
        ("flags", DWORD), ("min_working_set", SIZE_T), ("max_working_set", SIZE_T),
        ("active_limit", DWORD), ("affinity", SIZE_T), ("priority", DWORD),
        ("scheduling", DWORD),
    ]


class ExtendedLimits(ctypes.Structure):
    _fields_ = [
        ("basic", BasicLimits), ("io_counters", ctypes.c_uint64 * 6),
        ("process_memory", SIZE_T), ("job_memory", SIZE_T),
        ("peak_process_memory", SIZE_T), ("peak_job_memory", SIZE_T),
    ]


class BasicAccounting(ctypes.Structure):
    _fields_ = [
        ("times", ctypes.c_int64 * 4), ("page_faults", DWORD),
        ("total", DWORD), ("active", DWORD), ("terminated", DWORD),
    ]


def active_processes(job):
    accounting = BasicAccounting()
    query_info(job, 1, ctypes.byref(accounting), ctypes.sizeof(accounting), None)
    return accounting.active


def wait_for_empty(job, deadline):
    while count := active_processes(job):
        remaining = deadline - time.monotonic()
        if remaining <= 0:
            raise TimeoutError(f"Inspector job still has {count} active process(es) after termination")
        # Always query accounting again, including after a signaled wait.
        if wait(job, min(50, max(1, int(remaining * 1000)))) == 0xFFFFFFFF:
            raise ctypes.WinError(ctypes.get_last_error())


def run(script, args, timeout_ms, cleanup_ms=1000):
    deadline = time.monotonic() + timeout_ms / 1000
    with ExitStack() as handles:
        job = create_job(None, None)
        handles.callback(close, job)
        limits = ExtendedLimits()
        limits.basic.flags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE
        set_info(job, 9, ctypes.byref(limits), ctypes.sizeof(limits))

        # Gate the inspector on stdin until the job owns it and all future children.
        with subprocess.Popen([sys.executable, "-B", "-", *args], stdin=subprocess.PIPE) as inspector:
            process = open_process(PROCESS_SET_QUOTA | PROCESS_TERMINATE, False, inspector.pid)
            try:
                assign(job, process)
            finally:
                close(process)
            try:
                inspector.communicate(script, timeout=max(0, deadline - time.monotonic()))
            finally:
                terminate(job, 1)
                wait_for_empty(job, time.monotonic() + cleanup_ms / 1000)
            return inspector.returncode


if __name__ == "__main__":
    sys.exit(run(sys.stdin.buffer.read(), sys.argv[3:], int(sys.argv[1]), int(sys.argv[2])))
