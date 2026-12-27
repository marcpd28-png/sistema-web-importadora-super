#!/usr/bin/python3
"""Recover only the ChatbotX realtime listener when Docker still sees PID 1."""
import json
import subprocess
import time
from pathlib import Path

NAME = "chatbotx-realtime"
STAMP = Path("/run/importadora-realtime/last-restart")
PROBE = """
const socket = require("node:net").connect(1999, "127.0.0.1");
socket.setTimeout(3000, () => process.exit(1));
socket.once("connect", () => {socket.destroy(); process.exit(0)});
socket.once("error", e => process.exit(e.code === "ECONNREFUSED" ? 42 : 1));
"""


def docker(*args, timeout=10, check=True):
    return subprocess.run(["/usr/bin/docker", *args], check=check, text=True,
                          stdout=subprocess.PIPE, timeout=timeout)


def failed_listener():
    fmt = '[{{json .Id}},{{json .State.Status}},{{json .State.StartedAt}},{{json .State.Health.Status}},{{json .State.Health.FailingStreak}},{{json (index .Config.Labels "com.docker.compose.service")}}]'
    cid, state, started, health, streak, service = json.loads(
        docker("inspect", "--type", "container", "--format", fmt, NAME).stdout)
    if service == "realtime" and state == "running" and health == "unhealthy" and streak >= 4:
        return cid, started
    return None


def main():
    candidate = failed_listener()
    if candidate is None:
        return
    if STAMP.exists() and time.time() - STAMP.stat().st_mtime < 3600:
        return
    cid, _ = candidate
    if docker("exec", cid, "node", "-e", PROBE, check=False).returncode != 42:
        return
    # A deploy or manual stop during the probe cancels automatic intervention.
    if failed_listener() != candidate:
        return
    STAMP.touch(mode=0o600)
    print("ChatbotX realtime port refused after repeated failed checks. Restarting only this container.", flush=True)
    docker("restart", "-t", "10", cid, timeout=40)


if __name__ == "__main__":
    main()
