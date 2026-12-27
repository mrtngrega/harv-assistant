"""Runs one of Harv's own desktop scripts with admin rights, its input and output passed through (Windows).

Windows lets a normal program neither move nor click the window of a program that runs as administrator
(Disk Management, an installer). With Settings > "Administrator rights" on, windowsMcp.ts starts the desktop
server and the window mover through this file (the user's wish, 2026-12-27). There is no service and nothing
that stays: the elevated part lives as long as the chat's desktop server, talks only through two pipes that
this process makes (random names, first instance, this user and administrators only), and ends with it.
Windows' own admin prompt is never touched or answered here: where Windows is set to ask, the user is asked.
When it is declined, the script runs without admin rights, as before.

What Harv launches must not inherit the rights: `start_normal` starts a program as the normal user.

Usage: <venv>/Scripts/python.exe -I windows_admin.py <script.py> [args...]
"""

import base64
import contextlib
import ctypes
import io
import json
import os
import runpy
import subprocess
import sys
import threading
import time
import uuid
from ctypes import wintypes

START_WAIT = 30.0  # seconds the elevated part has to connect (Windows' prompt, where it asks, comes before)
KEEP_ENV = ("HARV_", "WINDOWS_MCP_", "ANONYMIZED_TELEMETRY")  # an elevated program gets a fresh environment


def is_admin() -> bool:
    return bool(ctypes.windll.shell32.IsUserAnAdmin())


def start_normal(command: str, cwd: str | None = None) -> int:
    """
    Starts a command line as the normal user, from an elevated process: with the rights of the desktop
    (explorer.exe), Microsoft's documented way. Returns the process id. OSError 740: the program itself
    wants admin rights.
    """
    kernel, user, advapi = ctypes.WinDLL("kernel32", use_last_error=True), ctypes.windll.user32, ctypes.WinDLL("advapi32", use_last_error=True)
    HANDLE = wintypes.HANDLE
    user.GetShellWindow.restype = wintypes.HWND
    kernel.OpenProcess.restype = HANDLE
    advapi.OpenProcessToken.argtypes = [HANDLE, wintypes.DWORD, ctypes.POINTER(HANDLE)]
    advapi.DuplicateTokenEx.argtypes = [HANDLE, wintypes.DWORD, ctypes.c_void_p, ctypes.c_int, ctypes.c_int, ctypes.POINTER(HANDLE)]
    kernel.CloseHandle.argtypes = [HANDLE]

    class StartupInfo(ctypes.Structure):
        _fields_ = [
            ("cb", wintypes.DWORD), ("lpReserved", wintypes.LPWSTR), ("lpDesktop", wintypes.LPWSTR), ("lpTitle", wintypes.LPWSTR),
            *[(n, wintypes.DWORD) for n in ("dwX", "dwY", "dwXSize", "dwYSize", "dwXCountChars", "dwYCountChars", "dwFillAttribute", "dwFlags")],
            ("wShowWindow", wintypes.WORD), ("cbReserved2", wintypes.WORD), ("lpReserved2", ctypes.c_void_p),
            ("hStdInput", HANDLE), ("hStdOutput", HANDLE), ("hStdError", HANDLE),
        ]

    class ProcessInfo(ctypes.Structure):
        _fields_ = [("hProcess", HANDLE), ("hThread", HANDLE), ("dwProcessId", wintypes.DWORD), ("dwThreadId", wintypes.DWORD)]

    def fail():
        code = ctypes.get_last_error()
        raise OSError(code, ctypes.FormatError(code))

    pid = wintypes.DWORD()
    user.GetWindowThreadProcessId(user.GetShellWindow(), ctypes.byref(pid))
    if not pid.value:
        raise OSError(0, "The Windows desktop isn't running.")
    shell = HANDLE(kernel.OpenProcess(0x0400, False, pid.value))  # PROCESS_QUERY_INFORMATION
    token, copy = HANDLE(), HANDLE()
    try:
        # DUPLICATE | QUERY | ASSIGN_PRIMARY, then + ADJUST_DEFAULT | ADJUST_SESSIONID
        if not shell.value or not advapi.OpenProcessToken(shell, 0x0002 | 0x0008 | 0x0001, ctypes.byref(token)):
            fail()
        if not advapi.DuplicateTokenEx(token, 0x0002 | 0x0008 | 0x0001 | 0x0080 | 0x0100, None, 2, 1, ctypes.byref(copy)):
            fail()
        si, pi = StartupInfo(), ProcessInfo()
        si.cb = ctypes.sizeof(si)
        advapi.CreateProcessWithTokenW.argtypes = [
            HANDLE, wintypes.DWORD, wintypes.LPCWSTR, wintypes.LPWSTR, wintypes.DWORD, ctypes.c_void_p, wintypes.LPCWSTR,
            ctypes.POINTER(StartupInfo), ctypes.POINTER(ProcessInfo),
        ]
        line = ctypes.create_unicode_buffer(command)
        if not advapi.CreateProcessWithTokenW(copy, 0, None, line, 0, None, cwd or os.path.expanduser("~"), ctypes.byref(si), ctypes.byref(pi)):
            fail()
        kernel.CloseHandle(pi.hThread)
        kernel.CloseHandle(pi.hProcess)
        return pi.dwProcessId
    finally:
        for h in (copy, token, shell):
            if h.value:
                kernel.CloseHandle(h)


