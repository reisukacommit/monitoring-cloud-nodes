from collections import deque
from contextlib import closing
from datetime import datetime
import math
import sqlite3
import threading
import time

import config

_nodes = {}
_sparklines = {}
_last_prune = 0.0
_lock = threading.Lock()


def _connect():
    conn = sqlite3.connect(config.DB_PATH, timeout=5.0)
    conn.row_factory = sqlite3.Row
    return conn


def _safe_percent(value):
    try:
        num = float(value)
        if not math.isfinite(num):
            return 0.0
        return round(max(0.0, min(100.0, num)), 1)
    except (TypeError, ValueError):
        return 0.0


def _format_time(ts):
    return datetime.fromtimestamp(ts).strftime("%H:%M:%S")


def _record_event(conn, ts, node, level, message):
    conn.execute(
        "INSERT INTO events (ts, time_str, node, level, message) VALUES (?, ?, ?, ?, ?)",
        (ts, _format_time(ts), node, level, message),
    )


def _prune_old_data(conn, now):
    global _last_prune
    if now - _last_prune < 60:
        return
    cutoff = now - (config.HISTORY_RETENTION_HOURS * 3600)
    conn.execute("DELETE FROM metrics WHERE ts < ?", (cutoff,))
    conn.execute(
        "DELETE FROM events WHERE id NOT IN (SELECT id FROM events ORDER BY id DESC LIMIT ?)",
        (config.MAX_EVENTS,),
    )
    _last_prune = now


def init_db():
    with _lock, closing(_connect()) as conn:
        conn.execute("PRAGMA journal_mode=WAL;")
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS metrics (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                node TEXT NOT NULL,
                ts REAL NOT NULL,
                cpu REAL NOT NULL,
                ram REAL NOT NULL,
                disk REAL NOT NULL
            )
            """
        )
        conn.execute(
            "CREATE INDEX IF NOT EXISTS idx_metrics_node_ts ON metrics (node, ts)"
        )
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS events (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                ts REAL NOT NULL,
                time_str TEXT NOT NULL,
                node TEXT NOT NULL,
                level TEXT NOT NULL,
                message TEXT NOT NULL
            )
            """
        )
        conn.execute("CREATE INDEX IF NOT EXISTS idx_events_ts ON events (ts DESC)")
        conn.commit()

        # Preload recent sparklines so cards keep history across server restarts
        cutoff = time.time() - (config.HISTORY_RETENTION_HOURS * 3600)
        node_rows = conn.execute(
            "SELECT DISTINCT node FROM metrics WHERE ts >= ?", (cutoff,)
        ).fetchall()
        for row in node_rows:
            node_name = row["node"]
            recent = conn.execute(
                """
                SELECT ts, cpu, ram, disk FROM (
                    SELECT ts, cpu, ram, disk
                    FROM metrics
                    WHERE node = ?
                    ORDER BY ts DESC
                    LIMIT ?
                ) ORDER BY ts ASC
                """,
                (node_name, config.SPARKLINE_POINTS),
            ).fetchall()
            _sparklines[node_name] = deque(
                (
                    {
                        "ts": r["ts"],
                        "cpu": r["cpu"],
                        "ram": r["ram"],
                        "disk": r["disk"],
                    }
                    for r in recent
                ),
                maxlen=config.SPARKLINE_POINTS,
            )


def _format_service_list(items):
    sorted_items = sorted(items)
    if len(sorted_items) <= 5:
        return ", ".join(sorted_items)
    extra = len(sorted_items) - 5
    return f"{', '.join(sorted_items[:5])} (+{extra} more)"


def _check_threshold(conn, now, name, prev_alerts, label, value):
    is_high = prev_alerts.get(label, False)
    high_limit = config.ALERT_THRESHOLD
    clear_limit = max(0.0, high_limit - 5.0)

    if not is_high and value >= high_limit:
        prev_alerts[label] = True
        _record_event(conn, now, name, "warn", f"High {label}: {value:.1f}%")
    elif is_high and value <= clear_limit:
        prev_alerts[label] = False
        _record_event(conn, now, name, "ok", f"{label} recovered: {value:.1f}%")


