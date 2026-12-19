import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { toast } from "sonner";
import { DEFAULT_SETTINGS, VisionApi } from "./vision-api";
import type {
  AlertRules,
  ConnectionState,
  DetectionFrame,
  DetectionState,
  DisplaySettings,
  ModelOverview,
  MetricSample,
  SystemMetrics,
  VisionEvent,
  VisionSettings,
} from "./vision-types";
import { detectionKey, mergeEvents } from "./vision-utils";

const DEFAULT_RULES: AlertRules = {
  personDetected: false,
  selectedObject: false,
  selectedObjectLabel: "",
  objectDisappeared: false,
  cameraDisconnected: true,
};

function readSettings(): VisionSettings {
  try {
    const saved: Partial<VisionSettings> = JSON.parse(
      localStorage.getItem("ai-vision-settings") ?? "{}",
    );
    return {
      ...DEFAULT_SETTINGS,
      baseUrl:
        typeof saved?.baseUrl === "string" && saved.baseUrl !== "http://127.0.0.1:8000"
          ? saved.baseUrl
          : DEFAULT_SETTINGS.baseUrl,
      confidenceThreshold:
        typeof saved?.confidenceThreshold === "number" &&
        saved.confidenceThreshold >= 0.05 &&
        saved.confidenceThreshold <= 0.95
          ? saved.confidenceThreshold
          : DEFAULT_SETTINGS.confidenceThreshold,
      pollingMs:
        typeof saved?.pollingMs === "number" && saved.pollingMs >= 100 && saved.pollingMs <= 5000
          ? saved.pollingMs
          : DEFAULT_SETTINGS.pollingMs,
      cameraSource:
        typeof saved?.cameraSource === "string"
          ? saved.cameraSource
          : DEFAULT_SETTINGS.cameraSource,
      showBoxes: saved?.showBoxes !== false,
      mirror: saved?.mirror === true,
      soundEnabled: saved?.soundEnabled === true,
    };
  } catch {
    return DEFAULT_SETTINGS;
  }
}

