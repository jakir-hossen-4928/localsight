from __future__ import annotations

import logging
import threading
import time
from collections import deque
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass, field
from datetime import datetime, timezone
from pathlib import Path
from uuid import uuid4

import torch

from .database import load_configuration, save_configuration, save_detections
from .gpu import gpu
from .model_config import CATALOG, Configuration, DisplaySettings, InferenceSettings, ModelSettings, defaults
from .tracking import ObjectTracker, box_overlap

ROOT = Path(__file__).resolve().parent.parent
GPU_FLOOR_MIB = 512
PARALLEL_HEADROOM_MIB = 2048
log = logging.getLogger(__name__)


def canonical(label: str) -> str:
    return " ".join(label.casefold().replace("_", " ").split())


def fuse(sources: list[list[dict]], mappings: dict[str, str], threshold: float) -> list[dict]:
    """Sources are ordered by configured priority. Scores only rank boxes within a source."""
    result = []
    for detections in sources:
        for raw in sorted(detections, key=lambda item: -item["confidence"]):
            label = canonical(raw["name"])
            name = mappings.get(label, label)
            source = {key: raw[key] for key in ("model_id", "source_model", "name", "confidence")}
            matches = (
                (box_overlap(raw["box"], item["box"]), item)
                for item in result
                if item["class_key"] == name
                and all(entry["model_id"] != raw["model_id"] for entry in item["sources"])
            )
            overlap, match = max(matches, key=lambda pair: pair[0], default=(0, None))
            if overlap >= threshold:
                match["sources"].append(source)
            else:
                result.append({**raw, "class_key": name, "sources": [source]})
    return result


@dataclass
class Runtime:
    classes: list[str] | None = None
    model: object | None = None
    loading: bool = False
    device: str | None = None
    error: str = ""
    errors: int = 0
    runs: int = 0
    detections: int = 0
    latency_ms: float = 0
    last_latency_ms: float | None = None
    last_success: str | None = None
    last_raw_count: int | None = None
    sequential_ms: float = 0
    sequential_runs: int = 0
    retry_at: float = 0
    cpu_only: bool = False
    last_started: float = float("-inf")
    captured_at: float = 0
    objects: list[dict] = field(default_factory=list)


