import unittest
from unittest.mock import patch

from fastapi.testclient import TestClient

from app.main import app


class CameraAttributionTests(unittest.TestCase):
    def test_legacy_detection_has_the_same_camera_name_as_the_camera_status(self):
        client = TestClient(app)
        status = client.get("/api/status").json()["camera"]
        legacy = {"id": 1, "object_name": "bottle"}
        with patch("app.main.get_history", return_value=[legacy]):
            response = client.get("/api/history")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(status["id"], "CAM-01")
        self.assertEqual(response.json()["items"], [{**legacy, "camera_name": status["name"]}])
