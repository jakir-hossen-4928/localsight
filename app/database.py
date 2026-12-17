from __future__ import annotations

import sqlite3
import threading
from contextlib import closing
from pathlib import Path
from datetime import datetime, timezone

DB_PATH = Path(__file__).resolve().parent.parent / "vision_history.sqlite3"
_lock = threading.Lock()


def init_db() -> None:
    with _lock, closing(sqlite3.connect(DB_PATH)) as conn, conn:
        conn.execute("""
            CREATE TABLE IF NOT EXISTS detections (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                detected_at TEXT NOT NULL,
                object_name TEXT NOT NULL,
                confidence REAL NOT NULL,
                model TEXT NOT NULL
            )
        """)
        conn.commit()


def save_detections(objects: list[dict], model: str) -> None:
    now = datetime.now(timezone.utc).isoformat(timespec="seconds")
    with _lock, closing(sqlite3.connect(DB_PATH)) as conn, conn:
        for item in objects:
            name = str(item.get("name", "unknown"))[:100]
            recent = conn.execute(
                "SELECT detected_at FROM detections WHERE object_name = ? ORDER BY id DESC LIMIT 1",
                (name,),
            ).fetchone()
            if recent:
                try:
                    last = datetime.fromisoformat(recent[0])
                    if (datetime.now(timezone.utc) - last).total_seconds() < 15:
                        continue
                except ValueError:
                    pass
            conn.execute(
                "INSERT INTO detections (detected_at, object_name, confidence, model) VALUES (?, ?, ?, ?)",
                (now, name, float(item.get("confidence", 0.0)), model),
            )
        conn.commit()


def get_history(limit: int = 100) -> list[dict]:
    with _lock, closing(sqlite3.connect(DB_PATH)) as conn:
        conn.row_factory = sqlite3.Row
        rows = conn.execute(
            "SELECT id, detected_at, object_name, confidence, model FROM detections ORDER BY id DESC LIMIT ?",
            (max(1, min(int(limit), 500)),),
        ).fetchall()
    return [dict(row) for row in rows]


def clear_history(record_id: int | None = None) -> bool:
    with _lock, closing(sqlite3.connect(DB_PATH)) as conn, conn:
        if record_id is None:
            conn.execute("DELETE FROM detections")
            return True
        return conn.execute("DELETE FROM detections WHERE id = ?", (record_id,)).rowcount == 1
