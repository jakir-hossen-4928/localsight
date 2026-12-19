export type ConnectionState = "connecting" | "connected" | "reconnecting" | "disconnected";
export type DetectionState = "running" | "paused" | "stopped" | "unknown";
export type Severity = "info" | "warning" | "critical";
export type ViewId =
  | "overview"
  | "monitor"
  | "cameras"
  | "events"
  | "tracking"
  | "analytics"
  | "alerts"
  | "models"
  | "datasets"
  | "settings";

export interface Point {
  x: number;
  y: number;
}

export interface BoundingBox extends Point {
  width: number;
  height: number;
}

export interface Detection {
  id: string;
  trackId: string | null;
  label: string;
  classKey?: string | null;
  category: string | null;
  confidence: number | null;
  box: BoundingBox | null;
  timestamp: string;
  firstSeen: string | null;
  lastSeen: string | null;
  source: string | null;
  modelId?: string | null;
  models?: { id: string; name: string }[];
  cameraId: string | null;
  description: string | null;
  primaryFunction: string | null;
  applications: string[];
  status: string;
  trail: Point[];
}

export interface DetectionFrame {
  inferenceFps?: number | null;
  generation?: number | null;
  modelRevision?: number | null;
  rawCount?: number | null;
  fusedCount?: number | null;
  detections: Detection[];
  frameWidth: number | null;
  frameHeight: number | null;
  inferenceMs?: number | null;
  timestamp: string;
}

export interface VisionEvent {
  models?: { id: string; name: string }[];
  id: string;
  type: string;
  label: string | null;
  trackId: string | null;
  cameraName: string | null;
  confidence: number | null;
  timestamp: string;
  severity: Severity;
  message: string | null;
  model?: string | null;
}

export interface SystemMetrics {
  cameraFps: number | null;
  inferenceFps: number | null;
  latencyMs: number | null;
  gpuUtilization: number | null;
  vramUsedGb: number | null;
  vramTotalGb: number | null;
  cpuUtilization: number | null;
  cudaAvailable: boolean | null;
  timestamp: string;
}

export interface CameraStatus {
  generation?: number | null;
  id: string;
  name: string;
  source: string | null;
  connected: boolean;
  resolution: string | null;
  fps: number | null;
  streamFps?: number | null;
  width: number | null;
  height: number | null;
  rotation: Rotation;
  error: string | null;
}

export interface ModelInfo {
  id: string;
  name: string;
  version: string | null;
  active: boolean;
}

export interface BackendStatus {
  gpu?: GpuStats;
  connected: boolean;
  camera: CameraStatus | null;
  cameras: CameraStatus[];
  detectionState: DetectionState;
  modelName: string | null;
  models: ModelInfo[];
  gpuName: string | null;
  backendVersion: string | null;
  detector: string | null;
  modelLoaded: boolean;
  detectorError: string | null;
  device: string | null;
  modelType: string | null;
  cudaAvailable: boolean | null;
  canDeleteHistoryItem: boolean;
}

export interface GpuStats {
  name: string | null;
  cuda_available: boolean | null;
  utilization: number | null;
  temperature: number | null;
  total_mib: number | null;
  free_mib: number | null;
  used_mib: number | null;
  allocated_mib: number | null;
  reserved_mib: number | null;
}

export interface ModelSettings {
  enabled: boolean;
  confidence: number;
  iou: number;
  interval_ms: number;
  priority: number;
  color: string;
}

export interface ManagedModel {
  id: string;
  name: string;
  description: string;
  size_bytes: number | null;
  classes: string[] | null;
  settings: ModelSettings;
  loading: boolean;
  loaded: boolean;
  device: string | null;
  error: string;
  errors: number;
  runs: number;
  detections: number;
  average_latency_ms: number | null;
  last_latency_ms?: number | null;
  last_success?: string | null;
  last_raw_count?: number;
}

export interface InferenceSettings {
  mode: "smart" | "sequential" | "parallel";
  merge_iou: number;
  class_mappings: Record<string, string>;
}

export interface DisplaySettings {
  show_boxes: boolean;
  show_tracking: boolean;
  show_confidence: boolean;
  show_models: boolean;
  model_filter: string;
  class_filter: string;
  minimum_confidence: number;
}

export interface ModelOverview {
  revision?: number;
  models: ManagedModel[];
  active_models: string[];
  inference: InferenceSettings;
  display: DisplaySettings;
  effective_mode: string;
  dirty: boolean;
}

export type Rotation = 0 | 90 | 180 | 270;

export interface VisionSettings {
  baseUrl: string;
  streamPath: string;
  confidenceThreshold: number;
  pollingMs: number;
  cameraSource: string;
  showBoxes: boolean;
  showTracking: boolean;
  showTrails: boolean;
  soundEnabled: boolean;
  mirror: boolean;
  rotation: Rotation;
}

export interface AlertRules {
  personDetected: boolean;
  selectedObject: boolean;
  selectedObjectLabel: string;
  objectDisappeared: boolean;
  cameraDisconnected: boolean;
}

export interface AlertItem extends VisionEvent {
  dismissed: boolean;
}

export interface MetricSample extends SystemMetrics {
  timestamp: string;
}