function useVisionState() {
  const queryClient = useQueryClient();
  const [settings, setSettings] = useState(readSettings);
  const [rules, setRules] = useState(DEFAULT_RULES);
  const [latestFrame, setFrame] = useState<DetectionFrame | null>(null);
  const [detectionError, setDetectionError] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detectionState, setDetectionState] = useState<DetectionState>(() => {
    try {
      return sessionStorage.getItem("localsight-auto-detection") === "running"
        ? "running"
        : "stopped";
    } catch {
      return "stopped";
    }
  });
  const [isDetecting, setIsDetecting] = useState(false);
  const [alerts, setAlerts] = useState<VisionEvent[]>([]);
  const [dismissedAlertIds, setDismissedAlertIds] = useState<Set<string>>(new Set());
  const [metricsHistory, setMetricsHistory] = useState<MetricSample[]>([]);
  const lastMetric = useRef("");
  const controller = useRef<AbortController | null>(null);
  const misses = useRef(0);
  const previous = useRef(new Set<string>());
  const hadCamera = useRef(false);
  const api = useMemo(() => new VisionApi(settings.baseUrl), [settings.baseUrl]);
  const statusKey = ["vision-status", settings.baseUrl];
  const historyKey = ["vision-events", settings.baseUrl];
  const statusQuery = useQuery({
    queryKey: statusKey,
    queryFn: ({ signal }) => api.status(signal),
    retry: 1,
    refetchInterval: 2000,
  });
  const history = useQuery({
    queryKey: historyKey,
    queryFn: ({ signal }) => api.events(signal),
    retry: 1,
    refetchInterval: 8000,
  });
  const status = statusQuery.data ?? null;
  const modelsKey = ["vision-models", settings.baseUrl];
  const modelsQuery = useQuery({
    queryKey: modelsKey,
    queryFn: ({ signal }) => api.models(signal),
    enabled: status !== null && !statusQuery.isError,
    refetchInterval: 2000,
    retry: false,
  });
  const cameraGeneration = status?.camera?.generation;
  const modelRevision = modelsQuery.data?.revision;
  const frame =
    latestFrame &&
    !(
      latestFrame.generation != null &&
      cameraGeneration != null &&
      latestFrame.generation < cameraGeneration
    ) &&
    !(
      latestFrame.modelRevision != null &&
      modelRevision != null &&
      latestFrame.modelRevision < modelRevision
    )
      ? latestFrame
      : null;
  useEffect(() => {
    try {
      sessionStorage.setItem("localsight-auto-detection", detectionState);
    } catch {
      /* Session storage is optional. */
    }
  }, [detectionState]);
  function acceptModels(overview: ModelOverview) {
    void queryClient.cancelQueries({ queryKey: modelsKey });
    queryClient.setQueryData(modelsKey, overview);
    void queryClient.invalidateQueries({ queryKey: statusKey });
  }
  async function updateDisplay(patch: Partial<DisplaySettings>) {
    if (!modelsQuery.data) {
      setSettings((current) => ({
        ...current,
        showBoxes: patch.show_boxes ?? current.showBoxes,
        showTracking: patch.show_tracking ?? current.showTracking,
        confidenceThreshold: patch.minimum_confidence ?? current.confidenceThreshold,
      }));
      return;
    }
    acceptModels(await api.updateDisplay({ ...modelsQuery.data.display, ...patch }));
  }
  const cameraConnected = !statusQuery.isError && status?.camera?.connected === true;
  const connectionState: ConnectionState = statusQuery.isPending
    ? "connecting"
    : statusQuery.isError
      ? statusQuery.isFetching
        ? "reconnecting"
        : "disconnected"
      : "connected";

  useEffect(() => {
    try {
      localStorage.setItem(
        "ai-vision-settings",
        JSON.stringify({
          ...settings,
          cameraSource: /^\d+$/.test(settings.cameraSource)
            ? settings.cameraSource
            : DEFAULT_SETTINGS.cameraSource,
        }),
      );
    } catch {
      /* Storage is optional. */
    }
  }, [settings]);
  const clearFrame = useCallback((preserveAlerts = false) => {
    controller.current?.abort();
    setFrame(null);
    setDetectionError(null);
    setSelectedId(null);
    if (!preserveAlerts) previous.current.clear();
  }, []);
  useEffect(() => {
    clearFrame();
    return () => controller.current?.abort();
  }, [api, clearFrame]);

  const addAlert = useCallback(
    (type: string, label: string | null, message: string, severity: VisionEvent["severity"]) => {
      const timestamp = new Date().toISOString();
      setAlerts((current) =>
        [
          {
            id: `${type}-${label}-${timestamp}`,
            type,
            label,
            timestamp,
            message,
            severity,
            cameraName: null,
            confidence: null,
            trackId: null,
          },
          ...current,
        ].slice(0, 100),
      );
      if (settings.soundEnabled) {
        try {
          const audio = new AudioContext();
          const oscillator = audio.createOscillator();
          const gain = audio.createGain();
          gain.gain.value = 0.05;
          oscillator.connect(gain).connect(audio.destination);
          oscillator.start();
          oscillator.stop(audio.currentTime + 0.15);
          oscillator.onended = () => {
            void audio.close();
          };
        } catch {
          /* The visual alert is still available. */
        }
      }
    },
    [settings.soundEnabled],
  );

  useEffect(() => {
    if (cameraConnected) hadCamera.current = true;
    else if (hadCamera.current) {
      hadCamera.current = false;
      clearFrame();
      setDetectionState("stopped");
      if (rules.cameraDisconnected)
        addAlert("camera_disconnected", null, "Camera disconnected.", "critical");
    }
  }, [cameraConnected, clearFrame, addAlert, rules.cameraDisconnected]);

  const metrics: SystemMetrics | null = status
    ? {
        cameraFps: status.camera?.fps ?? null,
        inferenceFps: frame?.inferenceFps ?? null,
        latencyMs: frame?.inferenceMs ?? null,
        gpuUtilization: status.gpu?.utilization ?? null,
        vramUsedGb: status.gpu?.used_mib == null ? null : status.gpu.used_mib / 1024,
        vramTotalGb: status.gpu?.total_mib == null ? null : status.gpu.total_mib / 1024,
        cpuUtilization: null,
        cudaAvailable: status.cudaAvailable,
        timestamp: new Date(statusQuery.dataUpdatedAt).toISOString(),
      }
    : null;

  const detect = useCallback(
    async (pollMs?: number) => {
      if (!cameraConnected || controller.current || document.hidden) return;
      const request = new AbortController();
      controller.current = request;
      setIsDetecting(true);
      try {
        const result = await api.detect(request.signal, pollMs);
        if (request.signal.aborted) return;
        misses.current = 0;
        setDetectionError(null);
        setFrame(result);
        setSelectedId((current) =>
          result.detections.some((item) => detectionKey(item) === current)
            ? current
            : result.detections[0]
              ? detectionKey(result.detections[0])
              : null,
        );
        if (result.inferenceMs == null || lastMetric.current === result.timestamp) return;
        lastMetric.current = result.timestamp;
        const labels = new Set(
          result.detections.map((object) => object.classKey ?? object.label.toLowerCase()),
        );
        for (const label of labels) {
          if (
            !previous.current.has(label) &&
            ((rules.personDetected && label === "person") ||
              (rules.selectedObject && label === rules.selectedObjectLabel.trim().toLowerCase()))
          ) {
            addAlert("configured_alert", label, `Detection alert for ${label}.`, "warning");
          }
        }
        previous.current = labels;
        setMetricsHistory((old) =>
          [
            ...old,
            {
              cameraFps: null,
              inferenceFps: result.inferenceFps ?? null,
              latencyMs: result.inferenceMs ?? null,
              gpuUtilization: null,
              vramUsedGb: null,
              vramTotalGb: null,
              cpuUtilization: null,
              cudaAvailable: null,
              timestamp: result.timestamp,
            },
          ].slice(-60),
        );
      } catch (error) {
        if (!request.signal.aborted) {
          const message = error instanceof Error ? error.message : "Detection failed.";
          setDetectionError(message);
          if (misses.current++ === 0) toast.error(message);
        }
      } finally {
        controller.current = null;
        setIsDetecting(false);
      }
    },
    [api, cameraConnected, rules, addAlert],
  );

  useEffect(() => {
    if (detectionState !== "running" || !cameraConnected) return;
    let timer: number | undefined;
    let stopped = false;
    async function tick() {
      if (stopped || document.hidden) return;
      await detect(settings.pollingMs);
      if (!stopped && !document.hidden)
        timer = window.setTimeout(
          tick,
          Math.min(settings.pollingMs * 2 ** Math.min(misses.current, 4), 15_000),
        );
    }
    function visibility() {
      window.clearTimeout(timer);
      if (document.hidden) controller.current?.abort();
      else void tick();
    }
    void tick();
    document.addEventListener("visibilitychange", visibility);
    return () => {
      stopped = true;
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", visibility);
      controller.current?.abort();
    };
  }, [cameraConnected, detect, detectionState, settings.pollingMs]);

  const detections = frame?.detections ?? [];
  const events = mergeEvents(history.data ?? [], alerts);
  return {
    api,
    settings,
    rules,
    status,
    modelOverview: modelsQuery.data,
    modelError: modelsQuery.error,
    acceptModels,
    updateDisplay,
    connectionState,
    detectionState,
    detectionError,
    detections,
    frame,
    events,
    metrics,
    metricsHistory,
    selectedId,
    setSelectedId,
    dismissedAlertIds,
    isDetecting,
    clearFrame,
    historyLoading: history.isPending,
    historyError: history.error instanceof Error ? history.error.message : null,
    updateSettings: (patch: Partial<VisionSettings>) =>
      setSettings((current) => ({ ...current, ...patch })),
    updateRules: (patch: Partial<AlertRules>) => setRules((current) => ({ ...current, ...patch })),
    statusError: statusQuery.error instanceof Error ? statusQuery.error.message : null,
    retryConnection: () => {
      void statusQuery.refetch();
    },
    isRetrying: statusQuery.isRefetching,
    clearEventsLocally: () => queryClient.setQueryData(historyKey, []),
    dismissAlert: (id: string) => setDismissedAlertIds((current) => new Set(current).add(id)),
    restoreAlerts: () => setDismissedAlertIds(new Set()),
    runDetection: () => {
      misses.current = 0;
      void detect();
    },
    startAutoDetection: () => {
      misses.current = 0;
      setDetectionState("running");
    },
    pauseAutoDetection: () => setDetectionState("paused"),
    stopDetection: () => {
      setDetectionState("stopped");
      clearFrame();
    },
  };
}

const VisionContext = createContext<ReturnType<typeof useVisionState> | null>(null);

export function VisionProvider({ children }: { children: ReactNode }) {
  const state = useVisionState();
  return <VisionContext.Provider value={state}>{children}</VisionContext.Provider>;
}

export function useVisionSystem() {
  const state = useContext(VisionContext);
  if (!state) throw new Error("VisionProvider is missing.");
  return state;
}
