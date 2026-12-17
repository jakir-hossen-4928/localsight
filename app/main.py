from __future__ import annotations

import time
from functools import lru_cache
from pathlib import Path
from typing import Annotated, Literal

import cv2
from fastapi import FastAPI, HTTPException, Query
from fastapi.responses import FileResponse, Response, StreamingResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field
from starlette.concurrency import run_in_threadpool

from .camera import camera
from .database import clear_history, get_history, init_db, save_detections
from .detector import detector

ROOT = Path(__file__).resolve().parent.parent
FRONTEND = ROOT / "frontend" / "dist"
FRONTEND_PAGES = {"monitor", "cameras", "events", "tracking", "analytics", "alerts", "models", "settings", "datasets"}
app = FastAPI(title="LocalSight", version="1.0.0")
app.mount("/assets", StaticFiles(directory=FRONTEND / "assets", check_dir=False), name="frontend-assets")


class CameraConnectRequest(BaseModel):
    url: str = Field(min_length=1, max_length=500)


class CameraRotationRequest(BaseModel):
    degrees: Literal[0, 90, 180, 270]


class ModelRequest(BaseModel):
    path: str = Field(min_length=1, max_length=300)


@app.on_event("startup")
def startup() -> None:
    init_db()


@app.get("/")
def home():
    index = FRONTEND / "index.html"
    if not index.is_file():
        raise HTTPException(status_code=503, detail="Frontend build missing. Run Start-AIVision.ps1.")
    return FileResponse(index, headers={"Cache-Control": "no-cache"})


@lru_cache(maxsize=1)
def cuda_status() -> dict:
    import torch

    available = torch.cuda.is_available()
    return {"cuda_available": available, "name": torch.cuda.get_device_name(0) if available else None}


@app.get("/api/status")
def status():
    detector_status = detector.status()
    paths = set(ROOT.glob("*.pt")) | set((ROOT / "models").rglob("*.pt"))
    models = sorted(
        path.relative_to(ROOT).as_posix()
        for path in paths if path.is_file() and path.resolve().is_relative_to(ROOT)
    )
    return {
        "camera": camera.status(),
        "detector": {**detector_status, "device": "cuda:0", "type": "YOLO detection"},
        "models": models,
        "gpu": cuda_status(),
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
async def detect_objects(confidence: float = 0.35):
    try:
        result = await run_in_threadpool(detector.predict_camera, camera, confidence)
        if result is not None:
            save_detections(result["objects"], result["model"])
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"YOLO detection failed: {exc}") from exc
    if result is None:
        raise HTTPException(status_code=409, detail="Connect a camera first.")
    return result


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
    if requested == "yolo11n.pt":
        detector.set_model(requested)
        return {"ok": True, "model": requested}
    candidate = (ROOT / requested).resolve()
    try:
        candidate.relative_to(ROOT.resolve())
    except ValueError:
        raise HTTPException(status_code=400, detail="The model path must be inside the project folder.")
    if not candidate.is_file() or candidate.suffix.lower() != ".pt":
        raise HTTPException(status_code=404, detail="The .pt model file was not found.")
    detector.set_model(str(candidate))
    return {"ok": True, "model": requested}


@app.get("/{page}", include_in_schema=False)
def dashboard_page(page: str):
    if page in FRONTEND_PAGES:
        return home()
    if page in {"localsight.svg", "robots.txt"}:
        asset = FRONTEND / page
        if asset.is_file():
            return FileResponse(asset)
    raise HTTPException(status_code=404, detail="Not found")
