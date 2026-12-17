import { useMutation, useQueryClient } from "@tanstack/react-query";
import { motion } from "framer-motion";
import {
  Camera,
  CameraOff,
  Expand,
  Grid2X2,
  Grid3X3,
  ImageDown,
  Pause,
  Play,
  Plus,
  RefreshCw,
  ScanLine,
  Square,
  Video,
} from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { toast } from "sonner";
import { useVisionSystem } from "@/lib/use-vision-system";
import type { Detection } from "@/lib/vision-types";
import {
  detectionKey,
  downloadBlob,
  formatConfidence,
  transformBox,
  transformPoint,
} from "@/lib/vision-utils";
import { Badge, Button, Panel, StatusDot } from "./ui";

function DetectionOverlay({
  detection,
  selected,
  mirror,
  showBoxes,
  showTracking,
  showTrails,
  onSelect,
}: {
  detection: Detection;
  selected: boolean;
  mirror: boolean;
  showBoxes: boolean;
  showTracking: boolean;
  showTrails: boolean;
  onSelect: () => void;
}) {
  const box = detection.box ? transformBox(detection.box, 0, mirror) : null;
  return (
    <>
      {showTrails && detection.trail.length > 1 ? (
        <svg
          className="pointer-events-none absolute inset-0 size-full"
          viewBox="0 0 1000 1000"
          preserveAspectRatio="none"
          aria-hidden="true"
        >
          <polyline
            points={detection.trail
              .map((point) => {
                const transformed = transformPoint(point, 0, mirror);
                return `${transformed.x * 1000},${transformed.y * 1000}`;
              })
              .join(" ")}
            fill="none"
            stroke="var(--detection)"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
            opacity="0.55"
            vectorEffect="non-scaling-stroke"
          />
        </svg>
      ) : null}
      {showBoxes && box ? (
        <motion.button
          type="button"
          aria-label={`Inspect ${detection.label}${detection.trackId ? ` track ${detection.trackId}` : ""}`}
          className="detection-box pointer-events-auto absolute cursor-pointer rounded-[3px] bg-detection/5 text-left outline-hidden focus-visible:ring-2 focus-visible:ring-detection"
          style={{
            left: `${box.x * 100}%`,
            top: `${box.y * 100}%`,
            width: `${box.width * 100}%`,
            height: `${box.height * 100}%`,
          }}
          initial={{ opacity: 0, scale: 0.96 }}
          animate={{ opacity: selected ? 1 : 0.85, scale: 1 }}
          transition={{ duration: 0.18 }}
          onClick={onSelect}
        >
          <span className="absolute -top-7 left-[-1.5px] flex h-6 max-w-56 items-center gap-2 rounded-t-md bg-detection px-2 font-mono text-[10px] font-semibold whitespace-nowrap text-white shadow-xs">
            <span className="truncate uppercase">{detection.label}</span>
            <span>{formatConfidence(detection.confidence)}</span>
          </span>
          {showTracking && detection.trackId ? (
            <span className="absolute -bottom-6 left-[-1.5px] rounded-b-md bg-foreground/85 px-2 py-0.5 font-mono text-[9px] whitespace-nowrap text-background">
              TRACK {detection.trackId}
            </span>
          ) : null}
        </motion.button>
      ) : null}
    </>
  );
}

