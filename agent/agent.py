import socket
import subprocess
import time
import psutil
import requests

MONITOR_URL = "http://<IP SERVER>:5000/api/report"
INTERVAL_SECONDS = 3
HOSTNAME = socket.gethostname()

def get_running_services():
    try:
        proc = subprocess.run(
            [
                "systemctl",
                "list-units",
                "--type=service",
                "--state=running",
                "--plain",
                "--no-legend",
                "--no-pager",
            ],
            capture_output=True,
            text=True,
            timeout=2
        )
        if proc.returncode != 0:
            return []

        services = []
        for line in proc.stdout.splitlines():
            parts = line.split()
            if parts:
                services.append(parts[0].removesuffix(".service"))
        return sorted(services)
    except Exception as e:
        print(f"Failed to read services: {e}")
        return[]

while True:
    services = get_running_services()
    payload = {
        "name": HOSTNAME,
        "cpu": psutil.cpu_percent(interval=1),
        "ram": psutil.virtual_memory().percent,
        "disk": psutil.disk_usage("/").percent,
        "services": services,
    }
    try:
        r = requests.post(MONITOR_URL, json=payload, timeout=3)
        print(f"Sent {payload} ({len(services)} services) -> {r.status_code}")
    except Exception as e:
        print(f"Failed to send: {e}")
    time.sleep(INTERVAL_SECONDS)
