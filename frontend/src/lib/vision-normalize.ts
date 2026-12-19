import type {
  BackendStatus,
  BoundingBox,
  CameraStatus,
  Detection,
  DetectionFrame,
  DetectionState,
  ModelInfo,
  Point,
  Severity,
  SystemMetrics,
  VisionEvent,
} from "./vision-types";

type UnknownRecord = Record<string, unknown>;

function record(value: unknown): UnknownRecord {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as UnknownRecord)
    : {};
}

function first(source: UnknownRecord, keys: string[]): unknown {
  for (const key of keys) {
    if (source[key] !== undefined && source[key] !== null) return source[key];
  }
  return undefined;
}

function text(value: unknown): string | null {
  return typeof value === "string" && value.trim()
    ? value
    : typeof value === "number"
      ? String(value)
      : null;
}

function numberValue(value: unknown): number | null {
  const parsed =
    typeof value === "number" ? value : typeof value === "string" ? Number(value) : NaN;
  return Number.isFinite(parsed) ? parsed : null;
}

function boolValue(value: unknown): boolean | null {
  if (typeof value === "boolean") return value;
  if (value === 1 || value === "1" || value === "true") return true;
  if (value === 0 || value === "0" || value === "false") return false;
  return null;
}

function timestamp(value: unknown): string {
  const candidate = text(value);
  const parsed = candidate ? new Date(candidate) : new Date();
  return Number.isNaN(parsed.getTime()) ? new Date().toISOString() : parsed.toISOString();
}

function nullableTimestamp(value: unknown): string | null {
  const candidate = text(value);
  if (!candidate) return null;
  const parsed = new Date(candidate);
  return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString();
}

function confidenceValue(value: unknown): number | null {
  const confidence = numberValue(value);
  if (confidence === null) return null;
  const normalized = confidence > 1 && confidence <= 100 ? confidence / 100 : confidence;
  return Math.max(0, Math.min(1, normalized));
}

function normalizePoint(value: unknown): Point | null {
  if (Array.isArray(value)) {
    const x = numberValue(value[0]);
    const y = numberValue(value[1]);
    return x === null || y === null ? null : { x, y };
  }
  const source = record(value);
  const x = numberValue(first(source, ["x", "cx", "center_x"]));
  const y = numberValue(first(source, ["y", "cy", "center_y"]));
  return x === null || y === null ? null : { x, y };
}

export function normalizeBox(
  value: unknown,
  frameWidth: number | null,
  frameHeight: number | null,
): BoundingBox | null {
  let x: number | null = null;
  let y: number | null = null;
  let width: number | null = null;
  let height: number | null = null;
  let normalized = false;

  if (Array.isArray(value) && value.length >= 4) {
    const x1 = numberValue(value[0]);
    const y1 = numberValue(value[1]);
    const x2 = numberValue(value[2]);
    const y2 = numberValue(value[3]);
    x = x1;
    y = y1;
    width = x1 !== null && x2 !== null ? x2 - x1 : null;
    height = y1 !== null && y2 !== null ? y2 - y1 : null;
  } else {
    const source = record(value);
    normalized = boolValue(first(source, ["normalized", "is_normalized"])) ?? false;
    x = numberValue(first(source, ["x", "left", "xmin", "x1"]));
    y = numberValue(first(source, ["y", "top", "ymin", "y1"]));
    width = numberValue(first(source, ["width", "w"]));
    height = numberValue(first(source, ["height", "h"]));
    if (width === null) {
      const right = numberValue(first(source, ["right", "xmax", "x2"]));
      width = x !== null && right !== null ? right - x : null;
    }
    if (height === null) {
      const bottom = numberValue(first(source, ["bottom", "ymax", "y2"]));
      height = y !== null && bottom !== null ? bottom - y : null;
    }
  }

  if (x === null || y === null || width === null || height === null || width < 0 || height < 0)
    return null;
  if (!normalized) {
    if (!frameWidth || !frameHeight) return null;
    x /= frameWidth;
    y /= frameHeight;
    width /= frameWidth;
    height /= frameHeight;
  }
  return {
    x: Math.max(0, Math.min(1, x)),
    y: Math.max(0, Math.min(1, y)),
    width: Math.max(0, Math.min(1 - x, width)),
    height: Math.max(0, Math.min(1 - y, height)),
  };
}

