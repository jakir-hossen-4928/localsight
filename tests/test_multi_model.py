import sqlite3
import unittest
from datetime import datetime, timezone
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

from app import database
from app.detector import ModelManager, fuse

GENERAL = "yolo11n.pt"
CUSTOM = "models/AI-Vision-55.pt"
ELECTRONICS = "models/circuit-elements-yolo11n.pt"


def detection(name, model_id, confidence, box):
    return {
        "name": name, "model_id": model_id, "source_model": model_id,
        "confidence": confidence, "box": box, "camera_id": "CAM-01",
        "timestamp": datetime.now(timezone.utc).isoformat(),
    }


class MultiModelTests(unittest.TestCase):
    def test_fusion_preserves_priority_attribution_and_distinct_objects(self):
        first_box = [0, 0, 10, 10]
        other_box = [2, 2, 8, 8]
        first = detection("person", GENERAL, 0.4, first_box)
        second = detection("Person", GENERAL, 0.6, other_box)
        alias = detection("Human", CUSTOM, 0.99, first_box)
        capacitor = detection("Capacitor", CUSTOM, 0.85, first_box)
        result = fuse([[first, second], [alias, capacitor]], {"human": "person"}, 0.65)
        self.assertEqual(len(result), 3)
        merged = next(item for item in result if len(item["sources"]) == 2)
        self.assertEqual((merged["model_id"], merged["confidence"]), (GENERAL, 0.4))
        self.assertEqual({source["model_id"] for source in merged["sources"]}, {GENERAL, CUSTOM})
        self.assertEqual({item["class_key"] for item in result}, {"capacitor", "person"})
        self.assertEqual({item["name"] for item in result}, {"Capacitor", "Person", "person"})

    def test_select_clears_incompatible_filters_and_revokes_cached_frame(self):
        manager = ModelManager()
        manager._runtime[CUSTOM].classes = ["GPU", "Shelf"]
        manager.config.display.model_filter = GENERAL
        manager.config.display.class_filter = "person"
        with patch.object(manager, "_prepare"):
            manager.action("select", CUSTOM)
        overview = manager.overview()
        self.assertEqual(overview["active_models"], [CUSTOM])
        self.assertEqual(overview["display"]["model_filter"], "")
        self.assertEqual(overview["display"]["class_filter"], "")
        self.assertEqual(overview["revision"], 1)

    def test_failed_selection_preserves_the_previous_active_models(self):
        manager = ModelManager()
        active = manager.overview()["active_models"]
        with patch.object(manager, "_prepare", side_effect=ValueError("invalid checkpoint")):
            with self.assertRaisesRegex(ValueError, "invalid checkpoint"):
                manager.action("select", ELECTRONICS)
        self.assertEqual(manager.overview()["active_models"], active)

    def test_migration_configuration_and_history_source_deduplication(self):
        with TemporaryDirectory() as temp, patch.object(database, "DB_PATH", Path(temp) / "test.sqlite3"):
            with sqlite3.connect(database.DB_PATH) as connection:
                connection.execute("CREATE TABLE detections (id INTEGER PRIMARY KEY AUTOINCREMENT, detected_at TEXT, object_name TEXT, confidence REAL, model TEXT)")
                connection.execute("INSERT INTO detections VALUES (1, '2026-12-19T00:00:00+00:00', 'person', 0.5, 'old')")
            connection.close()
            database.init_db()
            database.init_db()
            manager = ModelManager()
            preference = manager.config.models[ELECTRONICS].model_copy(update={"confidence": 0.65})
            manager.update_model(ELECTRONICS, preference)
            manager.update_display(manager.config.display.model_copy(update={"show_tracking": True}))
            manager.action("save")
            restarted = ModelManager()
            restarted.restore_saved()
            self.assertEqual(restarted.config.models[ELECTRONICS].confidence, 0.65)
            self.assertTrue(restarted.overview()["display"]["show_tracking"])
            self.assertFalse(restarted.overview()["dirty"])
            self.assertEqual(database.get_history()[0]["model"], "old")

            box = [0, 0, 10, 10]
            primary = detection("person", GENERAL, 0.6, box)
            secondary = detection("person", CUSTOM, 0.7, box)
            database.save_detections([{**fuse([[primary]], {}, 0.65)[0], "track_id": 1}], session="test")
            database.save_detections([
                {**fuse([[primary], [secondary]], {}, 0.65)[0], "track_id": 1},
                {**fuse([[primary]], {}, 0.65)[0], "track_id": 2},
            ], session="test")
            rows = database.get_history()
            self.assertEqual(len(rows), 3)
            merged = next(item for item in rows if item["track_id"] == 1)
            self.assertEqual([source["model_id"] for source in merged["sources"]], [GENERAL, CUSTOM])

    def test_missing_model_does_not_prevent_other_models_from_running(self):
        manager = ModelManager()
        attempted = []
        frame = object()

        def predict(model_id, *args):
            self.assertIs(args[0], frame)
            attempted.append(model_id)
            if model_id == GENERAL:
                return ModelManager._predict(manager, model_id, *args)
            return True

        with (
            patch.object(manager, "_load", side_effect=FileNotFoundError("test checkpoint missing")),
            patch.object(manager, "_predict", side_effect=predict),
        ):
            succeeded, mode = manager._run_batch([GENERAL, CUSTOM], frame, 0, "", "CAM-01")
        self.assertTrue(succeeded)
        self.assertEqual(mode, "sequential")
        self.assertEqual(attempted, [GENERAL, CUSTOM])
        self.assertEqual(manager._runtime[GENERAL].errors, 1)
        self.assertGreater(manager._runtime[GENERAL].retry_at, 0)

    def test_model_catalog_rejects_other_paths(self):
        manager = ModelManager()
        for value in ("../unknown.pt", "models/unknown.pt", "https://example.com/checkpoint.pt"):
            with self.assertRaises(FileNotFoundError):
                manager.path(value)
