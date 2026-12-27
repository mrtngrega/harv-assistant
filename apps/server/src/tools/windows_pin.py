"""Moves new windows onto Harv's monitor (the user's report notes of 2026-11-19 and 2026-12-08).

Windows opens new windows on the main monitor, but Harv works on his own. windows_mcp_quiet.py uses
these helpers after an App launch or switch. The watch mode covers programs Harv starts any other way
(Start-Process, an ms-photos: link, shell:AppsFolder, explorer): windowsMcp.ts runs it right before
such a shell command. It lists the open windows, prints "ready", then for a few seconds moves every
new top-level window that opens on another monitor onto Harv's, and for a minute the later ones of the
same programs (a splash screen first, the real window after it). Harv's own window never moves.
`Keeper` does the same inside Windows-MCP for what Harv launches or opens with a click there (the
user, 2026-12-27: every app Harv opens or needs goes to his monitor at once).

Usage: <venv>/Scripts/python.exe -I windows_pin.py watch <left> <top> <right> <bottom> [seconds]
"""

import ctypes
import json
import sys
import threading
import time

import win32api
import win32con
import win32gui
import win32process

OWN = {"harv.exe", "harv"}  # Harv's own window is never moved


def is_own(hwnd: int) -> bool:
    try:
        _, pid = win32process.GetWindowThreadProcessId(hwnd)
        from psutil import Process

        return Process(pid).name().lower() in OWN
    except Exception:
        return False


