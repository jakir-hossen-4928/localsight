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
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { useVisionSystem } from "@/lib/use-vision-system";
import type { Detection, DisplaySettings, ManagedModel } from "@/lib/vision-types";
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
  showConfidence,
  showModels,
  color,
  onSelect,
}: {
  detection: Detection;
  selected: boolean;
  mirror: boolean;
  showBoxes: boolean;
  showTracking: boolean;
  showTrails: boolean;
  showConfidence: boolean;
  showModels: boolean;
  color: string | undefined;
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
            borderColor: color,
          }}
          initial={{ opacity: 0, scale: 0.96 }}
          animate={{ opacity: selected ? 1 : 0.85, scale: 1 }}
          transition={{ duration: 0.18 }}
          onClick={onSelect}
        >
          <span
            title={detection.models?.map((model) => model.name).join(", ")}
            style={{ backgroundColor: color }}
            className="absolute -top-7 left-[-1.5px] flex h-6 max-w-64 items-center gap-2 rounded-t-md bg-detection px-2 font-mono text-[10px] font-semibold whitespace-nowrap text-white shadow-xs"
          >
            <span className="truncate">{detection.label}</span>
            {showConfidence && <span>{formatConfidence(detection.confidence)}</span>}
            {showModels && detection.source && <span className="truncate">{detection.source}</span>}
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

