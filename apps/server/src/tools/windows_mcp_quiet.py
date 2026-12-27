"""Starts Windows-MCP (0.8.8, reviewed) without its own on-screen indicator.

Windows-MCP draws a blue glow around the screen and its own notice pill while it uses the mouse and
keyboard. Harv shows its own pill instead (apps/desktop/src-tauri/src/pill.rs), so two indicators
said the same thing (the user's wish, 2026-11-06: only Harv's). 0.8.8 has no switch for it, and its
control logic waits for the indicator, so this swaps the indicator module for one that draws
nothing and always reports itself shown. It still refuses to act while the user uses the mouse or
keyboard (USER_CONTROL), except for the input that was them talking to Harv (see below), stops when
they move (CONTROL_PREEMPTED), and Ctrl+Alt+Shift+Backspace still takes control back. Its
screenshot flash is off by its own switch (WINDOWS_MCP_DISABLE_FLASH, set by windowsMcp.ts).

Usage (windowsMcp.ts): <venv>/Scripts/python.exe -I windows_mcp_quiet.py serve --transport stdio
"""

import contextlib
import sys

from windows_mcp.desktop import control_overlay as indicator

# Same names and signatures as windows_mcp/desktop/control_overlay.py in 0.8.8; a version bump
# needs a new review of that module before this runs on it.
indicator.start = lambda: None
indicator.stop = lambda: None
indicator.set_active = lambda active, *, generation=None: True
indicator.set_pending = lambda pending, *, generation=None: True
indicator.is_healthy = lambda: True
indicator.suspend_for_capture = contextlib.nullcontext

# The user's own message or Approve click in Harv's window is them talking to Harv, not taking the
# desktop back, yet Windows-MCP waits 10 s after any physical input (USER_CONTROL). Harv writes when
# it last heard from the user (HARV_DESKTOP_GRANT, {"at": epoch ms}); input up to then, and while they
# wait for Harv to start (WAITING), is forgiven once a tool starts. Input after that still counts, and
# the takeover check while Harv acts (CONTROL_PREEMPTED) is untouched. 1.5 s was too short: moving
# the mouse 2 s after sending made the first action wait 10 s (2026-11-10, a live test).
import json  # noqa: E402
import os  # noqa: E402
import time  # noqa: E402

from windows_mcp.desktop.control import ControlCoordinator  # noqa: E402

GRANT = os.environ.get("HARV_DESKTOP_GRANT", "")
WAITING = 15.0  # seconds after the message or Approve: the user waiting for Harv, not using the desktop
FRESH = 300  # an older grant is ignored
QUIET = 10.0  # Windows-MCP's idle wait (control.py)


def _grant_mono() -> float | None:
    """The grant as a time.monotonic() moment, or None."""
    try:
        with open(GRANT, encoding="utf-8") as f:
            at = float(json.load(f)["at"]) / 1000
    except (OSError, ValueError, KeyError, TypeError):
        return None
    age = time.time() - at
    if age < 0 or age > FRESH:
        return None
    return time.monotonic() - age + WAITING


def _forgive(self: ControlCoordinator) -> None:
    bound = _grant_mono() if GRANT else None
    if bound is None:
        return
    with self._lock:
        if self._pressed or self._mouse_down or self._fast_takeover or self._fast_pending or self._emergency:
            return
        last = max(self._last_user, self._last_physical_event)
        if last <= 0 or last > bound:
            return
        # Push the forgiven input back past the idle wait: the next tick sees the user as idle.
        old = time.monotonic() - QUIET - 0.01
        self._last_user = min(self._last_user, old)
        self._last_physical_event = min(self._last_physical_event, old)


_begin_call = ControlCoordinator.begin_call


def begin_call(self: ControlCoordinator, name: str) -> int:
    _forgive(self)
    token = _begin_call(self, name)
    _acting(self)
    return token


ControlCoordinator.begin_call = begin_call

# Windows opens new windows on the main monitor, but Harv works on his own (Settings › Works on). Every
# window he opens or needs goes there at once (the user's report note of 2026-11-19, and again on
# 2026-12-27: "sometimes he doesn't"): the one an App launch or switch opened or brought up, also when
# the app was already running, the later windows of that program (splash screen first), and any window
# that opens right after a click or key of his. Same size if it fits, centred, maximized again if it
# was. The gate writes the monitor to HARV_DESKTOP_PIN right before each acting call ({"at", "region"};
# no region = leave it, e.g. the message named another monitor). App's resize mode is Harv placing a
# window himself.
import os.path  # noqa: E402
import re  # noqa: E402

import win32gui  # noqa: E402

from windows_mcp.desktop.service import Desktop  # noqa: E402
from windows_mcp.tools import app as app_module  # noqa: E402