def _run(script: str, args: list[str]) -> None:
    sys.argv = [script, *args]
    runpy.run_path(script, run_name="__main__")


# ── The elevated side ───────────────────────────────────────────────────────


def _inside(packed: str) -> None:
    job = json.loads(base64.urlsafe_b64decode(packed))
    os.environ.update(job["env"])

    def die_with(pid: int) -> None:
        kernel = ctypes.windll.kernel32
        kernel.OpenProcess.restype = wintypes.HANDLE
        parent = kernel.OpenProcess(0x00100000, False, pid)  # SYNCHRONIZE
        if parent:
            kernel.WaitForSingleObject(wintypes.HANDLE(parent), 0xFFFFFFFF)
        os._exit(0)

    threading.Thread(target=die_with, args=(job["parent"],), daemon=True).start()
    # Two pipes: reading and writing one at the same time would block each other.
    sys.stdin = io.TextIOWrapper(io.BufferedReader(open(job["stdin"], "rb", buffering=0)), encoding="utf-8")
    sys.stdout = io.TextIOWrapper(io.BufferedWriter(open(job["stdout"], "wb", buffering=0)), encoding="utf-8", newline="\n", write_through=True)
    sys.stderr = open(os.devnull, "w", encoding="utf-8")
    code = 0
    try:
        _run(job["script"], job["args"])
    except SystemExit as e:
        code = e.code if isinstance(e.code, int) else 0
    finally:
        with contextlib.suppress(Exception):
            sys.stdout.flush()
        os._exit(code)


# ── The normal side: Harv starts this one ───────────────────────────────────


def _pipe(name: str, access: int):
    import win32pipe
    import win32security

    me = win32security.GetTokenInformation(
        win32security.OpenProcessToken(ctypes.windll.kernel32.GetCurrentProcess(), 0x0008), win32security.TokenUser
    )[0]
    sid = win32security.ConvertSidToStringSid(me)
    attributes = win32security.SECURITY_ATTRIBUTES()
    attributes.SECURITY_DESCRIPTOR = win32security.ConvertStringSecurityDescriptorToSecurityDescriptor(f"D:P(A;;GA;;;{sid})(A;;GA;;;BA)", 1)
    # FIRST_PIPE_INSTANCE: nobody else holds this name; REJECT_REMOTE_CLIENTS: this computer only.
    return win32pipe.CreateNamedPipe(name, access | 0x00080000, 0x00000008, 1, 1 << 16, 1 << 16, 0, attributes)


def _outside(script: str, args: list[str]) -> int | None:
    """Starts the elevated side and passes everything through; None when it couldn't start (nothing was read yet)."""
    import win32event
    import win32file
    import win32pipe
    import win32process
    from win32com.shell import shell as win32shell

    name = rf"\\.\pipe\harv-admin-{uuid.uuid4().hex}"
    to_child, from_child = _pipe(name + "-in", 0x00000002), _pipe(name + "-out", 0x00000001)
    job = {
        "script": script,
        "args": args,
        "parent": os.getpid(),
        "stdin": name + "-in",
        "stdout": name + "-out",
        "env": {k: v for k, v in os.environ.items() if k.startswith(KEEP_ENV)},
    }
    packed = base64.urlsafe_b64encode(json.dumps(job).encode()).decode()
    pythonw = os.path.join(os.path.dirname(sys.executable), "pythonw.exe")
    try:
        started = win32shell.ShellExecuteEx(
            fMask=0x00000040 | 0x00000400,  # NOCLOSEPROCESS | FLAG_NO_UI
            lpVerb="runas",
            lpFile=pythonw,
            lpParameters=subprocess.list2cmdline(["-I", os.path.abspath(__file__), "--inside", packed]),
            nShow=0,
        )
    except Exception:
        return None  # declined
    child = started["hProcess"]
    ready = threading.Semaphore(0)

    def connect(pipe) -> None:
        with contextlib.suppress(Exception):
            win32pipe.ConnectNamedPipe(pipe, None)
        ready.release()

    for pipe in (to_child, from_child):
        threading.Thread(target=connect, args=(pipe,), daemon=True).start()
    end = time.monotonic() + START_WAIT
    got = 0
    while got < 2:
        if ready.acquire(timeout=0.2):
            got += 1
        elif time.monotonic() > end or win32event.WaitForSingleObject(child, 0) == 0:
            return None

    def pass_in() -> None:
        source = sys.stdin.buffer.raw
        with contextlib.suppress(Exception):
            while data := source.read(1 << 16):
                win32file.WriteFile(to_child, data)
        # Harv closed it: the server reads the end and leaves.
        with contextlib.suppress(Exception):
            win32file.CloseHandle(to_child)

    threading.Thread(target=pass_in, daemon=True).start()
    out = sys.stdout.buffer.raw
    with contextlib.suppress(Exception):
        while True:
            data = win32file.ReadFile(from_child, 1 << 16)[1]
            while data:
                data = data[out.write(data) :]
    win32event.WaitForSingleObject(child, 3000)
    code = win32process.GetExitCodeProcess(child)
    return 0 if code == 259 else code


if __name__ == "__main__":
    if sys.argv[1] == "--inside":
        _inside(sys.argv[2])
    target, rest = os.path.abspath(sys.argv[1]), sys.argv[2:]
    result = None if is_admin() else _outside(target, rest)
    if result is None:
        _run(target, rest)
        result = 0
    sys.stdout.flush()
    os._exit(result)
