from __future__ import annotations

import threading
import time
from typing import Any

import cv2

ROTATION_CODES = {
    90: cv2.ROTATE_90_CLOCKWISE,
    180: cv2.ROTATE_180,
    270: cv2.ROTATE_90_COUNTERCLOCKWISE,
}


class CameraManager:
    """Reads frames from a local webcam or an HTTP/MJPEG phone-camera stream."""

    id = "CAM-01"
    name = "Camera 01"

    def __init__(self) -> None:
        self._lock = threading.RLock()
        self._capture: cv2.VideoCapture | None = None
        self._thread: threading.Thread | None = None
        self._stop = threading.Event()
        self._frame = None
        self._frame_id = 0
        self._frame_generation = 0
        self._source = ""
        self._rotation = 0
        self._connected = False
        self._error = ""
        self._fps = 0.0
        self._last_frame_time = 0.0
        self._last_stream_frame = (-1, -1)
        self._last_stream_at = 0.0
        self._stream_fps = 0.0

    def record_stream_frame(self, generation: int, frame_id: int) -> None:
        with self._lock:
            if generation != self._frame_generation or (generation, frame_id) <= self._last_stream_frame:
                return
            now = time.monotonic()
            elapsed = now - self._last_stream_at
            if generation == self._last_stream_frame[0] and 0 < elapsed < 1:
                sample = 1 / elapsed
                self._stream_fps = 0.85 * self._stream_fps + 0.15 * sample if self._stream_fps else sample
            else:
                self._stream_fps = 0
            self._last_stream_at = now
            self._last_stream_frame = (generation, frame_id)

    def connect(self, source_text: str) -> dict[str, Any]:
        source_text = source_text.strip()
        if not source_text:
            raise ValueError("Enter a camera URL or 0.")

        self.disconnect()
        source: int | str = int(source_text) if source_text.isdigit() else source_text
        if isinstance(source, str) and not source.lower().startswith(("http://", "https://")):
            raise ValueError("The camera URL must start with http:// or https://.")

        backend = cv2.CAP_FFMPEG if isinstance(source, str) else cv2.CAP_ANY
        cap = cv2.VideoCapture(source, backend)
        try:
            cap.set(cv2.CAP_PROP_BUFFERSIZE, 1)
        except Exception:
            pass

        if not cap.isOpened():
            cap.release()
            raise RuntimeError("Could not open the camera source. Check the video URL and make sure your phone and computer are on the same Wi-Fi network.")

        with self._lock:
            self._capture = cap
            self._source = source_text
            self._connected = True
            self._error = ""
            self._frame = None
            self._frame_id = 0
            self._fps = 0.0
            self._last_frame_time = 0.0
            stop_event = threading.Event()
            self._stop = stop_event
            self._thread = threading.Thread(target=self._reader, args=(cap, stop_event), daemon=True)
            self._thread.start()

        deadline = time.time() + 8.0
        while time.time() < deadline:
            with self._lock:
                if self._frame is not None:
                    return self.status()
                if not self._connected:
                    break
            time.sleep(0.1)

        self.disconnect()
        raise RuntimeError("The camera opened but returned no frames. Check the MJPEG stream URL.")

    def _reader(self, cap: cv2.VideoCapture, stop_event: threading.Event) -> None:
        failures = 0
        previous = time.monotonic()
        while not stop_event.is_set():
            ok, frame = cap.read()
            if not ok or frame is None:
                failures += 1
                if failures >= 30:
                    with self._lock:
                        if stop_event.is_set():
                            return
                        self._connected = False
                        self._error = "The camera stopped sending frames."
                    break
                time.sleep(0.05)
                continue

            failures = 0
            now = time.monotonic()
            instant_fps = 1.0 / max(now - previous, 0.001)
            previous = now
            with self._lock:
                if stop_event.is_set():
                    return
                self._frame = frame
                self._frame_id += 1
                self._last_frame_time = now
                self._fps = instant_fps if self._fps == 0 else (self._fps * 0.85 + instant_fps * 0.15)

        with self._lock:
            if stop_event.is_set():
                return
            self._connected = False
            if not self._error:
                self._error = "The camera stream ended."

    def disconnect(self) -> None:
        stop_event = self._stop
        stop_event.set()
        with self._lock:
            cap = self._capture
            thread = self._thread
            self._capture = None
            self._thread = None
            self._connected = False
            self._frame = None
            self._frame_generation += 1
            self._source = ""
            self._fps = 0.0
        if cap is not None:
            cap.release()
        if thread is not None and thread.is_alive() and thread is not threading.current_thread():
            thread.join(timeout=2.0)

    def set_rotation(self, degrees: int) -> None:
        with self._lock:
            if self._rotation != degrees:
                self._rotation = degrees
                self._frame_generation += 1

    def get_frame(self):
        with self._lock:
            generation = self._frame_generation
            if self._frame is None:
                return None, self._frame_id, 0.0, generation
            frame, frame_id, time_at_capture = self._frame, self._frame_id, self._last_frame_time
            rotation = ROTATION_CODES.get(self._rotation)
        return (frame.copy() if rotation is None else cv2.rotate(frame, rotation)), frame_id, time_at_capture, generation

    def status(self) -> dict[str, Any]:
        with self._lock:
            height, width = self._frame.shape[:2] if self._frame is not None else (0, 0)
            if self._rotation in (90, 270):
                width, height = height, width
            return {
                "id": self.id,
                "name": self.name,
                "connected": self._connected and self._frame is not None,
                "source": self._source,
                "fps": round(self._fps, 1),
                "stream_fps": round(self._stream_fps, 1) if self._last_stream_frame[0] == self._frame_generation
                and time.monotonic() - self._last_stream_at < 2 else None,
                "error": self._error,
                "frame_id": self._frame_id,
                "generation": self._frame_generation,
                "width": width,
                "height": height,
                "rotation": self._rotation,
            }


camera = CameraManager()
