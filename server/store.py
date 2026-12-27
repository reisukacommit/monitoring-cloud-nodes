from datetime import datetime
import threading
import time
from unittest import result

from agent.agent import services

_nodes ={}
_lock = threading.Lock()

def save_report(data, remote_ip):
    name = str(data.get("name", "unknown"))
    raw_services = data.get("services", [])
    services = [str(s) for s in raw_services] if isinstance(raw_services, list) else []

    with _lock:
        _nodes[name] = {
            "ip": remote_ip,
            "cpu": data.get("cpu", 0),
            "ram": data.get("ram", 0),
            "disk": data.get("disk", 0),
            "services": services,
            "ts": time.time(),
            "last_seen": datetime.now().strftime("%H:%M:%S"),
        }

    def get_status(timeout_seconds):
        now = time.time()
        result = {}

        with _lock:
            for name, info in _nodes.items():
                age = round(now - info["ts"], 1)
                result[name] = {
                    **info,
                    "age": age,
                    "online": age <= timeout_seconds,
                }

        return result
