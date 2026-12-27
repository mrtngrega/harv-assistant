"""Do the windows Harv opens go to his monitor? Checked with small real windows on this PC (two monitors, no model call).

They show for a few seconds each and take no focus from full-screen programs. Run it with Windows-MCP's Python:
  ~/.harv/windows-mcp/venv/Scripts/python.exe scripts/ui-check/windows-pin.py [--mcp]
--mcp also launches and switches to Calculator through the real desktop server, the way a chat does.
"""

import json
import os
import subprocess
import sys
import tempfile
import time

TOOLS = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..", "apps", "server", "src", "tools")
sys.path.insert(0, TOOLS)
import win32gui  # noqa: E402
from windows_pin import Keeper, tops  # noqa: E402

# The way Harv reads them (and it sets this process's DPI awareness the same way the server has it).
monitors = json.loads(subprocess.run([sys.executable, "-I", os.path.join(TOOLS, "windows_displays.py")], capture_output=True, text=True).stdout)
if len(monitors) < 2:
    sys.exit("One monitor: nothing to check.")
import ctypes  # noqa: E402

ctypes.windll.shcore.SetProcessDpiAwareness(2)
main = next(m for m in monitors if m["primary"])
own = min(monitors, key=lambda m: ((m["right"] - m["left"]) * (m["bottom"] - m["top"]), m["primary"]))
region = (own["left"], own["top"], own["right"], own["bottom"])
X, Y = main["left"] + 300, main["top"] + 300

APP = """
import sys, tkinter as tk
kind, title, x, y = sys.argv[1], sys.argv[2], sys.argv[3], sys.argv[4]
r = tk.Tk(); r.title(title); r.geometry(f"300x120+{x}+{y}")
if kind == "splash":
    def real():
        t = tk.Toplevel(r); t.title(title + " main"); t.geometry(f"400x200+{x}+{y}"); r.after(100, r.withdraw)
    r.after(7000, real)
if kind == "jumpy":
    r.after(500, lambda: r.geometry(f"300x120+{x}+{y}"))
r.after(12000, r.destroy); r.mainloop()
"""
app = os.path.join(tempfile.mkdtemp(prefix="harv-pin-"), "pin_app.py")
with open(app, "w", encoding="utf-8") as f:
    f.write(APP)


def start(kind: str, title: str, python: str = sys.executable) -> subprocess.Popen:
    return subprocess.Popen([python, app, kind, title, str(X), str(Y)])


def find(title: str) -> int:
    return next((w[0] for w in tops() if w[2] == title), 0)


def wait(title: str, seconds: float = 6) -> int:
    end = time.monotonic() + seconds
    while time.monotonic() < end:
        if find(title):
            return find(title)
        time.sleep(0.02)
    return 0


def on_own(title: str) -> bool:
    x0, y0, x1, y1 = win32gui.GetWindowRect(find(title))
    return region[0] <= (x0 + x1) // 2 < region[2] and region[1] <= (y0 + y1) // 2 < region[3]


bad = 0


def check(what: str, ok: bool) -> None:
    global bad
    bad += not ok
    print("ok  " if ok else "BAD ", what, flush=True)


keeper = Keeper()
start("plain", "pin already open")
wait("pin already open")
time.sleep(0.3)
check("a window that was open before Harv acts stays", not on_own("pin already open"))

keeper.act(region)
start("splash", "pin splash")
start("jumpy", "pin jumpy")
shown = wait("pin splash")
t = time.monotonic()
while not on_own("pin splash") and time.monotonic() - t < 3:
    time.sleep(0.01)
check(f"a new window moves at once ({(time.monotonic() - t) * 1000:.0f} ms)", on_own("pin splash"))
time.sleep(2.0)
check("a window that jumps back to its old place is moved again", on_own("pin jumpy"))
check("the open one still stays", not on_own("pin already open"))
keeper.opened(find("pin already open"))
check("an app that was already open moves when Harv needs it", on_own("pin already open"))
check("the real window after a splash screen moves too, 7 s later", bool(wait("pin splash main", 9)) and (time.sleep(0.4) or on_own("pin splash main")))

keeper.act(None)
start("plain", "pin left alone")
wait("pin left alone")
time.sleep(0.6)
check("the user named another monitor: nothing moves", not on_own("pin left alone"))

