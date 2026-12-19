from __future__ import annotations

import time
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Annotated, Literal

import cv2
from fastapi import FastAPI, HTTPException, Query
from fastapi.responses import FileResponse, Response, StreamingResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field
from starlette.concurrency import run_in_threadpool

from .camera import camera
from .database import clear_history, get_history, init_db
from .detector import detector
from .gpu import gpu
from .model_config import DisplaySettings, InferenceSettings, ModelSettings

ROOT = Path(__file__).resolve().parent.parent
FRONTEND = ROOT / "frontend" / "dist"
FRONTEND_PAGES = {"monitor", "cameras", "events", "tracking", "analytics", "alerts", "models", "settings", "datasets"}


@asynccontextmanager
async def lifespan(app: FastAPI):
    init_db()
    detector.restore_saved()
    detector.start(camera)
    try:
        yield
    finally:
        await run_in_threadpool(detector.stop)
        await run_in_threadpool(camera.disconnect)


app = FastAPI(title="LocalSight", version="1.1.0", lifespan=lifespan)
app.mount("/assets", StaticFiles(directory=FRONTEND / "assets", check_dir=False), name="frontend-assets")


class CameraConnectRequest(BaseModel):
    url: str = Field(min_length=1, max_length=500)


class CameraRotationRequest(BaseModel):
    degrees: Literal[0, 90, 180, 270]


class ModelRequest(BaseModel):
    path: str = Field(min_length=1, max_length=300)


@app.get("/")
def home():
    index = FRONTEND / "index.html"
    if not index.is_file():
        raise HTTPException(status_code=503, detail="Frontend build missing. Run Start-AIVision.ps1.")
    return FileResponse(index, headers={"Cache-Control": "no-cache"})


@app.get("/api/status")
def status():
    overview = detector.overview()
    return {
        "camera": camera.status(),
        "detector": detector.status(),
        "models": [item["id"] for item in overview["models"] if item["size_bytes"] is not None],
        "gpu": gpu.status(),
        "history_delete_by_id": True,
    }


@app.post("/api/camera/connect")
async def connect_camera(body: CameraConnectRequest):
    try:
        result = await run_in_threadpool(camera.connect, body.url)
        return {"ok": True, "camera": result}
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.post("/api/camera/disconnect")
def disconnect_camera():
    camera.disconnect()
    return {"ok": True}


@app.post("/api/camera/rotation")
def rotate_camera(body: CameraRotationRequest):
    camera.set_rotation(body.degrees)
    return {"camera": camera.status()}


def mjpeg_frames():
    last_frame = None
    while True:
        frame, frame_id, _, generation = camera.get_frame()
        if frame is None:
            if not camera.status()["connected"]:
                break
            time.sleep(0.05)
            continue
        frame_key = (generation, frame_id)
        if frame_key == last_frame:
            time.sleep(0.02)
            continue
        last_frame = frame_key
        ok, encoded = cv2.imencode(".jpg", frame, [cv2.IMWRITE_JPEG_QUALITY, 82])
        if not ok:
            continue
        data = encoded.tobytes()
        camera.record_stream_frame(generation, frame_id)
        yield b"--frame\r\nContent-Type: image/jpeg\r\nContent-Length: " + str(len(data)).encode() + b"\r\n\r\n" + data + b"\r\n"
        time.sleep(0.04)


@app.get(
    "/api/camera/stream.mjpg",
    response_class=Response,
    responses={200: {"content": {"multipart/x-mixed-replace": {}}}, 409: {"description": "Camera disconnected"}},
)
def camera_stream():
    if not camera.status()["connected"]:
        raise HTTPException(status_code=409, detail="Camera is not connected")
    return StreamingResponse(
        mjpeg_frames(),
        media_type="multipart/x-mixed-replace; boundary=frame",
        headers={"Cache-Control": "no-store, no-cache, must-revalidate", "Pragma": "no-cache"},
    )


@app.post("/api/detect")
def detect_objects(
    confidence: Annotated[float | None, Query(ge=0, le=1)] = None,
    continuous: bool = False,
    poll_ms: Annotated[int, Query(ge=100, le=5000)] = 300,
):
    try:
        result = detector.subscribe(camera, poll_ms) if continuous else detector.predict_camera(camera)
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"YOLO detection failed: {exc}") from exc
    if result is None:
        raise HTTPException(status_code=409, detail="Connect a camera first.")
    if confidence is None:
        return result
    return {**result, "objects": [item for item in result["objects"] if item["confidence"] >= confidence]}


@app.get("/api/history")
def history():
    return {"items": [{**record, "camera_name": camera.name} for record in get_history(150)]}


@app.delete("/api/history")
def delete_history(record_id: Annotated[int | None, Query(alias="id", gt=0)] = None):
    if not clear_history(record_id):
        raise HTTPException(status_code=404, detail="Detection record not found.")
    return {"ok": True}


@app.post("/api/model")
def set_model(body: ModelRequest):
    requested = body.path.strip()
    model_action("select", requested)
    return {"ok": True, "model": requested}


def model_action(action: str, model_id: str | None = None, confirmed: bool = False):
    try:
        detector.action(action, model_id, confirmed)
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except RuntimeError as exc:
        if action != "enable-all":
            raise
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    return detector.overview()


@app.get("/api/models")
def models():
    return detector.overview()


@app.get("/api/models/enable-all-check")
def enable_all_check():
    return {"warning": detector.resource_warning()}


@app.put("/api/models/{model_id:path}")
def update_model(model_id: str, settings: ModelSettings):
    try:
        detector.update_model(model_id, settings)
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    return detector.overview()


@app.post("/api/models/actions/{action}")
def configure_models(
    action: Literal["enable-all", "disable-all", "reload", "restore-defaults", "save", "select"],
    model_id: str | None = None,
    confirmed: bool = False,
):
    if action == "select" and not model_id:
        raise HTTPException(status_code=422, detail="Select requires a model ID.")
    if action not in {"reload", "select"} and model_id is not None:
        raise HTTPException(status_code=422, detail="A model ID is only accepted for reload or select.")
    return model_action(action, model_id, confirmed)


@app.put("/api/inference")
def update_inference(settings: InferenceSettings):
    detector.update_inference(settings)
    return detector.overview()


@app.put("/api/inference/display")
def update_display(settings: DisplaySettings):
    try:
        detector.update_display(settings)
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    return detector.overview()


@app.get("/api/gpu")
def gpu_stats():
    return gpu.status()


@app.get("/{page}", include_in_schema=False)
def dashboard_page(page: str):
    if page in FRONTEND_PAGES:
        return home()
    if page in {"localsight.svg", "robots.txt"}:
        asset = FRONTEND / page
        if asset.is_file():
            return FileResponse(asset)
    raise HTTPException(status_code=404, detail="Not found")
