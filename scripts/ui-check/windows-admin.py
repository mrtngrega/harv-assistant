"""Do Harv's administrator rights work, and stay where they belong? The real desktop server on this PC, no model call.

Opens Disk Management (runs as administrator) and Character Map (must not) for a few seconds, changes nothing.
  ~/.harv/windows-mcp/venv/Scripts/python.exe scripts/ui-check/windows-admin.py
"""

import ctypes
import json
import os
import subprocess
import sys
import tempfile
import time

TOOLS = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..", "apps", "server", "src", "tools"))
sys.path.insert(0, TOOLS)
import win32api  # noqa: E402
import win32gui  # noqa: E402
import win32process  # noqa: E402
import win32security  # noqa: E402
from windows_pin import tops  # noqa: E402

monitors = json.loads(subprocess.run([sys.executable, "-I", os.path.join(TOOLS, "windows_displays.py")], capture_output=True, text=True).stdout)
ctypes.windll.shcore.SetProcessDpiAwareness(2)
own = min(monitors, key=lambda m: ((m["right"] - m["left"]) * (m["bottom"] - m["top"]), m["primary"]))
region = [own["left"], own["top"], own["right"], own["bottom"]]
bad = 0


def check(what: str, ok: bool) -> None:
    global bad
    bad += not ok
    print("ok  " if ok else "BAD ", what, flush=True)


def elevated(pid: int) -> bool:
    try:
        token = win32security.OpenProcessToken(win32api.OpenProcess(0x1000, False, pid), 0x0008)
        return bool(win32security.GetTokenInformation(token, win32security.TokenElevation))
    except Exception:
        return True  # a normal program may not even ask an elevated one


env = {
    **os.environ,
    "ANONYMIZED_TELEMETRY": "false",
    "WINDOWS_MCP_TOOLS": "App,Snapshot",
    "WINDOWS_MCP_DISABLE_FLASH": "1",
    "HARV_DESKTOP_GRANT": os.path.join(tempfile.gettempdir(), "harv-admin-grant.json"),
    "HARV_DESKTOP_PIN": os.path.join(tempfile.gettempdir(), "harv-admin-pin.json"),
}
t0 = time.monotonic()
server = subprocess.Popen(
    [sys.executable, "-I", os.path.join(TOOLS, "windows_admin.py"), os.path.join(TOOLS, "windows_mcp_quiet.py"), "serve", "--transport", "stdio"],
    stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, env=env, text=True, encoding="utf-8",
)
count = 0


def ask(method: str, params: dict) -> dict:
    global count
    count += 1
    server.stdin.write(json.dumps({"jsonrpc": "2.0", "id": count, "method": method, "params": params}) + "\n")
    server.stdin.flush()
    while True:
        line = json.loads(server.stdout.readline())
        if line.get("id") == count:
            return line


def tool(name: str, **args) -> str:
    now = int(time.time() * 1000)
    for key, body in (("HARV_DESKTOP_GRANT", {"at": now}), ("HARV_DESKTOP_PIN", {"at": now, "region": region})):
        with open(env[key], "w", encoding="utf-8") as f:
            json.dump(body, f)
    r = ask("tools/call", {"name": name, "arguments": args})
    return " ".join(c.get("text", "") for c in r.get("result", {}).get("content", [])) or json.dumps(r)


def fresh(old: set[int]) -> tuple[int, int, str]:
    return next((w for w in tops() if w[0] not in old), (0, 0, ""))


def mine(hwnd: int) -> bool:
    x0, y0, x1, y1 = win32gui.GetWindowRect(hwnd)
    return region[0] <= (x0 + x1) // 2 < region[2] and region[1] <= (y0 + y1) // 2 < region[3]


def server_children() -> set[int]:
    from psutil import Process, process_iter

    return {p.pid for p in process_iter(["name"]) if p.info["name"] == "pythonw.exe" and elevated(p.pid)} - {Process().pid}


opened: list[int] = []
helpers = server_children()
try:
    ask("initialize", {"protocolVersion": "2025-06-18", "capabilities": {}, "clientInfo": {"name": "admin-check", "version": "1"}})
    server.stdin.write(json.dumps({"jsonrpc": "2.0", "method": "notifications/initialized"}) + "\n")
    helper = server_children() - helpers
    check(f"the desktop server runs with admin rights ({time.monotonic() - t0:.1f} s to start)", bool(helper))

    system = os.path.join(os.environ["WINDIR"], "System32")
    old = {w[0] for w in tops()}
    print("    ", tool("App", mode="launch_executable", executable=os.path.join(system, "charmap.exe"))[-90:].replace("\n", " "))
    hwnd, pid, title = fresh(old)
    opened.append(pid)
    check("an ordinary program it launches has no admin rights", bool(hwnd) and not elevated(pid))
    check("and is on Harv's monitor", bool(hwnd) and mine(hwnd))
    win32gui.PostMessage(hwnd, 0x10, 0, 0)
    time.sleep(0.5)

    old = {w[0] for w in tops()}
    print("    ", tool("App", mode="launch_executable", executable=os.path.join(system, "mmc.exe"), args=["diskmgmt.msc"])[-90:].replace("\n", " "))
    end = time.monotonic() + 8
    while not fresh(old)[0] and time.monotonic() < end:
        time.sleep(0.1)
    hwnd, pid, title = fresh(old)
    opened.append(pid)
    check(f"Disk Management opens, as administrator ({title})", bool(hwnd) and elevated(pid))
    time.sleep(3)
    check("its window is on Harv's monitor", bool(hwnd) and mine(hwnd))
    look = tool("Snapshot", region=region)
    check(f"Harv can read inside it ({len(look)} characters)", "C:" in look and title.lower() in look.lower())
finally:
    # Only what this check opened; an administrator's window closes only for an administrator.
    for pid in opened:
        if pid and elevated(pid):
            subprocess.run(
                ["powershell", "-NoProfile", "-Command", f"Start-Process taskkill.exe -Verb RunAs -WindowStyle Hidden -Wait -ArgumentList '/PID','{pid}','/F'"],
                creationflags=0x08000000,
            )
    server.kill()
time.sleep(1.5)
check("nothing with admin rights stays after the server is killed", not (server_children() - helpers))
print("all good" if not bad else f"{bad} bad")
sys.exit(1 if bad else 0)
