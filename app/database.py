from __future__ import annotations

import json
import sqlite3
import threading
from contextlib import closing
from datetime import datetime, timezone
from pathlib import Path

DB_PATH = Path(__file__).resolve().parent.parent / "vision_history.sqlite3"
_lock = threading.Lock()


def init_db() -> None:
    with _lock, closing(sqlite3.connect(DB_PATH)) as conn, conn:
        conn.execute("BEGIN IMMEDIATE")
        conn.execute("""
            CREATE TABLE IF NOT EXISTS detections (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                detected_at TEXT NOT NULL,
                object_name TEXT NOT NULL,
                confidence REAL NOT NULL,
                model TEXT NOT NULL
            )
        """)
        columns = {row[1] for row in conn.execute("PRAGMA table_info(detections)")}
        for name, kind in {
            "model_id": "TEXT", "camera_id": "TEXT", "track_id": "INTEGER",
            "sources": "TEXT", "session": "TEXT",
        }.items():
            if name not in columns:
                conn.execute(f"ALTER TABLE detections ADD COLUMN {name} {kind}")
        conn.execute("CREATE INDEX IF NOT EXISTS detection_track ON detections(session, camera_id, track_id, id)")
        conn.execute("CREATE TABLE IF NOT EXISTS model_configuration (id INTEGER PRIMARY KEY CHECK(id = 1), data TEXT NOT NULL)")


def load_configuration() -> dict | None:
    with _lock, closing(sqlite3.connect(DB_PATH)) as conn:
        row = conn.execute("SELECT data FROM model_configuration WHERE id = 1").fetchone()
    try:
        return json.loads(row[0]) if row else None
    except ValueError:
        return None


def save_configuration(data: str) -> None:
    with _lock, closing(sqlite3.connect(DB_PATH)) as conn, conn:
        conn.execute("INSERT OR REPLACE INTO model_configuration (id, data) VALUES (1, ?)", (data,))


def save_detections(objects: list[dict], *, session: str) -> None:
    if not objects:
        return
    now = datetime.now(timezone.utc).isoformat(timespec="seconds")
    with _lock, closing(sqlite3.connect(DB_PATH)) as conn, conn:
        for item in objects:
            name = str(item.get("name", "unknown"))[:100]
            key = (session, item["camera_id"], item["track_id"])
            recent = conn.execute(
                "SELECT id, detected_at, sources FROM detections WHERE session = ? AND camera_id = ? AND track_id = ? ORDER BY id DESC LIMIT 1",
                key,
            ).fetchone()
            sources = item["sources"]
            if recent:
                try:
                    last = datetime.fromisoformat(recent[1])
                    if (datetime.now(timezone.utc) - last).total_seconds() < 15:
                        known = json.loads(recent[2])
                        existing_ids = {source["model_id"] for source in known}
                        additions = [source for source in sources if source["model_id"] not in existing_ids]
                        if additions:
                            conn.execute("UPDATE detections SET sources = ? WHERE id = ?", (json.dumps(known + additions), recent[0]))
                        continue
                except ValueError:
                    pass
            conn.execute(
                """INSERT INTO detections (detected_at, object_name, confidence, model, model_id, sources, session, camera_id, track_id)
                   VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)""",
                (item.get("timestamp", now), name, item["confidence"], item["source_model"],
                 item["model_id"], json.dumps(sources), *key),
            )


def get_history(limit: int = 100) -> list[dict]:
    with _lock, closing(sqlite3.connect(DB_PATH)) as conn:
        conn.row_factory = sqlite3.Row
        rows = conn.execute(
            """SELECT id, detected_at, object_name, confidence, model, model_id, sources, camera_id, track_id
               FROM detections ORDER BY id DESC LIMIT ?""",
            (max(1, min(int(limit), 500)),),
        ).fetchall()
    return [{**row, "sources": json.loads(row["sources"]) if row["sources"] else []} for row in rows]


def clear_history(record_id: int | None = None) -> bool:
    with _lock, closing(sqlite3.connect(DB_PATH)) as conn, conn:
        if record_id is None:
            conn.execute("DELETE FROM detections")
            return True
        return conn.execute("DELETE FROM detections WHERE id = ?", (record_id,)).rowcount == 1