function DetectionDisplay({
  display,
  models,
  classes,
  busy,
  update,
}: {
  display: DisplaySettings;
  models: ManagedModel[];
  classes: [string, string][];
  busy: boolean;
  update: (patch: Partial<DisplaySettings>) => void;
}) {
  return (
    <fieldset
      disabled={busy}
      aria-label="Detection display"
      className="flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-border p-3 text-xs"
    >
      <label className="flex items-center gap-1.5">
        Model
        <select
          aria-label="Filter detections by model"
          className="max-w-40 rounded-md border border-border bg-card p-1.5"
          value={display.model_filter}
          onChange={(event) => update({ model_filter: event.target.value })}
        >
          <option value="">All models</option>
          {models
            .filter((model) => model.settings.enabled || model.id === display.model_filter)
            .map((model) => (
              <option key={model.id} value={model.id}>
                {model.name}
              </option>
            ))}
        </select>
      </label>
      <label className="flex items-center gap-1.5">
        Class
        <select
          aria-label="Filter detections by class"
          className="max-w-40 rounded-md border border-border bg-card p-1.5"
          value={display.class_filter}
          onChange={(event) => update({ class_filter: event.target.value })}
        >
          <option value="">All classes</option>
          {classes.map(([key, label]) => (
            <option key={key} value={key}>
              {label}
            </option>
          ))}
        </select>
      </label>
      {(
        [
          ["show_confidence", "Confidence scores"],
          ["show_models", "Model names"],
          ["show_tracking", "Tracking IDs"],
        ] as const
      ).map(([field, label]) => (
        <label key={field} className="flex items-center gap-1.5">
          <input
            type="checkbox"
            checked={display[field]}
            onChange={(event) => update({ [field]: event.target.checked })}
          />
          {label}
        </label>
      ))}
      <label className="flex items-center gap-2">
        Minimum displayed confidence
        <input
          key={display.minimum_confidence}
          type="number"
          min="0"
          max="100"
          step="1"
          defaultValue={Math.round(display.minimum_confidence * 100)}
          className="w-16 rounded-md border border-border bg-card p-1.5"
          onBlur={(event) => {
            const input = event.currentTarget;
            if (
              input.value &&
              input.validity.valid &&
              input.valueAsNumber / 100 !== display.minimum_confidence
            )
              update({ minimum_confidence: input.valueAsNumber / 100 });
            else input.value = String(Math.round(display.minimum_confidence * 100));
          }}
        />
        %
      </label>
      {(display.model_filter || display.class_filter || display.minimum_confidence > 0) && (
        <Button
          size="sm"
          variant="ghost"
          onClick={() => update({ model_filter: "", class_filter: "", minimum_confidence: 0 })}
        >
          Show all detections
        </Button>
      )}
    </fieldset>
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
    modelOverview,
    updateDisplay,
    metrics,
    connectionState,
    statusError,
    modelError,
    detectionError,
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
  const display = modelOverview?.display ?? {
    show_boxes: settings.showBoxes,
    show_tracking: settings.showTracking,
    show_models: true,
    show_confidence: true,
    model_filter: "",
    class_filter: "",
    minimum_confidence: 0,
  };
  const displayMutation = useMutation({
    mutationFn: updateDisplay,
    onError: (error) =>
      toast.error(
        error instanceof Error ? error.message : "Display settings could not be applied.",
      ),
  });
  const activeModels = modelOverview?.models.filter((model) => model.settings.enabled) ?? [];
  const modelFilter = activeModels.some((model) => model.id === display.model_filter)
    ? display.model_filter
    : "";
  const className = (name: string) =>
    name.toLowerCase().replaceAll("_", " ").trim().replace(/\s+/g, " ");
  const aliases = Object.fromEntries(
    Object.entries(modelOverview?.inference.class_mappings ?? {}).map(([alias, name]) => [
      className(alias),
      className(name),
    ]),
  );
  const belongsToModel = (item: Detection) =>
    !modelFilter ||
    item.modelId === modelFilter ||
    item.models?.some((model) => model.id === modelFilter);
  const filterModels = activeModels.filter((model) => !modelFilter || model.id === modelFilter);
  const classes = new Map<string, string>();
  for (const model of filterModels) {
    for (const label of model.classes ?? [])
      classes.set(aliases[className(label)] ?? className(label), label);
  }
  for (const item of detections.filter(belongsToModel)) {
    classes.set(item.classKey ?? className(item.label), item.label);
  }
  const classFilter = classes.has(display.class_filter) ? display.class_filter : "";
  const visibleDetections = detections.filter(
    (item) =>
      belongsToModel(item) &&
      (!classFilter || (item.classKey ?? className(item.label)) === classFilter) &&
      (item.confidence ?? 0) >= display.minimum_confidence,
  );
  const [fullscreenActive, setFullscreenActive] = useState(false);
  const [layout, setLayout] = useState<1 | 2 | 4 | 9>(1);
  const [streamError, setStreamError] = useState(false);
  const [streamNonce, setStreamNonce] = useState(0);
  const [imageSize, setImageSize] = useState<{ key: string; width: number; height: number } | null>(
    null,
  );
  const [stageSize, setStageSize] = useState({ width: 0, height: 0 });
  const backendConnected = connectionState === "connected";
  const camera = status?.camera ?? null;
  const cameraConnected = backendConnected && (camera?.connected ?? false);
  const streamVisible = cameraConnected && !streamError;
  const streamKey = `${api.streamUrl()}-${camera?.generation ?? camera?.rotation}-${streamNonce}`;
  const videoSize = imageSize?.key === streamKey ? imageSize : null;
  const frameWidth = videoSize?.width || camera?.width || 1280;
  const frameHeight = videoSize?.height || camera?.height || 720;
  const scale = Math.min(stageSize.width / frameWidth, stageSize.height / frameHeight);
  const overlayWidth = frameWidth * scale;
  const overlayHeight = frameHeight * scale;
  const aligned =
    videoSize &&
    frame?.frameWidth &&
    frame.frameHeight &&
    scale > 0 &&
    (frame.generation == null ||
      camera?.generation == null ||
      frame.generation === camera.generation) &&
    Math.abs(frame.frameWidth / frame.frameHeight / (frameWidth / frameHeight) - 1) < 0.01;

  useEffect(() => {
    if (!streamVisible) return;
    // MJPEG image dimensions can become available before the browser dispatches load.
    const measure = () => {
      const image = imageRef.current;
      if (!image?.naturalWidth || !image.naturalHeight) return;
      const { naturalWidth: width, naturalHeight: height } = image;
      setImageSize((previous) =>
        previous?.key === streamKey && previous.width === width && previous.height === height
          ? previous
          : { key: streamKey, width, height },
      );
    };
    measure();
    const timer = window.setInterval(measure, 200);
    return () => window.clearInterval(timer);
  }, [streamKey, streamVisible]);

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
              key={streamKey}
              ref={imageRef}
              src={`${api.streamUrl()}${api.streamUrl().includes("?") ? "&" : "?"}retry=${streamNonce}`}
              alt="Live backend-provided MJPEG camera stream"
              width={frameWidth}
              height={frameHeight}
              fetchPriority="high"
              crossOrigin="anonymous"
              className="absolute inset-0 size-full object-contain"
              style={{ transform: settings.mirror ? "scaleX(-1)" : undefined }}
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
              {visibleDetections.map((detection) => (
                <DetectionOverlay
                  key={detectionKey(detection)}
                  detection={detection}
                  selected={selectedId === detectionKey(detection)}
                  mirror={settings.mirror}
                  showBoxes={display.show_boxes}
                  showTracking={display.show_tracking}
                  showConfidence={display.show_confidence}
                  showModels={display.show_models}
                  color={
                    activeModels.find((model) => model.id === detection.modelId)?.settings.color
                  }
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
              title={`Detection display refresh: ${settings.pollingMs} ms`}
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
            variant={display.show_boxes ? "secondary" : "ghost"}
            onClick={() => displayMutation.mutate({ show_boxes: !display.show_boxes })}
            disabled={displayMutation.isPending}
            aria-label="Toggle bounding boxes"
            aria-pressed={display.show_boxes}
            title="Bounding boxes"
          >
            <ScanLine className="size-4" />
          </Button>
        </div>
        <DetectionDisplay
          display={{ ...display, model_filter: modelFilter, class_filter: classFilter }}
          models={modelOverview?.models ?? []}
          classes={[...classes].sort((a, b) => a[1].localeCompare(b[1]))}
          busy={displayMutation.isPending}
          update={displayMutation.mutate}
        />
        <div
          className="flex flex-wrap items-center gap-2 border-t border-border p-3 text-xs text-muted-foreground"
          aria-label="Live inference metrics"
        >
          {activeModels.map((model) => (
            <Badge key={model.id}>
              <span
                className="mr-1 inline-block size-2 rounded-full"
                style={{ background: model.settings.color }}
              />
              {model.name}
            </Badge>
          ))}
          <span>{activeModels.length} active models</span>
          <span>Device {status?.device ?? "waiting for inference"}</span>
          <span>Video {streamVisible ? (camera?.streamFps?.toFixed(1) ?? "—") : "—"} FPS</span>
          <span>
            Inference {(detectionState === "running" ? (metrics?.inferenceFps ?? 0) : 0).toFixed(1)}{" "}
            FPS
          </span>
          <span>Latency {metrics?.latencyMs == null ? "—" : `${metrics.latencyMs} ms`}</span>
          <span>
            GPU {metrics?.gpuUtilization == null ? "unavailable" : `${metrics.gpuUtilization}%`}
          </span>
          <span>
            VRAM{" "}
            {metrics?.vramUsedGb == null || metrics.vramTotalGb == null
              ? "unavailable"
              : `${metrics.vramUsedGb.toFixed(1)} / ${metrics.vramTotalGb.toFixed(1)} GiB`}
          </span>
        </div>
        <div className="space-y-2 border-t border-border p-3 text-xs">
          <p role="status" className="text-muted-foreground">
            {detectionState === "running" && detections.length === 0
              ? frame?.inferenceMs == null
                ? "Waiting for a successful inference"
                : "No objects detected"
              : detections.length > 0 && visibleDetections.length === 0
                ? "No detections match the display filters"
                : `${visibleDetections.length} visible · ${detections.length} received`}
          </p>
          {(detectionError || modelError || status?.detectorError) && (
            <p role="alert" className="break-words text-critical">
              {detectionError ??
                (modelError instanceof Error ? modelError.message : status?.detectorError)}
            </p>
          )}
          <details>
            <summary className="cursor-pointer font-medium">Detection diagnostics</summary>
            <p className="my-2 text-muted-foreground">
              Frame boxes before fusion {frame?.rawCount ?? "—"} · After fusion{" "}
              {frame?.fusedCount ?? "—"} · Received {detections.length} · Overlays{" "}
              {aligned && display.show_boxes
                ? visibleDetections.filter((item) => item.box).length
                : 0}
            </p>
            {modelOverview?.models
              .filter((model) => model.settings.enabled || model.loading)
              .map((model) => (
                <div key={model.id} className="space-y-1 border-t border-border py-2">
                  <p className="font-medium">
                    {model.name} ·{" "}
                    {model.loading
                      ? "Loading"
                      : model.error
                        ? "Error"
                        : model.loaded
                          ? "Loaded"
                          : "Waiting to load"}
                  </p>
                  <p className="text-muted-foreground">
                    {model.classes?.length ?? "—"} classes · {model.device ?? "Device unavailable"}{" "}
                    · {model.runs} frames processed · {model.last_raw_count ?? "—"} last raw
                    detections ·{" "}
                    {model.last_latency_ms == null
                      ? "Latency unavailable"
                      : `${model.last_latency_ms} ms`}
                  </p>
                  <p className="text-muted-foreground">
                    Last success{" "}
                    {model.last_success ? new Date(model.last_success).toLocaleTimeString() : "—"} ·
                    Last error {model.error || "—"}
                  </p>
                </div>
              ))}
          </details>
        </div>
      </div>
    </Panel>
  );
}
