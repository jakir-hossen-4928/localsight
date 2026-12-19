import { useMutation, useQueryClient } from "@tanstack/react-query";
import { type FormEvent } from "react";
import { toast } from "sonner";
import { useVisionSystem } from "@/lib/use-vision-system";
import type { Rotation } from "@/lib/vision-types";
import { Badge, Button, Panel, PanelHeader, Switch } from "./ui";

const input =
  "min-h-10 w-full rounded-lg border border-border bg-card px-3 text-sm focus-visible:outline-2 focus-visible:outline-ring";
const errorMessage = (error: unknown) =>
  error instanceof Error ? error.message : "FastAPI request failed.";

export function CameraControls() {
  const { api, status, settings, updateSettings, connectionState, clearFrame, stopDetection } =
    useVisionSystem();
  const client = useQueryClient();
  const camera = status?.camera;
  const action = useMutation({
    mutationFn: async (change: "connect" | "disconnect" | Rotation) => {
      clearFrame();
      if (change === "connect") await api.connectCamera(settings.cameraSource.trim());
      else if (change === "disconnect") {
        stopDetection();
        await api.disconnectCamera();
      } else await api.rotateCamera(change);
    },
    onSuccess: () => client.invalidateQueries({ queryKey: ["vision-status", settings.baseUrl] }),
    onError: (error) => toast.error(errorMessage(error)),
  });
  const online = connectionState === "connected";
  return (
    <Panel>
      <PanelHeader
        title="DroidCam source"
        description="FastAPI owns the camera connection."
        action={
          <Badge tone={camera?.connected ? "success" : "neutral"}>
            {camera?.connected ? "Connected" : "Disconnected"}
          </Badge>
        }
      />
      <form
        className="space-y-4 p-4"
        onSubmit={(event) => {
          event.preventDefault();
          action.mutate("connect");
        }}
      >
        <label className="block max-w-xl space-y-1 text-sm">
          <span>Camera source</span>
          <input
            className={input}
            value={settings.cameraSource}
            required
            maxLength={500}
            onChange={(event) => updateSettings({ cameraSource: event.target.value })}
          />
        </label>
        <p className="text-sm text-muted-foreground">
          Use camera index 0 for DroidCam Video here, or enter a verified HTTP camera stream.
        </p>
        <div className="flex flex-wrap items-center gap-2">
          <Button type="submit" variant="primary" disabled={!online || action.isPending}>
            {camera?.connected ? "Reconnect camera" : "Connect camera"}
          </Button>
          <Button
            disabled={!online || !camera?.connected || action.isPending}
            onClick={() => action.mutate("disconnect")}
          >
            Disconnect camera
          </Button>
        </div>
        <label className="block max-w-xs space-y-1 text-sm">
          <span>Camera rotation</span>
          <select
            className={input}
            value={camera?.rotation ?? 0}
            disabled={!online || action.isPending}
            onChange={(event) => action.mutate(Number(event.target.value) as Rotation)}
          >
            {[0, 90, 180, 270].map((rotation) => (
              <option key={rotation} value={rotation}>
                {rotation}° clockwise
              </option>
            ))}
          </select>
        </label>
        <div className="flex items-center gap-3 text-sm">
          <span>Mirror preview</span>
          <Switch
            label="Mirror preview"
            checked={settings.mirror}
            onCheckedChange={(mirror) => updateSettings({ mirror })}
          />
        </div>
        {camera?.connected && (
          <p className="break-all text-sm text-muted-foreground">
            Active source {camera.source} · {camera.resolution} · {camera.fps ?? "—"} FPS
          </p>
        )}
        {camera?.error && (
          <p role="alert" className="text-sm text-critical">
            {camera.error}
          </p>
        )}
      </form>
    </Panel>
  );
}

function useModelSelection() {
  const { api, modelOverview, acceptModels, clearFrame } = useVisionSystem();
  return useMutation({
    mutationFn: async (path: string) => {
      const model = modelOverview?.models.find((item) => item.id === path);
      if (!model) throw new Error("The checkpoint is unavailable.");
      const overview = await api.updateModel(path, { ...model.settings, enabled: true });
      clearFrame(true);
      return overview;
    },
    onSuccess: (overview) => {
      acceptModels(overview);
      toast.success("Enabled Open Images V7.");
    },
    onError: (error) => toast.error(errorMessage(error)),
  });
}