function modelSources(value: unknown) {
  return Array.isArray(value)
    ? value.flatMap((item) => {
        const source = record(item);
        const id = text(source["model_id"]);
        const name = text(source["source_model"]);
        return id && name ? [{ id, name }] : [];
      })
    : [];
}

function normalizeDetection(
  value: unknown,
  frameWidth: number | null,
  frameHeight: number | null,
): Detection {
  const source = record(value);
  const boxValue = first(source, ["box", "bbox", "bounding_box", "xyxy"]);
  const detectedAt = timestamp(first(source, ["timestamp", "detected_at", "time"]));
  const label =
    text(first(source, ["label", "class_name", "object_name", "name", "class"])) ??
    "Unknown object";
  const trackId = text(first(source, ["track_id", "trackId", "tracking_id"]));
  const id = text(first(source, ["detection_id", "event_id", "id"])) ?? trackId ?? label;
  const trailValue = first(source, ["trail", "history", "center_history"]);
  const trail = Array.isArray(trailValue)
    ? trailValue.map(normalizePoint).filter((point): point is Point => point !== null)
    : [];
  const applications = first(source, ["applications", "common_applications"]);

  return {
    id,
    trackId,
    label,
    classKey: text(source["class_key"]),
    category: text(first(source, ["category", "object_category"])),
    confidence: confidenceValue(first(source, ["confidence", "score", "probability"])),
    box: normalizeBox(boxValue, frameWidth, frameHeight),
    timestamp: detectedAt,
    firstSeen: nullableTimestamp(first(source, ["first_seen", "first_detected"])),
    lastSeen: nullableTimestamp(first(source, ["last_seen", "last_detected"])) ?? detectedAt,
    source: text(first(source, ["source_model", "source", "detection_source"])),
    modelId: text(source["model_id"]),
    models: modelSources(source["sources"]),
    cameraId: text(first(source, ["camera_id", "cameraId"])),
    description: text(first(source, ["description", "ai_description"])),
    primaryFunction: text(first(source, ["primary_function", "function"])),
    applications: Array.isArray(applications)
      ? applications.map(text).filter((item): item is string => item !== null)
      : [],
    status: text(first(source, ["status", "track_status"])) ?? "active",
    trail,
  };
}

export function normalizeDetectionFrame(payload: unknown): DetectionFrame {
  if (Array.isArray(payload)) {
    return {
      detections: payload.map((item) => normalizeDetection(item, null, null)),
      frameWidth: null,
      frameHeight: null,
      timestamp: new Date().toISOString(),
    };
  }
  const source = record(payload);
  const frameWidth = numberValue(first(source, ["frame_width", "width", "image_width"]));
  const frameHeight = numberValue(first(source, ["frame_height", "height", "image_height"]));
  const values = first(source, ["detections", "objects", "tracks", "results"]);
  const detections = Array.isArray(values)
    ? values.map((item, index) => {
        const detection = normalizeDetection(item, frameWidth, frameHeight);
        return { ...detection, id: `${detection.id}-${index}` };
      })
    : first(source, ["label", "class_name", "object_name", "bbox"]) !== undefined
      ? [normalizeDetection(source, frameWidth, frameHeight)]
      : [];
  return {
    detections,
    frameWidth,
    frameHeight,
    inferenceMs: numberValue(source["inference_ms"]),
    inferenceFps: numberValue(source["inference_fps"]),
    generation: numberValue(source["generation"]),
    modelRevision: numberValue(source["model_revision"]),
    rawCount: numberValue(source["raw_count"]),
    fusedCount: numberValue(source["fused_count"]),
    timestamp: timestamp(first(source, ["timestamp", "frame_timestamp", "time"])),
  };
}

