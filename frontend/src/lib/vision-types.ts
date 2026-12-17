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
  category: string | null;
  confidence: number | null;
  box: BoundingBox | null;
  timestamp: string;
  firstSeen: string | null;
  lastSeen: string | null;
  source: string | null;
  cameraId: string | null;
  description: string | null;
  primaryFunction: string | null;
  applications: string[];
  status: string;
  trail: Point[];
}

export interface DetectionFrame {
  detections: Detection[];
  frameWidth: number | null;
  frameHeight: number | null;
  inferenceMs?: number | null;
  timestamp: string;
}

export interface VisionEvent {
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
  id: string;
  name: string;
  source: string | null;
  connected: boolean;
  resolution: string | null;
  fps: number | null;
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
