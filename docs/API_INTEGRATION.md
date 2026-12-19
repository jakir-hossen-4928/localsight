# FastAPI integration

Production serves React and the API on `http://127.0.0.1:8000`. Development uses Vite on `http://localhost:5173` with its `/api` proxy targeting `http://127.0.0.1:8000`. Set `VISION_PROXY_TARGET` for a different development backend. Set `VITE_API_BASE_URL` at build time, or use Settings, to configure a browser API origin. Direct cross-origin use requires the target to allow that browser origin. This project uses same-origin requests and does not enable wildcard CORS.

## Routes

| Method | Path | Request | Success response |
| --- | --- | --- | --- |
| GET | `/` | None | React HTML |
| GET | `/api/status` | None | `{camera, detector, models, gpu, history_delete_by_id}` |
| POST | `/api/camera/connect` | `{url: string}` | `{ok: true, camera}` |
| POST | `/api/camera/disconnect` | None | `{ok: true}` |
| POST | `/api/camera/rotation` | `{degrees: 0\|90\|180\|270}` | `{camera}` |
| GET | `/api/camera/stream.mjpg` | None | HTTP multipart JPEG stream |
| POST | `/api/detect` | Optional `confidence` (0–1 display result floor), `continuous` and `poll_ms` | `{objects, frame_width, frame_height, inference_ms, inference_fps, timestamp, model, generation}` |
| GET | `/api/history` | None | `{items}`, up to 150 records newest first |
| DELETE | `/api/history` | Optional positive integer `id` query | `{ok: true}`. With `id` it removes that record. Without `id` it clears all history. |
| POST | `/api/model` | `{path: string}` | Legacy single-model selection, `{ok: true, model}` |
| GET | `/api/models` | None | Model catalog, active IDs, classes, health, performance, configuration and effective scheduler mode |
| PUT | `/api/models/{model_id}` | Full `settings` object from the matching catalog entry, with changes applied | Updated model overview |
| GET | `/api/models/enable-all-check` | None | `{warning: string or null}` |
| POST | `/api/models/actions/{action}` | `enable-all`, `disable-all`, `reload`, `restore-defaults`, `save` or `select`. Select requires `model_id` and activates that model alone. Reload accepts optional `model_id`. Enable all accepts optional `confirmed=true` | Updated model overview |
| PUT | `/api/inference` | `{mode, merge_iou, class_mappings}` | Updated model overview |
| PUT | `/api/inference/display` | Full `display` object from the overview, with changes applied | Updated model overview |
| GET | `/api/gpu` | None | System GPU telemetry from NVIDIA and separate PyTorch process memory figures |

FastAPI also serves `/openapi.json`, `/docs`, `/docs/oauth2-redirect`, and `/redoc`. React deep links use `/monitor`, `/cameras`, `/events`, `/tracking`, `/analytics`, `/alerts`, `/models`, `/datasets`, and `/settings`. Unknown API paths return 404.

## Response fields and state

- `camera` contains `id`, `name`, `connected`, `source`, `fps`, `error`, `frame_id`, `width`, `height`, and `rotation`. Webcam indices are strings such as `"0"`. HTTP(S) camera URLs are also accepted. Rotation changes the frames used by MJPEG, detection, together.
- `detector` retains `loaded`, `model`, `error`, `type` and `device` and includes `active_models` and `inference_fps`. `model` is the highest-priority active model ID. The model catalog lists five trusted project-local paths and dynamically reads classes from installed weights. Add trusted checkpoints to `app/model_config.py` to extend the catalog.
- Detections include the checkpoint's original `name`, canonical `class_key`, `confidence`, `box` in rotated-frame pixels, `source_model`, `model_id`, `camera_id`, a UTC capture `timestamp`, `track_id` and all contributing `sources`. Fusion uses class aliases and IoU. Priority chooses the representative box and confidence. The browser scales and mirrors boxes with the preview and uses the camera generation and model revision to reject stale overlays.
- Detection frames report `raw_count` after each model's confidence threshold and NMS, plus `fused_count` after cross-model merging. Model health includes the last successful inference time, its latency and its raw detection count.
- History retains legacy fields and includes source IDs, contributors, camera ID and track ID for new records. One track writes at most one event every 15 seconds. Additional contributing models update the existing event. Separate tracks of the same class get separate events.
- System VRAM fields `total_mib`, `used_mib` and `free_mib` come from `nvidia-smi`, as do utilization and temperature. `allocated_mib` and `reserved_mib` are PyTorch process memory. Unmeasurable metrics are null.
- API errors use `{detail: string}` or FastAPI's validation array for 422. A disconnected camera yields 409 for video and detection. Enable All can return 409 when resources are limited. Camera connection errors return 400. Unknown checkpoints and history IDs return 404. Individual inference failures appear in model health and leave the remaining models operational.

## Video and polling

Use an image element pointed at `/api/camera/stream.mjpg`. The response is `multipart/x-mixed-replace; boundary=frame`. The camera reader publishes the latest frame independently of inference. `camera.fps` measures capture and `camera.stream_fps` measures JPEG delivery from the backend. A regular detection request analyzes the latest eligible frame. Dashboard polling with `continuous=true` renews a short inference lease and reads the last completed result. Polling pauses when the dashboard is hidden. The lease expires after polling stops. Independently scheduled results stay visible until refreshed or expired, so boxes on fast-moving objects can lag the MJPEG preview.

Smart Auto and Parallel warm models sequentially, then consider pairs based on free CUDA memory and measured GPU load. A parallel trial that fails or gives insufficient speedup returns to sequential operation during cooldown. Low-memory workloads can fall back to CPU. One model's CUDA out-of-memory error releases that model's GPU state and keeps it on CPU until it is reloaded. Disabling a model releases its weights.

Settings take effect on apply. Save Configuration persists the current model, inference and display settings in SQLite. Restore Default Configuration stages the defaults, and Save Configuration makes that change durable. Per-model performance counters cover the current backend session.

The API uses HTTP polling and supports one camera slot. Tracking IDs are assigned in memory and last while objects can be matched across nearby frames. The tracking view lists real objects from the latest response. Analytics uses real history and measured inference duration. No backend authentication is defined, so the launcher binds to loopback.
