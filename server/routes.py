from flask import Blueprint, jsonify, render_template, request
import config
import store

bp = Blueprint("main", __name__)


@bp.route("/")
def index():
    return render_template("index.html")


@bp.route("/api/report", methods=["POST"])
def report():
    data = request.get_json(silent=True)
    if not isinstance(data, dict):
        return {"error": "invalid json"}, 400

    store.save_report(data, request.remote_addr or "unknown")
    return {"ok": True}


@bp.route("/api/status")
def status():
    return jsonify(store.get_status(config.TIMEOUT_SECONDS))


@bp.route("/api/history/<node>")
def history(node):
    max_minutes = config.HISTORY_RETENTION_HOURS * 60
    raw_minutes = request.args.get("minutes", default=15, type=int)
    if raw_minutes is None:
        raw_minutes = 15
    minutes = max(1, min(max_minutes, raw_minutes))

    points = store.get_history(node, minutes)
    return jsonify({"node": node, "minutes": minutes, "points": points})


@bp.route("/api/events")
def events():
    raw_limit = request.args.get("limit", default=30, type=int)
    if raw_limit is None:
        raw_limit = 30
    limit = max(1, min(config.MAX_EVENTS, raw_limit))
    return jsonify(store.get_events(limit))
