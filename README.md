# Cloud Health Monitor

A lightweight, beginner-friendly multi-node monitoring dashboard built from scratch with **Python, Flask, SQLite, HTML/CSS/JS, and Linux `systemd`** — no Docker, no Grafana, and no paid tools required.

## About the Maker

Hi, I'm **Reihan Maulana** — people call me **Rei**. I'm majoring in Internet Engineering Technology.

Honestly, I started this project because I was bored and wanted to build something fun, lightweight, and easy to follow to sharpen my understanding of cloud architecture. I'm sharing it to show the real story behind how it was made — the bugs, the typos, the small wins, and how all the pieces actually talk to each other. I have a mindset that **the best way to test whether you truly know something is to teach it to someone else.**

## Features

* **Zero heavy dependencies** — just Python's built-in `sqlite3` plus `flask`, `psutil`, and `requests`.
* **Live telemetry** — monitors CPU, RAM, Disk usage, and active `systemd` services every 2 seconds.
* **Interactive dashboard** — summary bar, pulsing live/disconnected indicator, color-coded progress bars, search filter, and a toggle to hide noisy container TTY units (`getty`, `user@`).
* **History & charts** — SQLite storage (WAL mode) with 24-hour retention, SQL bucket downsampling, HiDPI `<canvas>` performance charts (`5m`–`24h`), and per-card sparklines.
* **Automatic event feed** — logs node connects, `ONLINE`/`OFFLINE` transitions, service starts/stops, and sustained high-usage alerts (warn at `>= 85%`, recover at `<= 80%`).

## Architecture

![Cloud Health Monitor Architecture Diagram](images/architecture.png)

### Pick Your Lab Setup

* **Proxmox LXC / KVM** — 1 monitor container + 2 client containers on a private subnet.
* **VirtualBox / VMware** — 3 lightweight Debian/Ubuntu VMs on a Host-Only network.
* **Single Laptop (No VMs)** — run the server in one terminal (`127.0.0.1:5000`) and two agents in separate terminals pointing at `http://127.0.0.1:5000/api/report` with different `NODE_NAME` values.

## Repository Layout

```text
monitoring-cloud-nodes/
├── README.md
├── images/
│   └── architecture.jpg       # Architecture diagram flow
├── agent/
│   └── agent.py               # Collects CPU/RAM/Disk + systemctl services
└── server/
    ├── app.py                 # Flask entry point
    ├── config.py              # Host, port, DB path, alert thresholds
    ├── store.py               # Thread-safe state, SQLite history & events
    ├── routes.py              # Web UI & JSON API endpoints
    ├── templates/
    │   └── index.html
    └── static/
        ├── css/style.css
        └── js/app.js
```

## Quick Start (Manual Run)

**On Monitor:**

```bash
sudo apt update && sudo apt install -y git python3 python3-flask curl
cd server
python3 app.py
```

**On Node-1 / Node-2:**

```bash
sudo apt update && sudo apt install -y git python3 python3-psutil python3-requests
cd agent
MONITOR_URL="http://<MONITOR_IP>:5000/api/report" NODE_NAME="Node-1" python3 agent.py
```

Open `http://<MONITOR_IP>:5000` in your browser!

> **Note:** CPU, RAM, and Disk reporting work on Linux, Windows, and macOS. The running-service list uses `systemctl`, so it targets `systemd`-based Linux distros (on other OSes it safely returns `[]`).

## API Endpoints

| Method | Endpoint | Description |
| :--- | :--- | :--- |
| `GET` | `/` | Web dashboard |
| `POST` | `/api/report` | Receives JSON telemetry from agents |
| `GET` | `/api/status` | Latest status, metrics, online state & sparklines for all nodes |
| `GET` | `/api/history/<node>?minutes=15` | Time-series history (use `__cluster__` for cluster averages) |
| `GET` | `/api/events?limit=30` | Recent connect, outage, service-diff & high-usage events |

## Real Bugs I Hit While Building This

If you run into errors while tinkering, read the **last line** of the Python traceback first — it usually points right at the culprit:

| Error / Symptom | Likely Cause | Fix |
| :--- | :--- | :--- |
| `ModuleNotFoundError: No module named 'agent'` | Editor auto-import added a stray line at the top | Delete stray imports; `server/` should never import from `agent/` |
| `AttributeError: module 'store' has no attribute 'get_status'` | Function accidentally indented inside another function | Unindent `def get_status` flush left to column 0 |
| `AttributeError: ... has no attribute 'remoter_addr'` | Typo in Flask request attribute | Change to `request.remote_addr` |
| `TemplateNotFound: index.html` | Wrong folder name/case or wrong working directory | Check `server/templates/index.html` and run from inside `server/` |
| `TemplateSyntaxError: unexpected char "'"` | Missing quote or typo in `url_for(...)` | Use `{{ url_for('static', filename='js/app.js') }}` |
| CSS/JS changes don't appear | Browser cached old static assets | Hard refresh with `Ctrl + Shift + R` (`Cmd + Shift + R` on Mac) |
| `404` on `/favicon.ico` | Browser requests a tab icon automatically | Harmless; fixed with an inline SVG `<link rel="icon">` |

## Fun Remix Ideas

* Add an `X-API-Key` header check on `POST /api/report` so random devices on the LAN can't spoof metrics.
* Push offline or high-CPU alerts to **Discord, Telegram, or `ntfy.sh`**.
* Flag critical services (like `ssh`) in red when they stop.
* Branch on `platform.system()` and use `psutil.win_service_iter()` to report Windows services too.
* Swap Flask's built-in dev server for **Gunicorn** (or rewrite the agent in Go/Rust to compare RAM usage).

## Using This in a Class or Workshop?

Teachers and mentors are welcome to use this project! A good pace is 6 short sessions: **Lab Setup → Agent → Minimal Server → Modular Refactor → UI/SQLite/Charts → `systemd`**. Tagging working Git checkpoints (`lab-01-agent` through `lab-06-systemd`) makes it easy for anyone who gets stuck to jump back in.

*Built for fun & learning by Rei (Reihan Maulana).*
