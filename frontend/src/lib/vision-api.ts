import { normalizeDetectionFrame, normalizeEvents, normalizeStatus } from "./vision-normalize";
import type {
  BackendStatus,
  DetectionFrame,
  DisplaySettings,
  InferenceSettings,
  ModelOverview,
  ModelSettings,
  Rotation,
  VisionEvent,
  VisionSettings,
} from "./vision-types";

export const DEFAULT_SETTINGS: VisionSettings = {
  baseUrl: import.meta.env["VITE_API_BASE_URL"] ?? "",
  streamPath: "/api/camera/stream.mjpg",
  confidenceThreshold: 0.35,
  pollingMs: 300,
  cameraSource: "0",
  showBoxes: true,
  showTracking: false,
  showTrails: false,
  soundEnabled: false,
  mirror: false,
  rotation: 0,
};

export class VisionApiError extends Error {
  constructor(
    message: string,
    public readonly status: number | null = null,
  ) {
    super(message);
    this.name = "VisionApiError";
  }
}

function cleanBaseUrl(value: string): string {
  return value.trim().replace(/\/+$/, "");
}

function cleanPath(value: string): string {
  return value.trim().startsWith("/") ? value.trim() : `/${value.trim()}`;
}

async function parseResponse(response: Response): Promise<unknown> {
  const body = await response.text();
  if (!body) return null;
  try {
    return JSON.parse(body) as unknown;
  } catch {
    return body;
  }
}

export class VisionApi {
  constructor(private readonly baseUrl: string) {}

  private url(path: string): string {
    return `${cleanBaseUrl(this.baseUrl)}${cleanPath(path)}`;
  }

  private async request<T>(path: string, init?: RequestInit, timeoutMs = 15_000): Promise<T> {
    const timeout = AbortSignal.timeout(timeoutMs);
    const signal = init?.signal ? AbortSignal.any([timeout, init.signal]) : timeout;
    try {
      const response = await fetch(this.url(path), {
        ...init,
        ...(init?.body ? { headers: { "Content-Type": "application/json" } } : {}),
        cache: "no-store",
        signal,
      });
      const payload = await parseResponse(response);
      if (!response.ok) {
        const raw =
          typeof payload === "object" && payload !== null && "detail" in payload
            ? payload.detail
            : null;
        const detail =
          typeof raw === "string"
            ? raw
            : response.status === 422
              ? "FastAPI rejected a request field. Check the input."
              : `Request failed (${response.status}).`;
        throw new VisionApiError(detail, response.status);
      }
      if (payload === null || typeof payload !== "object")
        throw new VisionApiError("Expected a JSON response from FastAPI.");
      return payload as T;
    } catch (error) {
      if (error instanceof VisionApiError) throw error;
      if (init?.signal?.aborted) throw error;
      if (timeout.aborted) throw new VisionApiError("The backend request timed out.");
      throw new VisionApiError(
        "Cannot reach FastAPI. Check that the server or Vite proxy is running.",
      );
    }
  }

  async status(signal: AbortSignal): Promise<BackendStatus> {
    return normalizeStatus(await this.request("/api/status", { signal }));
  }

  async detect(signal: AbortSignal, pollMs?: number): Promise<DetectionFrame> {
    const payload = await this.request(
      pollMs ? `/api/detect?continuous=true&poll_ms=${pollMs}` : "/api/detect",
      { method: "POST", signal },
      30_000,
    );
    return normalizeDetectionFrame(payload);
  }

  async events(signal: AbortSignal): Promise<VisionEvent[]> {
    return normalizeEvents(await this.request("/api/history", { signal }));
  }

  private command<T>(path: string, body?: unknown, timeoutMs?: number): Promise<T> {
    return this.request(
      path,
      { method: "POST", ...(body === undefined ? {} : { body: JSON.stringify(body) }) },
      timeoutMs,
    );
  }

  connectCamera(url: string) {
    return this.command<{ ok: boolean }>("/api/camera/connect", { url }, 30_000);
  }

  disconnectCamera() {
    return this.command<{ ok: boolean }>("/api/camera/disconnect");
  }

  rotateCamera(degrees: Rotation) {
    return this.command<{ camera: { rotation: Rotation } }>("/api/camera/rotation", { degrees });
  }

  models(signal: AbortSignal) {
    return this.request<ModelOverview>("/api/models", { signal });
  }

  enableAllCheck() {
    return this.request<{ warning: string | null }>("/api/models/enable-all-check");
  }

  modelAction(action: string, modelId?: string, confirmed = false) {
    const search = new URLSearchParams({ confirmed: String(confirmed) });
    if (modelId) search.set("model_id", modelId);
    return this.command<ModelOverview>(
      `/api/models/actions/${action}?${search}`,
      undefined,
      30_000,
    );
  }

  private config(path: string, body: unknown) {
    return this.request<ModelOverview>(path, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
  }

  updateModel(id: string, settings: ModelSettings) {
    return this.config(`/api/models/${id.split("/").map(encodeURIComponent).join("/")}`, settings);
  }

  updateInference(settings: InferenceSettings) {
    return this.config("/api/inference", settings);
  }

  updateDisplay(settings: DisplaySettings) {
    return this.config("/api/inference/display", settings);
  }

  clearEvents(id?: string) {
    return this.request<{ ok: boolean }>(
      `/api/history${id === undefined ? "" : `?id=${encodeURIComponent(id)}`}`,
      { method: "DELETE" },
    );
  }

  streamUrl(): string {
    return this.url("/api/camera/stream.mjpg");
  }
}
