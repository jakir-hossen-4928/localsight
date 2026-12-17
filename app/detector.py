from __future__ import annotations

import threading
import time
from pathlib import Path
from typing import Any

from .camera import CameraManager
from .tracking import ObjectTracker


class ObjectDetector:
    """Lazy-loads Ultralytics YOLO and runs CPU inference by default."""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._model = None
        self._model_path = "yolo11n.pt"
        self._last_error = ""
        self._tracker = ObjectTracker()
        self._frame_generation: int | None = None

    def set_model(self, model_path: str) -> None:
        with self._lock:
            self._model = None
            self._model_path = model_path
            self._last_error = ""
            self._tracker.reset()

    def status(self) -> dict[str, Any]:
        with self._lock:
            return {
                "loaded": self._model is not None,
                "model": self._model_path,
                "error": self._last_error,
            }

    def predict_camera(self, camera: CameraManager, confidence: float = 0.35) -> dict[str, Any] | None:
        started = time.perf_counter()
        with self._lock:
            frame, _, captured_at, generation = camera.get_frame()
            if frame is None:
                return None
            if generation != self._frame_generation:
                self._tracker.reset()
                self._frame_generation = generation
            try:
                if self._model is None:
                    from ultralytics import YOLO
                    model_path = self._model_path
                    if model_path != "yolo11n.pt" and not Path(model_path).is_file():
                        raise FileNotFoundError(f"Model file not found: {model_path}")
                    self._model = YOLO(model_path)

                result = self._model.predict(
                    source=frame,
                    conf=max(0.05, min(float(confidence), 0.95)),
                    imgsz=640,
                    device=0,
                    verbose=False,
                )[0]

                objects = []
                detections = []
                if result.boxes is not None:
                    xyxy = result.boxes.xyxy.cpu().tolist()
                    classes = result.boxes.cls.cpu().tolist()
                    scores = result.boxes.conf.cpu().tolist()
                    names = result.names
                    for box, class_id, score in zip(xyxy, classes, scores):
                        detections.append((int(class_id), box))
                        label = names.get(int(class_id), str(int(class_id))) if isinstance(names, dict) else names[int(class_id)]
                        objects.append({
                            "name": str(label),
                            "confidence": round(float(score), 4),
                            "box": [round(float(v), 1) for v in box],
                        })
                for item, track_id in zip(objects, self._tracker.update(detections, captured_at)):
                    item["track_id"] = track_id

                elapsed = (time.perf_counter() - started) * 1000
                self._last_error = ""
                return {
                    "objects": objects,
                    "frame_width": int(frame.shape[1]),
                    "frame_height": int(frame.shape[0]),
                    "inference_ms": round(elapsed, 1),
                    "model": self._model_path,
                }
            except Exception as exc:
                self._last_error = str(exc)
                raise


detector = ObjectDetector()