# The moving itself is shared with the watcher for shell launches (windows_pin.py, next to this file;
# -I leaves this folder off the import path).
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from windows_admin import is_admin, start_normal  # noqa: E402
from windows_pin import Keeper  # noqa: E402
from windows_pin import exe_of as _exe_of  # noqa: E402
from windows_pin import handles as _handles  # noqa: E402
from windows_pin import is_own as _is_own  # noqa: E402
from windows_pin import tops as _tops  # noqa: E402

# With admin rights (windows_admin.py) this server reaches every window, but what it launches must not run
# with them: programs start as the normal user, except the ones that ask for admin rights themselves.
ADMIN = is_admin()
NEEDS_ADMIN = 740  # ERROR_ELEVATION_REQUIRED

PIN = os.environ.get("HARV_DESKTOP_PIN", "")
PIN_FRESH = 120  # seconds: the gate writes it just before the call
WINDOW_WAIT = 10.0  # seconds a launched program may take to show its window


def _pin_region() -> tuple[int, int, int, int] | None:
    if not PIN:
        return None
    try:
        with open(PIN, encoding="utf-8") as f:
            pin = json.load(f)
        if time.time() - float(pin["at"]) / 1000 > PIN_FRESH:
            return None
        left, top, right, bottom = (int(v) for v in pin["region"])
    except (OSError, ValueError, KeyError, TypeError):
        return None
    return left, top, right, bottom


def _tree(pid: int) -> set[int]:
    """The program and everything it started (a launcher often hands the window to a child)."""
    from psutil import NoSuchProcess, Process

    try:
        return {pid, *(c.pid for c in Process(pid).children(recursive=True))}
    except (NoSuchProcess, ValueError):
        return set()


_control: ControlCoordinator | None = None
_keeper = Keeper(lambda: _control._last_physical_event if _control else 0.0)


def _acting(control: ControlCoordinator) -> None:
    """A desktop tool of Harv's starts: from now, windows that open from it go to his monitor."""
    global _control
    _control = control
    with contextlib.suppress(Exception):
        _keeper.act(_pin_region())


FRONT_WAIT = 3.0  # seconds a launch looks for its window only to bring it to the front (one monitor)


ALREADY = 1.0  # seconds a launch may take to show a new window before an open one of the same app counts


def _open_window(tests, front_before: int) -> int:
    """The app was already running: its window that came to the front, else its topmost one."""
    windows = [w for w in _tops() if not _is_own(w[0])]
    front = win32gui.GetForegroundWindow()
    if front != front_before:
        windows.sort(key=lambda w: w[0] != front)
    for test in tests:
        hit = next((w[0] for w in windows if test(w)), 0)
        if hit:
            return hit
    return 0


def _launched(before: set[int], pid: int = 0, exe: str = "", name: str = "", wait: float | None = None, front: int = 0) -> int:
    """
    Waits for the window a launch opened and returns it (0 when none showed). A window that is new
    since the launch comes first: one of the program's own process tree, else one of the same program
    (Windows 11's Notepad hands over to another process), else one with the app's name in its title.
    None after a second: the app was already running and only came to the front, so its open window is
    the one. The wait ends early when the program is gone and nothing showed in 3 s (a command-line
    program).
    """
    exe = os.path.basename(exe or "").lower()
    want = re.sub(r"\s+", " ", name or "").strip().lower()
    stem = re.sub(r"[^a-z0-9]", "", want)
    start = time.monotonic()
    while True:
        pids = _tree(pid) if pid else set()
        fresh = [w for w in _tops() if w[0] not in before and not _is_own(w[0])]
        for test in (
            lambda w: w[1] in pids,
            lambda w: bool(exe) and _exe_of(w[1]) == exe,
            lambda w: bool(want) and want in w[2].lower(),
        ):
            hit = next((w[0] for w in fresh if test(w)), 0)
            if hit:
                return hit
        waited = time.monotonic() - start
        if waited >= ALREADY:
            hit = _open_window(
                (
                    lambda w: w[1] in pids,
                    lambda w: bool(exe) and _exe_of(w[1]) == exe,
                    lambda w: bool(stem) and re.sub(r"[^a-z0-9]", "", _exe_of(w[1]).removesuffix(".exe")) == stem,
                    # A title: the name at its end, as programs write it ("notes.txt - Notepad"), or all of it.
                    lambda w: bool(want) and re.search(rf"(^|\W){re.escape(want)}$", w[2].strip().lower()) is not None,
                ),
                front,
            )
            if hit:
                return hit
        if waited >= (WINDOW_WAIT if wait is None else wait) or (waited >= 3.0 and not pids):
            return 0
        time.sleep(0.25)


MOVED = " Its window was moved onto your monitor (Harv's), since Windows opens windows on the main one."


