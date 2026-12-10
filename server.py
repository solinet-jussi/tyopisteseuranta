"""Paikallinen työpistedashboard ja ESP32:n rajapinta."""

import hmac
import json
import math
import mimetypes
import os
import sqlite3
import time
from contextlib import contextmanager
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import Thread
from urllib.parse import parse_qs, urlsplit

ROOT = Path(__file__).resolve().parent
DATABASE = Path(os.environ.get("DASHBOARD_DB", ROOT / "data" / "workstation.sqlite3"))
DEVICE_KEY = os.environ.get("DASHBOARD_DEVICE_KEY", "")
DAY_MS = 24 * 60 * 60 * 1000
KEEP_MS = 31 * DAY_MS
STATIC = {
    "/": "index.html",
    "/index.html": "index.html",
    "/styles.css": "styles.css",
    "/app.js": "app.js",
    "/analytics.js": "analytics.js",
    "/simulation.js": "simulation.js",
    "/simulator.html": "simulator.html",
    "/simulator.js": "simulator.js",
    "/vendor/bootstrap.min.css": "vendor/bootstrap.min.css",
    "/vendor/chart.umd.min.js": "vendor/chart.umd.min.js",
}


def now_ms():
    return time.time_ns() // 1_000_000


@contextmanager
def database():
    connection = sqlite3.connect(DATABASE)
    connection.row_factory = sqlite3.Row
    try:
        with connection:
            yield connection
    finally:
        connection.close()


def initialize():
    DATABASE.parent.mkdir(parents=True, exist_ok=True)
    with database() as connection:
        connection.executescript("""
            PRAGMA journal_mode = WAL;
            CREATE TABLE IF NOT EXISTS readings (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                time INTEGER NOT NULL,
                present INTEGER NOT NULL,
                temperature REAL,
                humidity REAL,
                output INTEGER NOT NULL
            );
            CREATE INDEX IF NOT EXISTS readings_time ON readings (time);
            CREATE TABLE IF NOT EXISTS output (
                id INTEGER PRIMARY KEY CHECK (id = 1),
                desired INTEGER NOT NULL,
                changed_at INTEGER NOT NULL
            );
            INSERT OR IGNORE INTO output VALUES (1, 0, 0);
            CREATE TABLE IF NOT EXISTS simulation (
                day INTEGER PRIMARY KEY,
                started_at INTEGER NOT NULL,
                changes TEXT NOT NULL
            );
        """)


def output_state(connection):
    row = connection.execute("SELECT desired, changed_at FROM output WHERE id = 1").fetchone()
    return {"desired": bool(row["desired"]), "changedAt": row["changed_at"]}


def optional_number(payload, field, minimum, maximum):
    value = payload.get(field)
    if value is None:
        return None
    if type(value) not in (float, int) or not minimum <= value <= maximum or not math.isfinite(value):
        raise ValueError(f"{field} on mittausalueen ulkopuolella")
    return value


class Handler(BaseHTTPRequestHandler):
    def send_content(self, status, content_type, body):
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(body)

    def json(self, status, payload):
        self.send_content(status, "application/json; charset=utf-8", json.dumps(payload).encode())

    def error(self, status, message):
        self.json(status, {"error": message})

    def read_json(self):
        if self.headers.get_content_type() != "application/json":
            raise ValueError("Pyynnön on oltava application/json")
        size = int(self.headers.get("Content-Length", "0"))
        if not 0 < size <= 1024:
            raise ValueError("Pyynnön koko on virheellinen")
        self.connection.settimeout(5)
        payload = json.loads(self.rfile.read(size))
        if not isinstance(payload, dict):
            raise ValueError("Pyynnön on oltava JSON-objekti")
        return payload