export function normalizeEvent(payload: unknown): VisionEvent {
  const source = record(payload);
  const type = text(first(source, ["type", "event_type", "event"])) ?? "detection";
  const detectedAt = timestamp(first(source, ["detected_at", "timestamp", "created_at", "time"]));
  const label = text(first(source, ["label", "object_name", "class_name", "object"]));
  const trackId = text(first(source, ["track_id", "tracking_id"]));
  const id =
    text(first(source, ["event_id", "id"])) ??
    `${type}-${trackId ?? label ?? "system"}-${detectedAt}`;
  const severityText = text(first(source, ["severity", "level"]))?.toLowerCase();
  const severity: Severity =
    severityText === "critical" || severityText === "error"
      ? "critical"
      : severityText === "warning" || severityText === "warn"
        ? "warning"
        : "info";
  return {
    id,
    type,
    label,
    trackId,
    cameraName: text(first(source, ["camera_name", "camera", "camera_id"])),
    confidence: confidenceValue(first(source, ["confidence", "score"])),
    timestamp: detectedAt,
    severity,
    message: text(first(source, ["message", "description", "detail"])),
    model: text(first(source, ["model", "model_name"])),
    models: modelSources(source["sources"]),
  };
}

export function normalizeEvents(payload: unknown): VisionEvent[] {
  if (Array.isArray(payload)) return payload.map(normalizeEvent);
  const source = record(payload);
  const events = first(source, ["events", "items", "results", "data"]);
  return Array.isArray(events) ? events.map(normalizeEvent) : [];
}

function normalizeCamera(payload: unknown): CameraStatus {
  const source = record(payload);
  const width = numberValue(first(source, ["width", "frame_width"]));
  const height = numberValue(first(source, ["height", "frame_height"]));
  const state = text(first(source, ["status", "state"]))?.toLowerCase();
  const rotation = numberValue(source["rotation"]);
  return {
    id: text(first(source, ["camera_id", "id"])) ?? "droidcam-01",
    generation: numberValue(source["generation"]),
    name: text(first(source, ["name", "camera_name"])) ?? "DroidCam",
    source: text(first(source, ["source", "url", "stream_url"])),
    connected:
      boolValue(first(source, ["connected", "is_connected", "online"])) ??
      (state === "connected" || state === "online" || state === "active"),
    resolution:
      text(first(source, ["resolution"])) ?? (width && height ? `${width}×${height}` : null),
    fps: numberValue(first(source, ["fps", "camera_fps"])),
    streamFps: numberValue(source["stream_fps"]),
    width,
    height,
    rotation: rotation === 90 || rotation === 180 || rotation === 270 ? rotation : 0,
    error: text(source["error"]),
  };
}