REFUSED = " Its window could not be moved onto your monitor: it runs as administrator, and Windows lets you neither move nor click such a window. Only the user can work in it."


def _pin(hwnd_of) -> bool:
    if _pin_region() is None:
        return False
    try:
        return _keeper.opened(hwnd_of())
    except Exception:
        return False  # never fail the App call over the move


def _was_refused(hwnd: int) -> bool:
    with contextlib.suppress(Exception):
        return bool(hwnd) and _pin_region() is not None and _keeper.refused(win32gui.GetWindowText(hwnd))
    return False


# An App switch moves the window before it brings it to the front, so it never shows on the user's monitor,
# and it is the window that was asked for even when Windows refuses the front (the front one was moved before).
_find_window = Desktop._find_window_by_name


def _find_window_by_name(self: Desktop, name: str):
    window, error = _find_window(self, name)
    if window is not None and getattr(self, "_harv_switching", False):
        self._harv_moved = _pin(lambda: window.handle)
        self._harv_hwnd = window.handle
    return window, error


Desktop._find_window_by_name = _find_window_by_name


_launch_app = Desktop.launch_app
_app = Desktop.app

# Speed (2026-12-13): every App launch read the Start menu twice (Harv's name check below, then
# Windows-MCP's own launch), 1.5 s each through two PowerShells, then checked the app id with a third
# and started it with a fourth: ~3.7 s before the program even began. The list is kept for a few
# minutes (a name that isn't in it reads it again once, so a just-installed app is found), an id that
# came from the list is known to exist, and a Store app starts straight from the shell, no PowerShell.
APPS_FRESH = 300.0
_apps_cache: tuple[float, dict[str, str]] | None = None
_read_apps = Desktop.get_apps_from_start_menu


def get_apps_from_start_menu(self: Desktop, fresh: bool = False) -> dict[str, str]:
    global _apps_cache
    if not fresh and _apps_cache and time.monotonic() - _apps_cache[0] < APPS_FRESH:
        return _apps_cache[1]
    apps = _read_apps(self)
    if apps:
        _apps_cache = (time.monotonic(), apps)
    return apps


def _check_app_exists(self: Desktop, app_id: str) -> bool:
    return bool(_apps_cache and app_id in _apps_cache[1].values()) or _check_exists(self, app_id)


_check_exists = Desktop._check_app_exists
Desktop.get_apps_from_start_menu = get_apps_from_start_menu
Desktop._check_app_exists = _check_app_exists


def _warm_apps() -> None:
    """Reads the list on the side at start, so the first App launch doesn't wait for it."""
    with contextlib.suppress(Exception):
        get_apps_from_start_menu(Desktop.__new__(Desktop))


if __name__ == "__main__":
    import threading

    threading.Thread(target=_warm_apps, daemon=True).start()


def _start_store_app(appid: str) -> tuple[str, int, int]:
    """A Store app (an AUMID, no path) straight from the shell, like a Start menu click."""
    try:
        if ADMIN:
            start_normal(f'explorer.exe "shell:AppsFolder\\{appid}"')
        else:
            os.startfile(f"shell:AppsFolder\\{appid}")
    except OSError as e:
        return (f"Couldn't start {appid}: {e}", 1, 0)
    return ("", 0, 0)


# Windows-MCP picks the closest Start menu name by a loose score (70 of 100), so "Photos" opened an
# editor called PhotoCraft while Microsoft Photos wasn't in the Start list at all (2026-12-08). Here a
# name launches only on an exact match or one that holds it as whole words ("word" -> "microsoft
# word"); else an installed Store app of that name (Microsoft.Windows.Photos); else nothing, with the
# closest names, so Harv picks the right one himself.
def _store_app(name: str) -> str | None:
    """The app id (AUMID) of the installed Store app named `name`, or None."""
    word = re.sub(r"[^A-Za-z0-9]", "", name)
    if not word:
        return None
    script = (
        f"$p = Get-AppxPackage | Where-Object {{ -not $_.IsFramework -and $_.Name -match '(^|\\.){word}$' }} | Select-Object -First 1; "
        "if ($p) { $id = @((Get-AppxPackageManifest $p).Package.Applications.Application)[0].Id; "
        "if ($id) { $p.PackageFamilyName + '!' + $id } }"
    )
    try:
        import subprocess

        out = subprocess.run(
            ["powershell", "-NoProfile", "-NonInteractive", "-Command", script],
            capture_output=True,
            text=True,
            timeout=20,
            creationflags=0x08000000,  # CREATE_NO_WINDOW
        ).stdout.strip()
    except Exception:
        return None
    return out.splitlines()[-1].strip() if out else None


