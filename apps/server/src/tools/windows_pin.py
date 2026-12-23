"""Moves new windows onto Harv's monitor (the user's report notes of 2026-11-19 and 2026-12-08).

Windows opens new windows on the main monitor, but Harv works on his own. windows_mcp_quiet.py uses
these helpers after an App launch or switch. The watch mode covers programs Harv starts any other way
(Start-Process, an ms-photos: link, shell:AppsFolder, explorer): windowsMcp.ts runs it right before
such a shell command. It lists the open windows, prints "ready", then for a few seconds moves every
new top-level window that opens on another monitor onto Harv's. Only new windows move, so a window
the user already had open never does, and Harv's own window never moves.

Usage: <venv>/Scripts/python.exe -I windows_pin.py watch <left> <top> <right> <bottom> [seconds]
"""

import ctypes
import json
import sys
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


def watch(region: tuple[int, int, int, int], seconds: float) -> list[str]:
    """Moves each window that opens within `seconds` onto `region` (once); returns their titles."""
    seen = handles()
    print("ready", flush=True)
    moved: list[str] = []
    end = time.monotonic() + seconds
    while time.monotonic() < end:
        time.sleep(0.25)
        try:
            fresh = [w for w in tops() if w[0] not in seen]
        except Exception:
            continue
        for hwnd, _, title in fresh:
            # A window counts once: if it is moved back by hand, it stays where the user put it.
            seen.add(hwnd)
            try:
                if move_onto(hwnd, region):
                    moved.append(title)
            except Exception:
                pass
    return moved


if __name__ == "__main__" and len(sys.argv) >= 6 and sys.argv[1] == "watch":
    box = tuple(int(v) for v in sys.argv[2:6])
    print(json.dumps({"moved": watch(box, float(sys.argv[6]) if len(sys.argv) > 6 else 15.0)}), flush=True)