if "--mcp" in sys.argv:
    home = os.path.join(os.path.expanduser("~"), ".harv", "windows-mcp")
    env = {
        **os.environ,
        "ANONYMIZED_TELEMETRY": "false",
        "WINDOWS_MCP_TOOLS": "App",
        "WINDOWS_MCP_DISABLE_FLASH": "1",
        "HARV_DESKTOP_GRANT": os.path.join(tempfile.gettempdir(), "harv-pin-grant.json"),
        "HARV_DESKTOP_PIN": os.path.join(tempfile.gettempdir(), "harv-pin-pin.json"),
    }
    server = subprocess.Popen(
        [sys.executable, "-I", os.path.join(TOOLS, "windows_mcp_quiet.py"), "serve", "--transport", "stdio"],
        stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, env=env, text=True, encoding="utf-8",
    )

    def ask(method: str, params: dict, n: int) -> dict:
        server.stdin.write(json.dumps({"jsonrpc": "2.0", "id": n, "method": method, "params": params}) + "\n")
        server.stdin.flush()
        while True:
            line = json.loads(server.stdout.readline())
            if line.get("id") == n:
                return line

    def tool(n: int, **args) -> str:
        now = int(time.time() * 1000)
        for name, body in (("HARV_DESKTOP_GRANT", {"at": now}), ("HARV_DESKTOP_PIN", {"at": now, "region": region})):
            with open(env[name], "w", encoding="utf-8") as f:
                json.dump(body, f)
        r = ask("tools/call", {"name": "App", "arguments": args}, n)
        return " ".join(c.get("text", "") for c in r.get("result", {}).get("content", [])) or json.dumps(r)

    ask("initialize", {"protocolVersion": "2025-06-18", "capabilities": {}, "clientInfo": {"name": "pin-check", "version": "1"}}, 1)
    server.stdin.write(json.dumps({"jsonrpc": "2.0", "method": "notifications/initialized"}) + "\n")
    exe = os.path.join(os.environ["WINDIR"], "System32", "charmap.exe")
    old = {w[0] for w in tops()}

    def new() -> int:
        return next((w[0] for w in tops() if w[0] not in old), 0)

    def where() -> bool:
        x0, y0, x1, y1 = win32gui.GetWindowRect(new())
        return region[0] <= (x0 + x1) // 2 < region[2]

    def away() -> None:
        win32gui.SetWindowPos(new(), 0, X, Y, 0, 0, 0x15)
        time.sleep(0.2)

    try:
        print("    ", tool(2, mode="launch_executable", executable=exe)[-120:].replace("\n", " "))
        check("a program Harv launches", bool(new()) and where())
        time.sleep(3.2)
        title = win32gui.GetWindowText(new())
        away()
        print("    ", tool(3, mode="switch", name=title)[-160:])
        check("an open app Harv switches to", where())
        time.sleep(3.2)
        away()
        away()
        print("    ", tool(4, mode="launch", name="No Such Program")[:60])
        check("a launch that failed moves nothing", not where())
        win32gui.PostMessage(new(), 0x10, 0, 0)
        time.sleep(0.5)
        if any("alcul" in w[2] or "alkul" in w[2] for w in tops()):
            print("     Calculator is open: launching by name not checked")
        else:
            print("    ", tool(5, mode="launch", name="Calculator")[-160:])
            check("launching by name", bool(new()) and where())
            time.sleep(3.2)
            away()
            print("    ", tool(6, mode="launch", name="Calculator")[-160:])
            time.sleep(0.3)
            mine = [w[0] for w in tops() if w[0] not in old and "al" in w[2] and "pin" not in w[2]]
            check("launching it again while it is open", bool(mine) and all(region[0] <= win32gui.GetWindowRect(h)[0] < region[2] for h in mine[:1]))
    finally:
        for hwnd in [w[0] for w in tops() if w[0] not in old and "pin" not in w[2]]:
            if win32gui.GetClassName(hwnd) == "MyClassName" or win32gui.GetClassName(hwnd) == "ApplicationFrameWindow":
                win32gui.PostMessage(hwnd, 0x10, 0, 0)  # WM_CLOSE, only the windows this check opened
        server.kill()

print("all good" if not bad else f"{bad} bad")
sys.exit(1 if bad else 0)
