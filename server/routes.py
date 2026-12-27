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

    store.save_report(data, request.remoter_addr)
    return {"ok": True}

@bp.route("/api/status")
def status():
    return jsonify(store.get_status(config.TIMEOUT_SECONDS))