class ModelManager:
    def __init__(self):
        self.config = defaults()
        self._saved = self.config.model_dump()
        self._runtime = {model_id: Runtime() for model_id in CATALOG}
        self._execution = threading.Lock()
        self._state = threading.RLock()
        self._pool: ThreadPoolExecutor | None = None
        self._tracker = ObjectTracker()
        self._session = uuid4().hex
        self._generation = None
        self._last_frame = None
        self._revision = 0
        self._result = None
        self._times = deque(maxlen=120)
        self._parallel_retry = 0
        self._effective_mode = "idle"
        self._lease = 0
        self._stop = threading.Event()
        self._wake = threading.Event()
        self._worker = None

    def start(self, camera):
        self._stop.clear()
        self._worker = threading.Thread(target=self._serve, args=(camera,), daemon=True)
        self._worker.start()

    def stop(self):
        self._stop.set()
        self._wake.set()
        if self._worker:
            self._worker.join()
        with self._execution, self._state:
            if self._pool:
                self._pool.shutdown()
                self._pool = None
            self._release(list(CATALOG))
            self._invalidate()
            self._lease = 0

    def _serve(self, camera):
        self.inspect_checkpoints()
        while not self._stop.is_set():
            with self._state:
                active = time.monotonic() < self._lease
            if active:
                try:
                    self.predict_camera(camera)
                except Exception:
                    log.exception("Inference batch could not be published")
                delay = 0.045
            else:
                delay = 0.5
            self._wake.wait(delay)
            self._wake.clear()

    def subscribe(self, camera, poll_ms):
        with self._state:
            self._lease = max(self._lease, time.monotonic() + max(1.5, 1 + poll_ms / 1000))
        self._wake.set()
        status = camera.status()
        if not status["connected"]:
            return None
        with self._state:
            result = self._result
            if result and result["generation"] == status["generation"]:
                return {**result, "inference_fps": self._fps()}
        return self._empty_result(status, status["generation"])

    def path(self, model_id: str) -> Path:
        if model_id not in CATALOG:
            raise FileNotFoundError("Unknown model ID. Use an ID listed by /api/models.")
        path = ROOT / model_id
        if path.resolve() != path or not path.is_file():
            raise FileNotFoundError(f"Trusted local checkpoint missing or redirected: {model_id}")
        return path

    def restore_saved(self):
        saved = load_configuration()
        if saved is None:
            return
        try:
            settings = Configuration.model_validate(saved)
        except ValueError:
            log.warning("Ignoring invalid saved model configuration")
            return
        self.config = settings.model_copy(update={"models": defaults().models | {
            key: value for key, value in settings.models.items() if key in CATALOG
        }})
        self._saved = self.config.model_dump()

    def inspect_checkpoints(self):
        for model_id, state in self._runtime.items():
            with self._execution:
                if state.classes is not None:
                    continue
                try:
                    self._load(model_id, state, retain=self.config.models[model_id].enabled)
                except Exception as exc:
                    self._failed(model_id, state, str(exc), oom=False)

    def _load(self, model_id: str, state: Runtime, *, retain: bool):
        from ultralytics import YOLO

        with self._state:
            state.loading = True
        try:
            model = YOLO(str(self.path(model_id)))
            if model.task != "detect":
                raise ValueError("Checkpoint is not a YOLO object detector.")
            names = model.names
            with self._state:
                state.classes = list(names.values()) if isinstance(names, dict) else list(names)
                if retain:
                    state.model = model
                    state.device = "cpu"
                state.error = ""
            return model
        finally:
            with self._state:
                state.loading = False

    def _failed(self, model_id: str, state: Runtime, error: str, *, oom: bool):
        log.warning("Model %s failed: %s", model_id, error)
        with self._state:
            state.error = error
            state.errors += 1
            state.retry_at = time.monotonic() + (1 if oom else 5)
            state.objects = []
            state.cpu_only |= oom
            state.model = None
            state.device = None

    def _predict(self, model_id, frame, captured_at, timestamp, camera_id, use_cuda, parallel):
        state = self._runtime[model_id]
        settings = self.config.models[model_id]
        state.last_started = time.monotonic()
        device = "cuda:0" if use_cuda and not state.cpu_only else "cpu"
        try:
            if state.model is not None and state.model.predictor is not None and state.device != device:
                state.model = None
            if state.model is None:
                self._load(model_id, state, retain=True)
            started = time.perf_counter()
            result = state.model.predict(
                source=frame, conf=settings.confidence, iou=settings.iou,
                imgsz=640, device=device, verbose=False,
            )[0]
            objects = []
            if result.boxes is not None:
                names = state.model.names
                for box, class_id, score in zip(
                    result.boxes.xyxy.cpu().tolist(), result.boxes.cls.cpu().tolist(),
                    result.boxes.conf.cpu().tolist(),
                ):
                    objects.append({
                        "name": str(names[int(class_id)]), "confidence": round(score, 4),
                        "box": [round(value, 1) for value in box],
                        "model_id": model_id, "source_model": CATALOG[model_id][0],
                        "camera_id": camera_id, "timestamp": timestamp,
                    })
        except Exception as exc:
            error = str(exc)
            oom = device == "cuda:0" and (
                isinstance(exc, torch.cuda.OutOfMemoryError) or "out of memory" in error.lower()
            )
        else:
            elapsed = (time.perf_counter() - started) * 1000
            with self._state:
                state.device = device
                state.runs += 1
                state.detections += len(objects)
                state.latency_ms += (elapsed - state.latency_ms) / state.runs
                state.last_latency_ms = round(elapsed, 1)
                state.last_success = datetime.now(timezone.utc).isoformat()
                state.last_raw_count = len(objects)
                if not parallel and device == "cuda:0":
                    state.sequential_ms = (
                        0.8 * state.sequential_ms + 0.2 * elapsed if state.sequential_runs > 1 else elapsed
                    )
                    state.sequential_runs += 1
                state.error = ""
                state.objects = objects
                state.captured_at = captured_at
            return True
        self._failed(model_id, state, error, oom=oom)
        return False

    def _parallel_allowed(self, models, headroom):
        if self.config.inference.mode == "sequential" or len(models) != 2 or headroom < PARALLEL_HEADROOM_MIB:
            return False
        if time.monotonic() < self._parallel_retry:
            return False
        if any(self._runtime[key].device != "cuda:0" or self._runtime[key].sequential_runs < 2 for key in models):
            return False
        utilization = gpu.system()["utilization"]
        limit = 70 if self.config.inference.mode == "smart" else 90
        return utilization is not None and utilization < limit

    def _run_batch(self, models, frame, captured_at, timestamp, camera_id):
        remaining = list(models)
        parallel = False
        succeeded = False
        while remaining:
            headroom = gpu.headroom()
            pair = remaining[:2]
            args = (frame, captured_at, timestamp, camera_id)
            if self._parallel_allowed(pair, headroom):
                if self._pool is None:
                    self._pool = ThreadPoolExecutor(max_workers=2, thread_name_prefix="yolo")
                expected = sum(self._runtime[key].sequential_ms for key in pair)
                started = time.perf_counter()
                jobs = [self._pool.submit(self._predict, key, *args, True, True) for key in pair]
                results = [job.result() for job in jobs]
                if not all(results) or (time.perf_counter() - started) * 1000 >= expected * 0.95:
                    self._parallel_retry = time.monotonic() + 30
                if not all(results):
                    torch.cuda.empty_cache()
                succeeded |= any(results)
                remaining = remaining[2:]
                parallel = True
            else:
                key = remaining.pop(0)
                use_cuda = headroom >= (768 if self._runtime[key].device == "cpu" else GPU_FLOOR_MIB)
                # A warm CUDA model also needs workspace. Evict before CPU fallback.
                ok = self._predict(key, *args, use_cuda, False)
                if not ok and self._runtime[key].cpu_only:
                    torch.cuda.empty_cache()
                succeeded |= ok
        return succeeded, "parallel" if parallel else "sequential"

    def _empty_result(self, camera_status, generation):
        return {
            "objects": [], "frame_width": camera_status["width"], "frame_height": camera_status["height"],
            "generation": generation, "inference_ms": None, "inference_fps": 0,
            "model_revision": self._revision, "raw_count": 0, "fused_count": 0,
            "timestamp": datetime.now(timezone.utc).isoformat(), "model": self.status()["model"],
        }

    def predict_camera(self, camera):
        if not self._execution.acquire(blocking=False):
            status = camera.status()
            if not status["connected"]:
                return None
            with self._state:
                if self._result and self._result["generation"] == status["generation"]:
                    return self._result
            return self._empty_result(status, status["generation"])
        try:
            return self._predict_camera(camera)
        finally:
            self._execution.release()

    def _predict_camera(self, camera):
        status = camera.status()
        if not status["connected"]:
            return None
        generation = status["generation"]
        now = time.monotonic()
        if generation != self._generation:
            self._generation = generation
            self._tracker.reset()
            with self._state:
                self._invalidate()
        models = self._active()
        due = [
            key for key in models if now >= self._runtime[key].retry_at
            and now - self._runtime[key].last_started >= self.config.models[key].interval_ms / 1000
        ]
        if not due or self._last_frame == status["frame_id"]:
            return self._result or self._empty_result(status, generation)
        frame, frame_id, captured_at, frame_generation = camera.get_frame()
        if frame is None or frame_generation != generation:
            return None
        self._last_frame = frame_id
        timestamp = datetime.fromtimestamp(time.time() - (now - captured_at), timezone.utc).isoformat()
        started = time.perf_counter()
        succeeded, mode = self._run_batch(due, frame, captured_at, timestamp, camera.id)
        elapsed = (time.perf_counter() - started) * 1000
        ended = time.perf_counter()
        status = camera.status()
        if not status["connected"] or status["generation"] != generation:
            return None
        settings = self.config.inference
        mappings = {canonical(key): canonical(value) for key, value in settings.class_mappings.items()}
        # Keep independently scheduled results visible until that model's next interval.
        sources = [
            self._runtime[key].objects
            for key in models if captured_at - self._runtime[key].captured_at
            <= self.config.models[key].interval_ms / 1000 + 0.5
        ]
        objects = fuse(sources, mappings, settings.merge_iou)
        tracks = self._tracker.update([(item["class_key"], item["box"]) for item in objects], captured_at)
        for item, track_id in zip(objects, tracks):
            item["track_id"] = track_id
        save_detections(
            [item for item in objects if any(
                self._runtime[source["model_id"]].captured_at == captured_at for source in item["sources"]
            )],
            session=self._session,
        )
        with self._state:
            self._effective_mode = mode
            if succeeded:
                self._times.append(ended)
            self._result = {
                "objects": objects, "frame_width": frame.shape[1], "frame_height": frame.shape[0],
                "generation": generation, "model": self.status()["model"], "timestamp": timestamp,
                "model_revision": self._revision, "raw_count": sum(map(len, sources)), "fused_count": len(objects),
                "inference_ms": round(elapsed, 1) if succeeded else None,
                "inference_fps": self._fps(),
            }
            return self._result

    def _fps(self):
        cutoff = time.perf_counter() - 4
        recent = [value for value in self._times if value >= cutoff]
        return round((len(recent) - 1) / (recent[-1] - recent[0]), 1) if len(recent) > 1 else 0

    def _active(self):
        return sorted(
            (key for key, settings in self.config.models.items() if settings.enabled),
            key=lambda key: -self.config.models[key].priority,
        )

    def _invalidate(self):
        self._result = None
        self._last_frame = None
        self._times.clear()
        self._effective_mode = "idle"
        for state in self._runtime.values():
            state.objects = []
            state.last_started = float("-inf")

    def _configuration_changed(self):
        self._revision += 1
        display = self.config.display
        active = self._active()
        if display.model_filter not in active:
            display.model_filter = ""
        eligible = [display.model_filter] if display.model_filter else active
        if not eligible:
            display.class_filter = ""
        elif display.class_filter and all(self._runtime[key].classes is not None for key in eligible):
            mappings = {canonical(key): canonical(value) for key, value in self.config.inference.class_mappings.items()}
            classes = {canonical(label) for key in eligible for label in self._runtime[key].classes}
            if display.class_filter not in {mappings.get(label, label) for label in classes}:
                display.class_filter = ""
        self._invalidate()

    def status(self):
        with self._state:
            active = self._active()
            return {
                "loaded": any(self._runtime[key].model is not None for key in active),
                "model": active[0] if active else None, "active_models": active,
                "error": "; ".join(f"{CATALOG[key][0]}: {self._runtime[key].error}" for key in active if self._runtime[key].error),
                "device": " / ".join(sorted({
                    self._runtime[key].device for key in active if self._runtime[key].device is not None
                })) or None,
                "type": "YOLO detection", "inference_fps": self._fps(),
            }

    def overview(self):
        with self._state:
            return {
                "models": [self._describe(key) for key in CATALOG],
                "active_models": self._active(), "inference": self.config.inference.model_dump(),
                "display": self.config.display.model_dump(), "effective_mode": self._effective_mode,
                "revision": self._revision,
                "dirty": self.config.model_dump() != self._saved,
            }

    def _describe(self, key):
        name, description, _ = CATALOG[key]
        state = self._runtime[key]
        try:
            size = self.path(key).stat().st_size
        except OSError:
            size = None
        return {
            "id": key, "name": name, "description": description, "size_bytes": size,
            "classes": state.classes, "settings": self.config.models[key].model_dump(),
            "loading": state.loading, "loaded": state.model is not None, "device": state.device,
            "error": state.error, "errors": state.errors, "runs": state.runs,
            "detections": state.detections, "average_latency_ms": round(state.latency_ms, 1) if state.runs else None,
            "last_latency_ms": state.last_latency_ms, "last_success": state.last_success,
            "last_raw_count": state.last_raw_count,
        }

    def _release(self, keys):
        for key in keys:
            state = self._runtime[key]
            state.model = None
            state.device = None
            state.retry_at = 0
            state.cpu_only = False
            state.sequential_ms = 0
            state.sequential_runs = 0
            state.error = ""
        if keys and torch.cuda.is_initialized():
            torch.cuda.empty_cache()

    def update_model(self, key: str, settings: ModelSettings):
        if key not in CATALOG:
            self.path(key)
        with self._execution:
            if settings.enabled:
                self._prepare(key)
            with self._state:
                if not settings.enabled:
                    self._release([key])
                self.config.models[key] = settings
                self._configuration_changed()

    def _prepare(self, key):
        self.path(key)
        state = self._runtime[key]
        if state.model is None:
            try:
                self._load(key, state, retain=True)
            except Exception as exc:
                self._failed(key, state, str(exc), oom=False)
                raise ValueError(f"{CATALOG[key][0]} could not load: {exc}") from exc

    def update_inference(self, settings: InferenceSettings):
        with self._execution, self._state:
            self.config.inference = settings
            self._parallel_retry = 0
            self._configuration_changed()

    def update_display(self, settings: DisplaySettings):
        if settings.model_filter and settings.model_filter not in CATALOG:
            raise ValueError("Unknown display filter model.")
        with self._state:
            self.config.display = settings

    def resource_warning(self):
        count = sum(self._describe(key)["size_bytes"] is not None for key in CATALOG)
        headroom = gpu.headroom()
        if headroom < PARALLEL_HEADROOM_MIB + max(0, count - 2) * 256:
            return "GPU headroom is limited. Enabling every checkpoint can reduce inference throughput and use CPU fallback."
        return None

    def action(self, action: str, model_id: str | None = None, confirmed: bool = False):
        with self._execution:
            if action == "enable-all" and not confirmed and (warning := self.resource_warning()):
                raise RuntimeError(warning)
            if action == "select":
                self._prepare(model_id)
            with self._state:
                if action == "save":
                    save_configuration(self.config.model_dump_json())
                    self._saved = self.config.model_dump()
                    return
                if action == "restore-defaults":
                    self.config = defaults()
                    self._release([key for key in CATALOG if not self.config.models[key].enabled])
                    self._parallel_retry = 0
                elif action in {"enable-all", "disable-all", "select"}:
                    for key, settings in self.config.models.items():
                        settings.enabled = (
                            action == "enable-all" and self._describe(key)["size_bytes"] is not None
                        ) or (action == "select" and key == model_id)
                    self._release([key for key in CATALOG if not self.config.models[key].enabled])
                elif action == "reload":
                    keys = [model_id] if model_id else self._active()
                    if model_id:
                        self.path(model_id)
                    self._release(keys)
                    for key in keys:
                        self._runtime[key].classes = None
                self._configuration_changed()
            if action == "reload":
                failed = []
                for key in keys:
                    try:
                        self._load(key, self._runtime[key], retain=self.config.models[key].enabled)
                    except Exception as exc:
                        self._failed(key, self._runtime[key], str(exc), oom=False)
                        failed.append(CATALOG[key][0])
                with self._state:
                    self._configuration_changed()
                if failed:
                    raise ValueError(f"Reload failed for {', '.join(failed)}. See model health for details.")


detector = ModelManager()