export function normalizeStatus(payload: unknown): BackendStatus {
  const source = record(payload);
  const cameraPayload = first(source, ["camera", "active_camera"]);
  const camerasPayload = first(source, ["cameras", "camera_list"]);
  const cameras = Array.isArray(camerasPayload) ? camerasPayload.map(normalizeCamera) : [];
  const camera = cameraPayload ? normalizeCamera(cameraPayload) : (cameras[0] ?? null);
  const detectionText = text(
    first(source, ["detection_state", "detection_status", "state"]),
  )?.toLowerCase();
  const detectionRunning = boolValue(first(source, ["detection_running", "detecting"]));
  const detectionState: DetectionState =
    detectionText === "running" || detectionText === "active" || detectionRunning === true
      ? "running"
      : detectionText === "paused"
        ? "paused"
        : detectionText === "stopped" || detectionRunning === false
          ? "stopped"
          : "unknown";
  const detectorValue = first(source, ["detector", "detector_info"]);
  const detector = record(detectorValue);
  const modelsPayload =
    first(source, ["models", "available_models"]) ??
    first(detector, ["models", "available_models"]);
  const activeModel =
    text(first(source, ["model_name", "active_model", "model"])) ??
    text(first(detector, ["model", "path", "name"])) ??
    text(detectorValue);
  const models: ModelInfo[] = Array.isArray(modelsPayload)
    ? modelsPayload.map((item) => {
        if (typeof item === "string") {
          const activePath = activeModel?.replaceAll("\\", "/").toLowerCase();
          const path = item.toLowerCase();
          return {
            id: item,
            name: item.split("/").at(-1) ?? item,
            version: null,
            active: activePath === path || activePath?.endsWith(`/${path}`) === true,
          };
        }
        const model = record(item);
        const name = text(first(model, ["name", "id", "model"])) ?? "Unnamed model";
        return {
          id: text(first(model, ["id", "path"])) ?? name,
          name,
          version: text(first(model, ["version"])),
          active: boolValue(first(model, ["active", "selected"])) ?? name === activeModel,
        };
      })
    : [];
  const gpu = record(first(source, ["gpu", "gpu_info"]));
  return {
    connected: true,
    camera,
    cameras: cameras.length ? cameras : camera ? [camera] : [],
    detectionState,
    modelName: activeModel,
    models,
    gpuName: text(first(gpu, ["name", "model"])) ?? text(first(source, ["gpu_name"])),
    gpu: {
      name: text(gpu["name"]),
      cuda_available: boolValue(gpu["cuda_available"]),
      utilization: numberValue(gpu["utilization"]),
      temperature: numberValue(gpu["temperature"]),
      total_mib: numberValue(gpu["total_mib"]),
      free_mib: numberValue(gpu["free_mib"]),
      used_mib: numberValue(gpu["used_mib"]),
      allocated_mib: numberValue(gpu["allocated_mib"]),
      reserved_mib: numberValue(gpu["reserved_mib"]),
    },
    backendVersion: text(first(source, ["version", "backend_version"])),
    detector: text(first(detector, ["name", "model", "path"])) ?? text(detectorValue),
    modelLoaded: detector["loaded"] === true,
    detectorError: text(detector["error"]),
    device: text(detector["device"]),
    modelType: text(detector["type"]),
    cudaAvailable: boolValue(gpu["cuda_available"]),
    canDeleteHistoryItem: source["history_delete_by_id"] === true,
  };
}

export function normalizeMetrics(payload: unknown): SystemMetrics {
  const outer = record(payload);
  const source = { ...outer, ...record(first(outer, ["metrics", "system", "data"])) };
  const gpu = record(first(source, ["gpu", "gpu_info"]));
  const vramUsed =
    numberValue(first(gpu, ["vram_used_gb", "memory_used_gb"])) ??
    numberValue(first(source, ["vram_used_gb"]));
  const vramTotal =
    numberValue(first(gpu, ["vram_total_gb", "memory_total_gb"])) ??
    numberValue(first(source, ["vram_total_gb"]));
  const vramUsedMb = numberValue(first(gpu, ["memory_used_mb", "vram_used_mb"]));
  const vramTotalMb = numberValue(first(gpu, ["memory_total_mb", "vram_total_mb"]));
  return {
    cameraFps: numberValue(first(source, ["camera_fps", "fps_camera"])),
    inferenceFps: numberValue(first(source, ["inference_fps", "ai_fps", "detection_fps"])),
    latencyMs: numberValue(first(source, ["latency_ms", "inference_latency_ms", "latency"])),
    gpuUtilization:
      numberValue(first(gpu, ["utilization", "usage", "gpu_utilization"])) ??
      numberValue(first(source, ["gpu_utilization", "gpu_usage"])),
    vramUsedGb: vramUsed ?? (vramUsedMb === null ? null : vramUsedMb / 1024),
    vramTotalGb: vramTotal ?? (vramTotalMb === null ? null : vramTotalMb / 1024),
    cpuUtilization: numberValue(first(source, ["cpu_usage", "cpu_utilization", "cpu_percent"])),
    cudaAvailable: boolValue(first(source, ["cuda_available", "cuda"])),
    timestamp: timestamp(first(source, ["timestamp", "time"])),
  };
}