def move_onto(hwnd: int, region: tuple[int, int, int, int]) -> bool:
    """Moves a top-level window onto the monitor `region`; False when it was already there or can't be."""
    if not hwnd or not win32gui.IsWindow(hwnd) or not win32gui.IsWindowVisible(hwnd) or is_own(hwnd):
        return False
    hwnd = win32gui.GetAncestor(hwnd, 2) or hwnd  # GA_ROOT
    left, top, right, bottom = region
    x0, y0, x1, y1 = win32gui.GetWindowRect(hwnd)
    cx, cy = (x0 + x1) // 2, (y0 + y1) // 2
    if left <= cx < right and top <= cy < bottom:
        return False
    try:
        work = win32api.GetMonitorInfo(win32api.MonitorFromPoint(((left + right) // 2, (top + bottom) // 2)))["Work"]
    except Exception:
        work = region
    wl, wt, wr, wb = work
    maximized = bool(ctypes.windll.user32.IsZoomed(hwnd))
    if maximized or win32gui.IsIconic(hwnd):
        win32gui.ShowWindow(hwnd, win32con.SW_RESTORE)
        x0, y0, x1, y1 = win32gui.GetWindowRect(hwnd)
    w, h = min(x1 - x0, wr - wl), min(y1 - y0, wb - wt)
    x, y = wl + (wr - wl - w) // 2, wt + (wb - wt - h) // 2
    flags = win32con.SWP_NOZORDER | win32con.SWP_NOACTIVATE
    win32gui.SetWindowPos(hwnd, 0, x, y, w, h, flags)
    if maximized:
        win32gui.ShowWindow(hwnd, win32con.SW_MAXIMIZE)
    return True


def tops() -> list[tuple[int, int, str]]:
    """Visible, titled top-level windows (no owned dialogs): (hwnd, pid, title)."""
    found: list[tuple[int, int, str]] = []

    def each(hwnd, _):
        if win32gui.IsWindowVisible(hwnd) and not win32gui.GetWindow(hwnd, win32con.GW_OWNER):
            title = win32gui.GetWindowText(hwnd)
            if title:
                found.append((hwnd, win32process.GetWindowThreadProcessId(hwnd)[1], title))
        return True

    win32gui.EnumWindows(each, None)
    return found


def handles() -> set[int]:
    try:
        return {w[0] for w in tops()}
    except Exception:
        return set()


def exe_of(pid: int) -> str:
    try:
        from psutil import Process

        return Process(pid).name().lower()
    except Exception:
        return ""


# Windows' own pop-ups (a notification, the Start menu, Alt+Tab): titled and on top, but no program's window.
POPUPS = {"Windows.UI.Core.CoreWindow", "XamlExplorerHostIslandWindow", "Shell_TrayWnd", "Shell_SecondaryTrayWnd", "ForegroundStaging"}


def is_popup(hwnd: int) -> bool:
    try:
        style = win32gui.GetWindowLong(hwnd, win32con.GWL_EXSTYLE)
        return bool(style & (win32con.WS_EX_TOOLWINDOW | win32con.WS_EX_NOACTIVATE)) or win32gui.GetClassName(hwnd) in POPUPS
    except Exception:
        return True


# Programs every window of which says nothing about who opened it: a later one isn't Harv's by its program alone.
SHARED = {"explorer.exe", "applicationframehost.exe", "cmd.exe", "powershell.exe", "conhost.exe", "windowsterminal.exe", ""}
LATER = 60.0  # seconds the later windows of a program Harv opened still go to his monitor
SETTLE = 3.0  # seconds a moved window may put itself back where it remembers being, and is moved again


class Pinner:
    """New windows, moved onto `region` the moment they show. `step` is one look; the callers loop."""

    def __init__(self, region: tuple[int, int, int, int], seen: set[int] | None = None):
        self.region = region
        self.seen = handles() if seen is None else set(seen)
        self.exes: set[str] = set()  # programs Harv opened
        self.settling: dict[int, tuple[float, int]] = {}  # window -> (until, moves left)
        self.moved: list[str] = []
        self.refused: list[str] = []

    def take(self, hwnd: int, title: str = "") -> bool:
        """Moves one window and keeps an eye on it for a moment."""
        self.seen.add(hwnd)
        try:
            done = move_onto(hwnd, self.region)
        except Exception:
            self.refused.append(title)  # a program running as administrator: Windows lets nobody else move it
            return False
        self.settling[hwnd] = (time.monotonic() + SETTLE, 2)
        if done:
            self.moved.append(title)
        return done

    def step(self, any_new: bool) -> None:
        """`any_new`: every new window is Harv's; else only those of the programs he opened."""
        now = time.monotonic()
        for hwnd, (until, left) in list(self.settling.items()):
            if now > until or left <= 0:
                del self.settling[hwnd]
                continue
            # Dragged by the user (the button is down): it stays where they put it.
            if ctypes.windll.user32.GetAsyncKeyState(win32con.VK_LBUTTON) & 0x8000:
                del self.settling[hwnd]
                continue
            try:
                if move_onto(hwnd, self.region):
                    self.settling[hwnd] = (until, left - 1)
            except Exception:
                del self.settling[hwnd]
        try:
            fresh = [w for w in tops() if w[0] not in self.seen]
        except Exception:
            return
        for hwnd, pid, title in fresh:
            exe = exe_of(pid)
            if is_popup(hwnd) or (not any_new and exe not in self.exes):
                self.seen.add(hwnd)  # a notification, or the user's own
                continue
            if exe not in SHARED:
                self.exes.add(exe)
            self.take(hwnd, title)


class Keeper:
    """The Pinner on a thread of its own, for what Harv does through Windows-MCP."""

    CLICKED = 5.0  # seconds after a click or key of Harv's in which a new window is his doing

    def __init__(self, user_input=lambda: 0.0):
        self._lock = threading.RLock()
        self._pin: Pinner | None = None
        self._until = 0.0
        self._act = 0.0
        self._user_input = user_input  # time.monotonic() of the user's last own click or key
        self._running = False

    def act(self, region: tuple[int, int, int, int] | None) -> None:
        """Harv is about to act: windows that open from it go to his monitor. None: leave them be."""
        with self._lock:
            now = time.monotonic()
            if region is None:
                self._pin, self._until = None, 0.0
                return
            if self._pin is None or self._pin.region != region or now > self._until:
                old = self._pin.exes if self._pin and self._pin.region == region and now < self._until else set()
                self._pin = Pinner(region)
                self._pin.exes |= old
            self._act = now
            self._until = max(self._until, now + self.CLICKED)
            self._start()

    def opened(self, hwnd: int) -> bool:
        """The window Harv launched or switched to: moved now, its program's later windows for a minute."""
        with self._lock:
            if self._pin is None or not hwnd or is_own(hwnd):
                return False
            exe = exe_of(win32process.GetWindowThreadProcessId(hwnd)[1])
            if exe not in SHARED:
                self._pin.exes.add(exe)
            self._until = time.monotonic() + LATER
            title = win32gui.GetWindowText(hwnd)
            already = title in self._pin.moved
            return self._pin.take(hwnd, title) or already

    def refused(self, title: str) -> bool:
        with self._lock:
            return self._pin is not None and title in self._pin.refused

    def _start(self) -> None:
        if not self._running:
            self._running = True
            threading.Thread(target=self._loop, daemon=True).start()

    def _loop(self) -> None:
        while True:
            with self._lock:
                now = time.monotonic()
                if self._pin is None or now > self._until:
                    self._running = False
                    return
                # The user clicking or typing since then may have opened it themself.
                mine = now - self._act < self.CLICKED and self._user_input() <= self._act
                before = len(self._pin.moved)
                self._pin.step(any_new=mine)
                if len(self._pin.moved) > before:
                    self._until = max(self._until, now + LATER)
            time.sleep(0.05 if now - self._act < 10 else 0.25)


def watch(region: tuple[int, int, int, int], seconds: float, later: float = LATER) -> dict[str, list[str]]:
    """Moves each window that opens within `seconds` onto `region`, and later ones of the same programs."""
    pin = Pinner(region)
    print("ready", flush=True)
    start = time.monotonic()
    while True:
        age = time.monotonic() - start
        if age >= max(seconds, later if pin.exes else 0):
            return {"moved": pin.moved, "refused": pin.refused}
        pin.step(any_new=age < seconds)
        time.sleep(0.05 if age < 10 else 0.25)


if __name__ == "__main__" and len(sys.argv) >= 6 and sys.argv[1] == "watch":
    box = tuple(int(v) for v in sys.argv[2:6])
    print(json.dumps(watch(box, float(sys.argv[6]) if len(sys.argv) > 6 else 15.0)), flush=True)
