"""Run a launcher inspector from stdin and reap its Windows process tree on exit."""

import ctypes
from ctypes import wintypes
from contextlib import ExitStack
import subprocess
import sys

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
close = checked("CloseHandle", wintypes.BOOL, HANDLE)
create_port = checked("CreateIoCompletionPort", HANDLE, HANDLE, HANDLE, ctypes.c_size_t, DWORD)
get_message = checked("GetQueuedCompletionStatus", wintypes.BOOL, HANDLE, ctypes.POINTER(DWORD),
                      ctypes.POINTER(ctypes.c_size_t), ctypes.POINTER(ctypes.c_void_p), DWORD)
create_job = checked("CreateJobObjectW", HANDLE, ctypes.c_void_p, wintypes.LPCWSTR)
assign = checked("AssignProcessToJobObject", wintypes.BOOL, HANDLE, HANDLE)
set_info = checked("SetInformationJobObject", wintypes.BOOL, HANDLE, ctypes.c_int,
                   ctypes.c_void_p, DWORD)
terminate = checked("TerminateJobObject", wintypes.BOOL, HANDLE, wintypes.UINT)
JOB_OBJECT_ASSOCIATE_COMPLETION_PORT_INFORMATION = 7
JOB_OBJECT_MSG_ACTIVE_PROCESS_ZERO = 4


class CompletionPort(ctypes.Structure):
    _fields_ = [("key", ctypes.c_void_p), ("port", HANDLE)]


def main():
    script = sys.stdin.buffer.read()
    with ExitStack() as handles:
        job = create_job(None, None)
        handles.callback(close, job)
        port = create_port(HANDLE(-1), None, 0, 1)
        handles.callback(close, port)
        association = CompletionPort(1, port)
        set_info(job, JOB_OBJECT_ASSOCIATE_COMPLETION_PORT_INFORMATION,
                 ctypes.byref(association), ctypes.sizeof(association))

        # Gate the inspector on stdin until the job owns it and all future children.
        with subprocess.Popen([sys.executable, "-B", "-", *sys.argv[1:]], stdin=subprocess.PIPE) as inspector:
            assign(job, int(inspector._handle))
            try:
                inspector.communicate(script)
            finally:
                terminate(job, 1)
                message = DWORD()
                key = ctypes.c_size_t()
                payload = ctypes.c_void_p()
                while message.value != JOB_OBJECT_MSG_ACTIVE_PROCESS_ZERO:
                    get_message(port, ctypes.byref(message), ctypes.byref(key),
                                ctypes.byref(payload), 0xFFFFFFFF)
            return inspector.returncode


if __name__ == "__main__":
    sys.exit(main())
