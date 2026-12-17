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
| POST | `/api/detect` | Optional numeric `confidence` query, default `0.35` | `{objects, frame_width, frame_height, inference_ms, model}` |
| GET | `/api/history` | None | `{items}`, up to 150 records newest first |
| DELETE | `/api/history` | Optional positive integer `id` query | `{ok: true}`. With `id` it removes that record. Without `id` it clears all history. |
| POST | `/api/model` | `{path: string}` | `{ok: true, model}` |

FastAPI also serves `/openapi.json`, `/docs`, `/docs/oauth2-redirect`, and `/redoc`. React deep links use `/monitor`, `/cameras`, `/events`, `/tracking`, `/analytics`, `/alerts`, `/models`, `/datasets`, and `/settings`. Unknown API paths return 404.

## Response fields and state

- `camera` contains `id`, `name`, `connected`, `source`, `fps`, `error`, `frame_id`, `width`, `height`, and `rotation`. Webcam indices are strings such as `"0"`. HTTP(S) camera URLs are also accepted. Rotation changes the frames used by MJPEG, detection, together.
- `detector` contains `loaded`, `model`, `error`, `type`, and `device`. `gpu` contains `cuda_available` and `name`. `models` contains project-relative checkpoint paths found at the root or inside `models/`. Settings can also load other project-local `.pt` paths. Selection loads on the next detection.
- A detection object has `name`, numeric `confidence`, a session `track_id`, and `box: [x1, y1, x2, y2]` in pixels of the rotated frame. YOLO clamps the confidence setting to 0.05–0.95. The dashboard scales the boxes into the image's contained rectangle. Browser mirroring flips both the preview and box positions. The preview and detection calls are separate HTTP requests, so a moving object may advance between the analyzed frame and the displayed frame.
- A history record has `id`, `detected_at` (UTC ISO 8601), `object_name`, `confidence`, `model`, and `camera_name`. Polling detections writes history with the existing 15-second per-label deduplication. Search, date filtering, sorting and CSV export run in the browser on the returned records.
- API errors use `{detail: string}` for application errors and FastAPI's validation array for 422. A disconnected camera yields 409 for video and detection. Camera connection errors return 400. Missing project weights and missing history IDs return 404. Inference errors return 500.

## Video and polling

Use an image element pointed at `/api/camera/stream.mjpg`. The response is `multipart/x-mixed-replace; boundary=frame`. Each part starts with `--frame`, a `Content-Type: image/jpeg` line and a `Content-Length` line, a blank line, then the JPEG bytes. The server owns the camera. The dashboard polls detection only when started, avoids overlapping requests, pauses in hidden tabs, and backs off after failures.

The API uses HTTP polling and supports one camera slot. Tracking IDs are assigned in memory and last while objects can be matched across nearby frames. The tracking view lists real objects from the latest response. Analytics uses real history and measured inference duration. No backend authentication is defined, so the launcher binds to loopback.