export function CameraWorkspace({
  mode,
  onOpenCameras,
}: {
  mode: "overview" | "monitor";
  onOpenCameras: () => void;
}) {
  const {
    api,
    status,
    settings,
    updateSettings,
    connectionState,
    statusError,
    detections,
    frame,
    selectedId,
    setSelectedId,
    retryConnection,
    isRetrying,
    runDetection,
    isDetecting,
    detectionState,
    startAutoDetection,
    pauseAutoDetection,
    stopDetection,
  } = useVisionSystem();
  const queryClient = useQueryClient();
  const containerRef = useRef<HTMLDivElement>(null);
  const imageRef = useRef<HTMLImageElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const confidenceId = useId();
  const [fullscreenActive, setFullscreenActive] = useState(false);
  const [layout, setLayout] = useState<1 | 2 | 4 | 9>(1);
  const [streamError, setStreamError] = useState(false);
  const [streamNonce, setStreamNonce] = useState(0);
  const [imageSize, setImageSize] = useState<{ width: number; height: number } | null>(null);
  const [stageSize, setStageSize] = useState({ width: 0, height: 0 });
  const backendConnected = connectionState === "connected";
  const camera = status?.camera ?? null;
  const cameraConnected = backendConnected && (camera?.connected ?? false);
  const streamVisible = cameraConnected && !streamError;
  const frameWidth = camera?.width || imageSize?.width || 1280;
  const frameHeight = camera?.height || imageSize?.height || 720;
  const scale = Math.min(stageSize.width / frameWidth, stageSize.height / frameHeight);
  const overlayWidth = frameWidth * scale;
  const overlayHeight = frameHeight * scale;
  const aligned =
    imageSize?.width === frameWidth &&
    imageSize.height === frameHeight &&
    frame?.frameWidth === frameWidth &&
    frame.frameHeight === frameHeight;

  useEffect(() => {
    const stage = stageRef.current;
    if (!stage) return;
    const observer = new ResizeObserver(([entry]) => {
      if (entry) setStageSize({ width: entry.contentRect.width, height: entry.contentRect.height });
    });
    observer.observe(stage);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const update = () => setFullscreenActive(document.fullscreenElement === containerRef.current);
    document.addEventListener("fullscreenchange", update);
    return () => document.removeEventListener("fullscreenchange", update);
  }, []);

  const connectMutation = useMutation({
    mutationFn: () => api.connectCamera(settings.cameraSource),
    onSuccess: async () => {
      toast.success("Camera connection accepted by FastAPI.");
      setStreamError(false);
      await queryClient.invalidateQueries({ queryKey: ["vision-status", settings.baseUrl] });
    },
    onError: (error) =>
      toast.error(error instanceof Error ? error.message : "Camera connection failed."),
  });

  async function fullscreen(): Promise<void> {
    try {
      const container = containerRef.current;
      if (!document.fullscreenEnabled || !container?.requestFullscreen) return;
      if (document.fullscreenElement === container) await document.exitFullscreen();
      else await container.requestFullscreen();
    } catch {
      toast.error("Fullscreen is not available in this browser.");
    }
  }

  function screenshot(): void {
    const image = imageRef.current;
    if (!image || !streamVisible || !image.naturalWidth) {
      toast.error("A live camera frame is required for a screenshot.");
      return;
    }
    try {
      const canvas = document.createElement("canvas");
      canvas.width = image.naturalWidth;
      canvas.height = image.naturalHeight;
      const context = canvas.getContext("2d");
      if (!context) throw new Error("Canvas unavailable");
      if (settings.mirror) {
        context.translate(canvas.width, 0);
        context.scale(-1, 1);
      }
      context.drawImage(image, 0, 0);
      canvas.toBlob((blob) => {
        if (!blob) {
          toast.error("The current frame could not be exported.");
          return;
        }
        downloadBlob(blob, `vision-capture-${new Date().toISOString().replaceAll(":", "-")}.png`);
        toast.success("Camera frame downloaded.");
      }, "image/png");
    } catch {
      toast.error(
        "The frame could not be captured. Use the same-origin FastAPI dashboard or Vite proxy.",
      );
    }
  }

  const slots = layout - 1;
  return (
    <Panel
      ref={containerRef}
      className="overflow-hidden bg-card fullscreen:overflow-auto fullscreen:rounded-none"
    >
      <div className="flex min-h-14 flex-wrap items-center justify-between gap-3 border-b border-border px-4 py-2.5">
        <div className="flex min-w-0 items-center gap-3">
          <div className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-info-soft text-info">
            <Video className="size-4" />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h2 className="truncate text-sm font-semibold">{camera?.name ?? "Camera"}</h2>
              <span className="hidden font-mono text-[10px] text-muted-foreground sm:inline">
                {camera?.id ?? "CAM-01"}
              </span>
            </div>
            <p className="mt-0.5 flex items-center gap-1.5 text-[11px] text-muted-foreground">
              <StatusDot state={cameraConnected ? "online" : "offline"} pulse={cameraConnected} />
              {cameraConnected
                ? "Live source"
                : backendConnected
                  ? "Camera disconnected"
                  : "Waiting for backend"}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <Badge tone={detectionState === "running" ? "success" : "neutral"}>
            {detectionState === "running" ? "Auto detect" : "HTTP detect"}
          </Badge>
          {mode === "monitor" ? (
            <div
              className="flex items-center rounded-lg border border-border bg-secondary p-0.5"
              aria-label="Camera grid layout"
            >
              {([1, 2, 4, 9] as const).map((value) => (
                <button
                  key={value}
                  type="button"
                  disabled={value !== 1}
                  title={value !== 1 ? "FastAPI exposes one camera" : "Single camera"}
                  aria-label={`${value} camera layout`}
                  aria-pressed={layout === value}
                  onClick={() => setLayout(value)}
                  className={`flex size-7 cursor-pointer items-center justify-center rounded-md text-[10px] font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-40 ${layout === value ? "bg-card text-foreground shadow-xs" : "text-muted-foreground hover:text-foreground"}`}
                >
                  {value === 1 ? (
                    <Camera className="size-3.5" />
                  ) : value === 2 ? (
                    <Grid2X2 className="size-3.5" />
                  ) : value === 4 ? (
                    <Grid2X2 className="size-3.5" />
                  ) : (
                    <Grid3X3 className="size-3.5" />
                  )}
                  <span className="sr-only">{value}</span>
                </button>
              ))}
            </div>
          ) : null}
          <Button
            size="icon"
            variant="ghost"
            disabled={!document.fullscreenEnabled}
            aria-pressed={fullscreenActive}
            onClick={() => void fullscreen()}
            aria-label={fullscreenActive ? "Exit fullscreen" : "Enter fullscreen"}
            title={document.fullscreenEnabled ? "Fullscreen" : "Fullscreen unsupported"}
          >
            <Expand className="size-4" />
          </Button>
        </div>
      </div>

      <div
        className={`grid gap-px bg-border ${layout === 1 ? "grid-cols-1" : layout === 2 ? "grid-cols-1 sm:grid-cols-2" : layout === 4 ? "grid-cols-2" : "grid-cols-2 sm:grid-cols-3"}`}
      >
        <div
          ref={stageRef}
          data-testid="camera-stage"
          className={`camera-grid relative flex items-center justify-center overflow-hidden ${fullscreenActive ? "h-[calc(100dvh-8rem)]" : "h-[clamp(280px,57vh,720px)]"}`}
        >
          {streamVisible ? (
            <img
              key={`${camera?.rotation}-${streamNonce}`}
              ref={imageRef}
              src={`${api.streamUrl()}${api.streamUrl().includes("?") ? "&" : "?"}retry=${streamNonce}`}
              alt="Live backend-provided MJPEG camera stream"
              width={frameWidth}
              height={frameHeight}
              fetchPriority="high"
              crossOrigin="anonymous"
              className="absolute inset-0 size-full object-contain"
              style={{ transform: settings.mirror ? "scaleX(-1)" : undefined }}
              onLoad={(event) => {
                const image = event.currentTarget;
                if (image.naturalWidth && image.naturalHeight)
                  setImageSize({ width: image.naturalWidth, height: image.naturalHeight });
              }}
              onError={() => setStreamError(true)}
            />
          ) : (
            <div className="relative z-10 flex max-w-sm flex-col items-center px-6 text-center">
              <div className="mb-4 flex size-12 items-center justify-center rounded-2xl border border-border-strong/70 bg-card text-muted-foreground shadow-xs">
                {backendConnected ? <CameraOff className="size-5" /> : <Video className="size-5" />}
              </div>
              <h3 className="text-base font-semibold tracking-[-0.02em]">
                {!backendConnected
                  ? "Control backend offline"
                  : !cameraConnected
                    ? "Camera not connected"
                    : "Video stream unavailable"}
              </h3>
              <p className="mt-2 text-xs leading-5 text-muted-foreground">
                {!backendConnected
                  ? (statusError ?? "Start FastAPI on this computer, then retry the connection.")
                  : !cameraConnected
                    ? (camera?.error ??
                      "Connect the backend-owned DroidCam source to begin a real MJPEG stream.")
                    : "FastAPI is connected. Reload the MJPEG stream to retry."}
              </p>
              <div className="mt-4">
                {!backendConnected ? (
                  <Button onClick={retryConnection} disabled={isRetrying}>
                    <RefreshCw className={`size-3.5 ${isRetrying ? "animate-spin" : ""}`} />
                    Retry backend
                  </Button>
                ) : !cameraConnected ? (
                  <Button
                    variant="primary"
                    onClick={() => connectMutation.mutate()}
                    disabled={connectMutation.isPending}
                  >
                    <Camera className="size-3.5" />
                    {connectMutation.isPending ? "Connecting…" : "Connect DroidCam"}
                  </Button>
                ) : (
                  <Button
                    onClick={() => {
                      setStreamError(false);
                      setStreamNonce((value) => value + 1);
                    }}
                  >
                    <RefreshCw className="size-3.5" />
                    Reload stream
                  </Button>
                )}
              </div>
            </div>
          )}

          <div className="pointer-events-none absolute inset-x-3 top-3 z-10 flex items-start justify-between gap-3">
            <div className="rounded-md border border-border/80 bg-card/90 px-2.5 py-1.5 font-mono text-[10px] text-muted-foreground shadow-xs backdrop-blur-sm">
              {camera?.resolution ?? `${frameWidth} × ${frameHeight}`}
            </div>
            {cameraConnected && camera?.fps != null ? (
              <div className="rounded-md border border-border/80 bg-card/90 px-2.5 py-1.5 font-mono text-[10px] text-muted-foreground shadow-xs backdrop-blur-sm">
                {camera.fps.toFixed(1)} FPS
              </div>
            ) : null}
          </div>

          {streamVisible && aligned ? (
            <div
              data-testid="detection-plane"
              className="pointer-events-none absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2"
              style={{ width: overlayWidth, height: overlayHeight }}
            >
              {detections.map((detection) => (
                <DetectionOverlay
                  key={detectionKey(detection)}
                  detection={detection}
                  selected={selectedId === detectionKey(detection)}
                  mirror={settings.mirror}
                  showBoxes={settings.showBoxes}
                  showTracking={settings.showTracking}
                  showTrails={settings.showTrails}
                  onSelect={() => setSelectedId(detectionKey(detection))}
                />
              ))}
            </div>
          ) : null}

          <div className="pointer-events-none absolute right-3 bottom-3 left-3 z-10 flex items-end justify-between">
            <span className="rounded-md bg-card/90 px-2.5 py-1.5 font-mono text-[10px] text-muted-foreground shadow-xs backdrop-blur-sm">
              {detections.length} active {detections.length === 1 ? "object" : "objects"}
            </span>
            <span className="rounded-md bg-card/90 px-2.5 py-1.5 font-mono text-[10px] text-muted-foreground shadow-xs backdrop-blur-sm">
              BACKEND FRAME
            </span>
          </div>
        </div>
        {Array.from({ length: slots }, (_, index) => (
          <button
            key={index}
            type="button"
            onClick={onOpenCameras}
            className="group flex min-h-48 cursor-pointer flex-col items-center justify-center bg-secondary/70 text-muted-foreground transition-colors hover:bg-accent"
          >
            <span className="mb-3 flex size-10 items-center justify-center rounded-xl border border-dashed border-border-strong bg-card transition-transform group-hover:scale-105">
              <Plus className="size-4" />
            </span>
            <span className="text-xs font-medium text-foreground">Add camera</span>
            <span className="mt-1 font-mono text-[10px]">
              SLOT {String(index + 2).padStart(2, "0")}
            </span>
          </button>
        ))}
      </div>

      <div className="border-t border-border bg-card px-3 py-3">
        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="primary"
            onClick={runDetection}
            disabled={!cameraConnected || isDetecting}
            title={
              !cameraConnected
                ? "Connect the backend and camera first"
                : "Analyze the current frame"
            }
          >
            <ScanLine className={`size-4 ${isDetecting ? "animate-pulse" : ""}`} />
            {isDetecting ? "Analyzing…" : "Run detection"}
          </Button>
          {detectionState === "running" ? (
            <Button onClick={pauseAutoDetection}>
              <Pause className="size-3.5" />
              Pause auto
            </Button>
          ) : (
            <Button
              onClick={startAutoDetection}
              disabled={!cameraConnected || isDetecting}
              title={`Detection interval: ${settings.pollingMs} ms`}
            >
              <Play className="size-3.5" />
              Start auto
            </Button>
          )}
          <Button
            onClick={stopDetection}
            disabled={detectionState === "stopped" && !detections.length}
            variant="ghost"
          >
            <Square className="size-3.5" />
            Stop
          </Button>
          <div className="mx-1 hidden h-5 w-px bg-border sm:block" />
          <Button
            size="icon"
            variant="ghost"
            disabled={!streamVisible}
            onClick={screenshot}
            aria-label="Capture screenshot"
            title={streamVisible ? "Capture current frame" : "Connect a camera first"}
          >
            <ImageDown className="size-4" />
          </Button>
          <Button
            size="icon"
            variant={settings.showBoxes ? "secondary" : "ghost"}
            onClick={() => updateSettings({ showBoxes: !settings.showBoxes })}
            aria-label="Toggle bounding boxes"
            aria-pressed={settings.showBoxes}
            title="Bounding boxes"
          >
            <ScanLine className="size-4" />
          </Button>
          <div className="ml-auto flex min-w-44 items-center gap-2 rounded-lg bg-secondary px-3 py-2">
            <label
              htmlFor={confidenceId}
              className="text-[10px] font-medium whitespace-nowrap text-muted-foreground"
            >
              CONFIDENCE
            </label>
            <input
              id={confidenceId}
              type="range"
              min="0.05"
              max="0.95"
              step="0.05"
              value={settings.confidenceThreshold}
              onChange={(event) =>
                updateSettings({ confidenceThreshold: Number(event.target.value) })
              }
              className="h-1 min-w-14 flex-1 cursor-pointer"
            />
            <span className="w-9 text-right font-mono text-[10px] text-foreground">
              {settings.confidenceThreshold.toFixed(2)}
            </span>
          </div>
        </div>
      </div>
    </Panel>
  );
}