def save_report(data, remote_ip):
    now = time.time()
    name = str(data.get("name", "unknown")).strip() or "unknown"
    cpu = _safe_percent(data.get("cpu", 0))
    ram = _safe_percent(data.get("ram", 0))
    disk = _safe_percent(data.get("disk", 0))
    raw_services = data.get("services", [])
    services = (
        [str(s) for s in raw_services] if isinstance(raw_services, list) else []
    )

    with _lock, closing(_connect()) as conn:
        prev = _nodes.get(name)

        if prev is None:
            alerts = {"CPU": False, "RAM": False, "Disk": False}
            _record_event(conn, now, name, "info", f"Connected from {remote_ip}")
        else:
            alerts = prev["alerts"]
            if not prev["was_online"]:
                _record_event(conn, now, name, "ok", f"Back online ({remote_ip})")

            prev_svc = set(prev["services"])
            curr_svc = set(services)
            added = curr_svc - prev_svc
            removed = prev_svc - curr_svc
            if added:
                _record_event(
                    conn,
                    now,
                    name,
                    "info",
                    f"Service started: {_format_service_list(added)}",
                )
            if removed:
                _record_event(
                    conn,
                    now,
                    name,
                    "warn",
                    f"Service stopped: {_format_service_list(removed)}",
                )

        _check_threshold(conn, now, name, alerts, "CPU", cpu)
        _check_threshold(conn, now, name, alerts, "RAM", ram)
        _check_threshold(conn, now, name, alerts, "Disk", disk)

        _nodes[name] = {
            "ip": remote_ip,
            "cpu": cpu,
            "ram": ram,
            "disk": disk,
            "services": services,
            "ts": now,
            "last_seen": _format_time(now),
            "was_online": True,
            "alerts": alerts,
        }

        if name not in _sparklines:
            _sparklines[name] = deque(maxlen=config.SPARKLINE_POINTS)
        _sparklines[name].append(
            {"ts": now, "cpu": cpu, "ram": ram, "disk": disk}
        )

        conn.execute(
            "INSERT INTO metrics (node, ts, cpu, ram, disk) VALUES (?, ?, ?, ?, ?)",
            (name, now, cpu, ram, disk),
        )
        _prune_old_data(conn, now)
        conn.commit()


def get_status(timeout_seconds):
    now = time.time()
    result = {}

    with _lock:
        offline_events = []
        for name, info in _nodes.items():
            age = round(now - info["ts"], 1)
            online = age <= timeout_seconds
            if not online and info["was_online"]:
                info["was_online"] = False
                offline_events.append(name)

            result[name] = {
                "ip": info["ip"],
                "cpu": info["cpu"],
                "ram": info["ram"],
                "disk": info["disk"],
                "services": info["services"],
                "ts": info["ts"],
                "last_seen": info["last_seen"],
                "age": age,
                "online": online,
                "sparkline": list(_sparklines.get(name, ())),
            }

        if offline_events:
            with closing(_connect()) as conn:
                for name in offline_events:
                    _record_event(conn, now, name, "error", "Node went offline")
                conn.commit()

    return result


def get_history(node, minutes, max_points=180):
    now = time.time()
    since = now - (minutes * 60)
    is_cluster = node == "__cluster__"

    with _lock, closing(_connect()) as conn:
        if is_cluster:
            bucket = max(4, int((minutes * 60) / max_points))
            rows = conn.execute(
                """
                SELECT
                    ROUND(AVG(ts), 1) AS ts,
                    ROUND(AVG(cpu), 1) AS cpu,
                    ROUND(AVG(ram), 1) AS ram,
                    ROUND(AVG(disk), 1) AS disk
                FROM metrics
                WHERE ts >= ?
                GROUP BY CAST(ts / ? AS INTEGER)
                ORDER BY ts ASC
                """,
                (since, bucket),
            ).fetchall()
        elif minutes <= 5:
            rows = conn.execute(
                """
                SELECT ts, cpu, ram, disk
                FROM metrics
                WHERE node = ? AND ts >= ?
                ORDER BY ts ASC
                """,
                (node, since),
            ).fetchall()
        else:
            bucket = max(2, int((minutes * 60) / max_points))
            rows = conn.execute(
                """
                SELECT
                    ROUND(AVG(ts), 1) AS ts,
                    ROUND(AVG(cpu), 1) AS cpu,
                    ROUND(AVG(ram), 1) AS ram,
                    ROUND(AVG(disk), 1) AS disk
                FROM metrics
                WHERE node = ? AND ts >= ?
                GROUP BY CAST(ts / ? AS INTEGER)
                ORDER BY ts ASC
                """,
                (node, since, bucket),
            ).fetchall()

    return [
        {
            "ts": r["ts"],
            "cpu": r["cpu"],
            "ram": r["ram"],
            "disk": r["disk"],
        }
        for r in rows
    ]


def get_events(limit=30):
    with _lock, closing(_connect()) as conn:
        rows = conn.execute(
            """
            SELECT id, ts, time_str, node, level, message
            FROM events
            ORDER BY id DESC
            LIMIT ?
            """,
            (limit,),
        ).fetchall()

    return [
        {
            "id": r["id"],
            "ts": r["ts"],
            "time_str": r["time_str"],
            "node": r["node"],
            "level": r["level"],
            "message": r["message"],
        }
        for r in rows
    ]


init_db()