def launch_app(self: Desktop, name: str):
    response, status, pid = _start_app(self, name)
    self._harv_started = status == 0
    return response, status, pid


def _start_app(self: Desktop, name: str):
    self._harv_pid = 0
    key = re.sub(r"\s+", " ", name or "").strip().lower()
    apps = self.get_apps_from_start_menu()
    if key not in apps and not any(re.search(rf"(^|\W){re.escape(key)}(\W|$)", a) for a in apps):
        apps = self.get_apps_from_start_menu(fresh=True)  # installed since the list was read?
    if key not in apps:
        holds = sorted((a for a in apps if re.search(rf"(^|\W){re.escape(key)}(\W|$)", a)), key=len)
        if holds:
            key = holds[0]
        else:
            aumid = _store_app(name)
            if aumid:
                said, status, _ = _start_store_app(aumid)
                return (said, status, 0) if status else (f"Launched the Store app {aumid}.", 0, 0)
            from rapidfuzz import process

            near = [m[0] for m in process.extract(key, list(apps), limit=3)]
            return (
                f'"{name}" is not in the Start menu (closest: {", ".join(near)}). Launch one of those by its exact name, or start the program another way.',
                1,
                0,
            )
    appid = apps.get(key, "")
    if appid and not os.path.exists(appid) and "\\" not in appid:
        response, status, pid = _start_store_app(appid)
    elif ADMIN:
        from windows_mcp.desktop.utils import resolve_known_folder_guid_path

        exe = resolve_known_folder_guid_path(appid)
        try:
            if not exe.lower().endswith(".exe"):
                raise OSError(NEEDS_ADMIN, "not a program itself")
            response, status, pid = "", 0, start_normal(f'"{exe}"', os.path.dirname(exe))
        except OSError:
            # A console (.msc), or a program that wants admin rights: the way the Start menu opens it.
            response, status, pid = _start_store_app(appid)
    else:
        response, status, pid = _launch_app(self, key)
    self._harv_pid = pid
    return response, status, pid


def app(self: Desktop, mode, name=None, loc=None, size=None):
    self._harv_pid = 0
    self._harv_moved, self._harv_hwnd, self._harv_started = False, 0, False
    before = _handles() if mode == "launch" else set()
    front = win32gui.GetForegroundWindow()
    self._harv_switching = mode == "switch"
    try:
        result = _app(self, mode, name, loc, size)
    finally:
        self._harv_switching = False
    hwnd = 0
    if mode == "switch":
        moved, hwnd = self._harv_moved, self._harv_hwnd
    elif mode == "launch" and self._harv_started:
        pid = getattr(self, "_harv_pid", 0)
        # One look for the new window (Windows-MCP already waited for it): moved onto Harv's monitor,
        # then brought to the front. A program started from this background server stays behind the
        # window in front (the speed round, 2026-12-13: Calculator opened behind Harv's own window,
        # and Harv spent a step on App switch); the app lets this server raise it (pill.rs).
        hwnd = _launched(before, pid=pid, name=name, wait=None if _pin_region() else FRONT_WAIT, front=front)
        moved = bool(hwnd) and _pin(lambda: hwnd)
        if hwnd:
            with contextlib.suppress(Exception):
                self.bring_window_to_top(hwnd)
    else:
        moved = False
    if not isinstance(result, str):
        return result
    return f"{result}{MOVED}" if moved else f"{result}{REFUSED}" if _was_refused(hwnd) else result


Desktop.launch_app = launch_app
Desktop.app = app

_launch_executable = app_module._launch_executable


def _start_executable(executable, args, cwd):
    if ADMIN:
        import subprocess

        path, folder, argv = app_module._resolve_executable(executable), app_module._resolve_cwd(cwd), app_module._as_args(args)
        try:
            pid = start_normal(subprocess.list2cmdline([str(path), *argv]), str(folder) if folder else None)
            return json.dumps({"pid": pid, "executable": str(path), "args": argv, "cwd": str(folder) if folder else None}, indent=2)
        except OSError as e:
            if e.errno != NEEDS_ADMIN:
                raise
    return _launch_executable(executable, args, cwd)


def launch_executable(executable, args, cwd):
    before, front = _handles(), win32gui.GetForegroundWindow()
    out = _start_executable(executable, args, cwd)
    try:
        info = json.loads(out)
        pid = int(info["pid"])
    except (ValueError, KeyError, TypeError):
        return out
    if _pin(lambda: _launched(before, pid=pid, exe=str(info.get("executable", "")), front=front)):
        info["moved"] = "onto your monitor (Harv's)"
        return json.dumps(info, indent=2)
    return out


app_module._launch_executable = launch_executable


from windows_mcp.__main__ import main  # noqa: E402  (after the swap, so it uses it)

sys.exit(main())