class DashboardHandler(Handler):
    def setup(self):
        super().setup()
        self.connection.settimeout(10)

    def is_local_host(self):
        host = self.headers.get("Host", "").split(":")[0].lower()
        return host in {"127.0.0.1", "localhost"}

    def do_GET(self):
        if not self.is_local_host():
            self.error(HTTPStatus.FORBIDDEN, "Dashboard avataan omalta koneelta")
            return
        target = urlsplit(self.path)
        if target.path == "/api/state":
            self.get_state(target.query)
        elif target.path == "/api/simulation":
            self.simulation(target.query)
        elif target.path in STATIC:
            path = ROOT / STATIC[target.path]
            mime_type = mimetypes.guess_type(path)[0] or "application/octet-stream"
            self.send_content(HTTPStatus.OK, mime_type, path.read_bytes())
        else:
            self.error(HTTPStatus.NOT_FOUND, "Osoitetta ei löydy")

    def do_HEAD(self):
        self.do_GET()

    def get_state(self, query):
        cursor = parse_qs(query).get("after", ["0"])[0]
        if not cursor.isascii() or not cursor.isdecimal() or len(cursor) > 18:
            self.error(HTTPStatus.BAD_REQUEST, "Virheellinen mittaustunnus")
            return
        with database() as connection:
            connection.execute("BEGIN")
            latest = connection.execute("SELECT time, output FROM readings ORDER BY id DESC LIMIT 1").fetchone()
            rows = connection.execute("""
                SELECT id, time, present, temperature, humidity
                FROM readings WHERE id > ? AND time >= ? ORDER BY id
            """, (int(cursor), now_ms() - KEEP_MS))
            readings = [{**row, "present": bool(row["present"])} for row in rows]
            self.json(HTTPStatus.OK, {
                "readings": readings,
                "device": {"time": latest["time"], "output": bool(latest["output"])} if latest else None,
                "control": output_state(connection),
            })

    def simulation(self, query):
        raw_day = parse_qs(query).get("day", [""])[0]
        if not raw_day.isascii() or not raw_day.isdecimal() or len(raw_day) > 15:
            self.error(HTTPStatus.BAD_REQUEST, "Virheellinen simulaatiopäivä")
            return
        day = int(raw_day)
        if not -60_000 <= now_ms() - day <= DAY_MS + 3_600_000:
            self.error(HTTPStatus.BAD_REQUEST, "Simulaatiopäivä ei vastaa nykyhetkeä")
            return

        updating = self.command == "PUT"
        present = None
        if updating:
            try:
                payload = self.read_json()
                if payload == {"reset": True} and payload["reset"] is True:
                    pass
                elif payload.keys() == {"present"} and type(payload["present"]) is bool:
                    present = payload["present"]
                else:
                    raise ValueError("Anna present totuusarvona tai reset arvolla true")
            except (ValueError, TimeoutError) as error:
                self.error(HTTPStatus.BAD_REQUEST, str(error))
                return

        with database() as connection:
            if updating:
                connection.execute("BEGIN IMMEDIATE")
            row = connection.execute(
                "SELECT started_at, changes FROM simulation WHERE day = ?", (day,)
            ).fetchone()
            if row is None:
                connection.execute(
                    "INSERT OR IGNORE INTO simulation VALUES (?, ?, '[]')", (day, now_ms())
                )
                connection.execute("DELETE FROM simulation WHERE day < ?", (day - 2 * DAY_MS,))
                row = connection.execute(
                    "SELECT started_at, changes FROM simulation WHERE day = ?", (day,)
                ).fetchone()
            started_at = row["started_at"]
            changes = json.loads(row["changes"])
            if updating:
                if present is None:
                    started_at, changes = now_ms(), []
                elif present != (changes[-1]["present"] if changes else True):
                    changes.append({"time": now_ms(), "present": present})
                connection.execute(
                    "UPDATE simulation SET started_at = ?, changes = ? WHERE day = ?",
                    (started_at, json.dumps(changes), day),
                )
        self.json(HTTPStatus.OK, {"startedAt": started_at, "changes": changes})

    def do_PUT(self):
        if not self.is_local_host():
            self.error(HTTPStatus.FORBIDDEN, "Dashboard avataan omalta koneelta")
            return
        target = urlsplit(self.path)
        if target.path == "/api/simulation":
            self.simulation(target.query)
            return
        if self.path != "/api/output":
            self.error(HTTPStatus.NOT_FOUND, "Osoitetta ei löydy")
            return
        try:
            enabled = self.read_json().get("enabled")
            if type(enabled) is not bool:
                raise ValueError("enabled on annettava totuusarvona")
        except (ValueError, TimeoutError) as error:
            self.error(HTTPStatus.BAD_REQUEST, str(error))
            return
        with database() as connection:
            connection.execute("""
                UPDATE output SET desired = ?, changed_at = max(changed_at + 1, ?) WHERE id = 1
            """, (enabled, now_ms()))
            state = output_state(connection)
        self.json(HTTPStatus.OK, state)


class DeviceHandler(Handler):
    def do_POST(self):
        if self.path != "/api/device/measurements":
            self.error(HTTPStatus.NOT_FOUND, "Osoitetta ei löydy")
            return
        if not DEVICE_KEY:
            self.error(HTTPStatus.SERVICE_UNAVAILABLE, "Laiteavain on määrittämättä")
            return
        supplied_key = self.headers.get("X-API-Key", "")
        if not hmac.compare_digest(supplied_key.encode(), DEVICE_KEY.encode()):
            self.error(HTTPStatus.UNAUTHORIZED, "Virheellinen laiteavain")
            return
        try:
            payload = self.read_json()
            present, output = payload.get("present"), payload.get("output")
            if type(present) is not bool or type(output) is not bool:
                raise ValueError("present ja output on annettava totuusarvoina")
            temperature = optional_number(payload, "temperature", -55, 125)
            humidity = optional_number(payload, "humidity", 0, 100)
        except (ValueError, TimeoutError) as error:
            self.error(HTTPStatus.BAD_REQUEST, str(error))
            return
        with database() as connection:
            connection.execute("BEGIN IMMEDIATE")
            timestamp = now_ms()
            connection.execute("""
                INSERT INTO readings (time, present, temperature, humidity, output) VALUES (?, ?, ?, ?, ?)
            """, (timestamp, present, temperature, humidity, output))
            connection.execute("DELETE FROM readings WHERE time < ?", (timestamp - KEEP_MS,))
            state = output_state(connection)
        self.send_content(HTTPStatus.OK, "text/plain", b"1" if state["desired"] else b"0")


if __name__ == "__main__":
    initialize()
    address = os.environ.get("DASHBOARD_ADDRESS", "127.0.0.1")
    ui_port = int(os.environ.get("DASHBOARD_PORT", "8080"))
    device_port = int(os.environ.get("DASHBOARD_DEVICE_PORT", "8081"))
    with (
        ThreadingHTTPServer((address, ui_port), DashboardHandler) as dashboard,
        ThreadingHTTPServer((address, device_port), DeviceHandler) as device,
    ):
        Thread(target=device.serve_forever, daemon=True).start()
        print(f"Dashboard http://{address}:{ui_port}, laiterajapinta portissa {device_port}", flush=True)
        try:
            dashboard.serve_forever()
        except KeyboardInterrupt:
            pass
        finally:
            device.shutdown()