export function SettingsPanel() {
  const { settings, updateSettings, rules, updateRules, modelOverview, updateDisplay } =
    useVisionSystem();
  function saveBackend(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const value = String(new FormData(event.currentTarget).get("base") ?? "").trim();
    if (value) {
      try {
        const url = new URL(value);
        if (
          !["http:", "https:"].includes(url.protocol) ||
          url.username ||
          url.password ||
          url.search ||
          url.hash ||
          url.pathname !== "/"
        )
          throw new Error();
        updateSettings({ baseUrl: url.origin });
      } catch {
        toast.error("Enter an HTTP(S) origin without a path or credentials.");
        return;
      }
    } else updateSettings({ baseUrl: "" });
    toast.success("Backend preference saved.");
  }
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <Panel>
        <PanelHeader title="Backend and detection" />
        <form className="space-y-4 p-4" onSubmit={saveBackend}>
          <label className="block space-y-1 text-sm">
            <span>FastAPI origin</span>
            <input
              name="base"
              key={settings.baseUrl}
              className={input}
              defaultValue={settings.baseUrl}
              aria-describedby="origin-hint"
              placeholder="Same origin"
            />
          </label>
          <p id="origin-hint" className="text-sm text-muted-foreground">
            Leave blank to use FastAPI or the Vite development proxy.
          </p>
          <Button type="submit">Save backend</Button>
        </form>
        <div className="space-y-4 border-t border-border p-4">
          <label className="block max-w-xs space-y-1 text-sm">
            <span>Auto detection interval</span>
            <select
              className={input}
              value={settings.pollingMs}
              onChange={(event) => updateSettings({ pollingMs: Number(event.target.value) })}
            >
              <option value={300}>300 ms</option>
              <option value={650}>650 ms</option>
              <option value={1300}>1.3 seconds</option>
              <option value={2500}>2.5 seconds</option>
              <option value={5000}>5 seconds</option>
            </select>
          </label>
          <div className="flex items-center gap-2 text-sm">
            <Switch
              label="Detection boxes"
              checked={modelOverview?.display.show_boxes ?? settings.showBoxes}
              onCheckedChange={(showBoxes) =>
                void updateDisplay({ show_boxes: showBoxes }).catch((error) =>
                  toast.error(errorMessage(error)),
                )
              }
            />{" "}
            Detection boxes
          </div>
        </div>
      </Panel>
      <Panel>
        <PanelHeader title="Local alerts" />
        <div className="space-y-4 p-4 text-sm">
          <div className="flex items-center gap-3">
            <Switch
              label="Camera disconnect alerts"
              checked={rules.cameraDisconnected}
              onCheckedChange={(cameraDisconnected) => updateRules({ cameraDisconnected })}
            />{" "}
            Camera disconnect
          </div>
          <div className="flex items-center gap-3">
            <Switch
              label="Person detection alerts"
              checked={rules.personDetected}
              onCheckedChange={(personDetected) => updateRules({ personDetected })}
            />{" "}
            Person detected
          </div>
          <div className="flex items-center gap-3">
            <Switch
              label="Object label alerts"
              checked={rules.selectedObject}
              onCheckedChange={(selectedObject) => updateRules({ selectedObject })}
            />{" "}
            Selected object label
          </div>
          {rules.selectedObject && (
            <label className="block space-y-1">
              <span>Object label</span>
              <input
                className={input}
                value={rules.selectedObjectLabel}
                onChange={(event) => updateRules({ selectedObjectLabel: event.target.value })}
              />
            </label>
          )}
          <div className="flex items-center gap-3">
            <Switch
              label="Alert sound"
              checked={settings.soundEnabled}
              onCheckedChange={(soundEnabled) => updateSettings({ soundEnabled })}
            />{" "}
            Play alert sound
          </div>
        </div>
      </Panel>
    </div>
  );
}

const datasets = [
  [
    "Fruit and produce",
    [
      ["Table fruit", "villiger-enst375/table-fruit-v2-fruits-360/dataset/5"],
      ["Tropical and common fruit", "yaj-d94uo/fruits-npv9j"],
      ["Mixed fruits and vegetables", "yolo-jpkho/combined-vegetables-fruits/dataset/1"],
    ],
  ],
  [
    "Laboratory equipment",
    [
      ["Lab glassware", "campus-74j4n/scienceobject02/dataset/1"],
      ["School lab apparatus", "school-cresr/chem-apparatus"],
      ["Physics lab instruments", "robiul-awoul-robin-bfbb5/phyeq24-utchc/dataset/6"],
    ],
  ],
  [
    "General objects",
    [
      ["Objects365", "objects-365-consortium/objects-365/dataset/1"],
      ["COCO", "microsoft/coco"],
      ["Beverage containers", "roboflow-universe-projects/beverage-containers-3atxb/dataset/3"],
    ],
  ],
  [
    "Electronics and tools",
    [
      ["Circuit elements", "roboflow-100/circuit-elements/dataset/1"],
      ["Mechanical tools", "mechanical-tools/mechanical-tools-10000/dataset/3"],
    ],
  ],
] as const;

export function DatasetPanel() {
  const { modelOverview } = useVisionSystem();
  const selection = useModelSelection();
  const path = "models/yolov8n-oiv7.pt";
  const model = modelOverview?.models.find((item) => item.id === path);
  const available = model?.size_bytes != null;
  return (
    <Panel>
      <PanelHeader title="Custom training and model coverage" />
      <div className="space-y-5 p-4">
        <div className="flex flex-wrap items-center gap-3">
          <Button
            variant="primary"
            disabled={!available || model?.settings.enabled || selection.isPending}
            onClick={() => selection.mutate(path)}
          >
            {model?.settings.enabled ? "Open Images V7 enabled" : "Enable Open Images V7"}
          </Button>
          <p className="text-sm text-muted-foreground">
            {available
              ? model.classes
                ? `${model.classes.length} classes, processed locally.`
                : "Class list unavailable."
              : "Open Images weights are unavailable on the backend."}
          </p>
        </div>
        <div className="grid gap-5 sm:grid-cols-2">
          {datasets.map(([category, links]) => (
            <section key={category}>
              <h3 className="mb-2 font-semibold">{category}</h3>
              <ul className="space-y-1 text-sm">
                {links.map(([label, url]) => (
                  <li key={url}>
                    <a
                      className="text-info underline"
                      href={`https://universe.roboflow.com/${url}`}
                      target="_blank"
                      rel="noreferrer"
                    >
                      {label}
                    </a>
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
        <p className="text-sm text-muted-foreground">
          Export a YOLOv8 dataset, then train with its data.yaml file. Register the trusted
          checkpoint in app/model_config.py to enable it in Models.
        </p>
        <pre className="overflow-auto rounded-lg bg-secondary p-3 text-xs">
          {
            '.\\.venv\\Scripts\\python.exe scripts/train_custom.py --data "datasets/YOUR-DATASET/data.yaml" --device 0'
          }
        </pre>
      </div>
    </Panel>
  );
}
