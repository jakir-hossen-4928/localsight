import { useMutation } from "@tanstack/react-query";
import { useState, type FormEvent } from "react";
import { toast } from "sonner";
import { useVisionSystem } from "@/lib/use-vision-system";
import type {
  GpuStats,
  InferenceSettings,
  ManagedModel,
  ModelOverview,
  ModelSettings,
} from "@/lib/vision-types";
import { Badge, Button, Panel, PanelHeader, StatusDot, Switch } from "./ui";

const modelInput = "min-h-9 rounded-lg border border-border bg-card px-2 text-sm";

function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : "Request failed.";
}

function MiB({ value }: { value: number | null | undefined }) {
  return value == null ? "Unavailable" : `${Math.round(value).toLocaleString()} MiB`;
}

function GpuResources({ gpu }: { gpu: GpuStats | undefined }) {
  return (
    <Panel>
      <PanelHeader title="GPU resource usage" description={gpu?.name ?? "GPU name unavailable"} />
      <dl className="grid grid-cols-2 gap-4 p-4 text-sm sm:grid-cols-4">
        {[
          [
            "CUDA",
            gpu?.cuda_available == null
              ? "Unavailable"
              : gpu.cuda_available
                ? "Available"
                : "CPU fallback",
          ],
          ["Utilization", gpu?.utilization == null ? "Unavailable" : `${gpu.utilization}%`],
          ["Temperature", gpu?.temperature == null ? "Unavailable" : `${gpu.temperature} °C`],
          ["System VRAM total", <MiB value={gpu?.total_mib} />],
          ["System VRAM used", <MiB value={gpu?.used_mib} />],
          ["System VRAM free", <MiB value={gpu?.free_mib} />],
          ["PyTorch allocated", <MiB value={gpu?.allocated_mib} />],
          ["PyTorch reserved", <MiB value={gpu?.reserved_mib} />],
        ].map(([label, value]) => (
          <div key={String(label)}>
            <dt className="text-xs text-muted-foreground">{label}</dt>
            <dd className="mt-1 font-mono">{value}</dd>
          </div>
        ))}
      </dl>
    </Panel>
  );
}

function ModelCard({
  model,
  busy,
  update,
  reload,
  select,
  selected,
}: {
  model: ManagedModel;
  busy: boolean;
  update: (settings: ModelSettings) => void;
  reload: () => void;
  select: () => void;
  selected: boolean;
}) {
  const [draft, setDraft] = useState(model.settings);
  const { settings } = model;
  const edited =
    draft.confidence !== settings.confidence ||
    draft.iou !== settings.iou ||
    draft.interval_ms !== settings.interval_ms ||
    draft.priority !== settings.priority ||
    draft.color !== settings.color;
  const state = model.loading
    ? "Loading"
    : model.error
      ? "Error"
      : model.size_bytes == null
        ? "Missing"
        : settings.enabled
          ? model.loaded
            ? "Ready"
            : "Waiting for inference"
          : "Inactive";
  return (
    <Panel className="min-w-0">
      <PanelHeader
        title={model.name}
        description={model.description}
        action={
          <Switch
            label={`Enable ${model.name}`}
            disabled={busy || (model.size_bytes == null && !settings.enabled)}
            checked={settings.enabled}
            onCheckedChange={(enabled) => update({ ...settings, enabled })}
          />
        }
      />
      <div className="space-y-4 p-4">
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <StatusDot
            state={
              model.error
                ? "offline"
                : model.loading
                  ? "warning"
                  : settings.enabled
                    ? "online"
                    : "offline"
            }
            pulse={model.loading}
          />
          <span>{state}</span>
          <Badge>{settings.enabled ? "Active" : "Inactive"}</Badge>
          {model.device && <Badge>{model.device}</Badge>}
          <span>
            {model.classes == null ? "Classes unavailable" : `${model.classes.length} classes`}
          </span>
          {model.size_bytes != null && <span>{(model.size_bytes / 1024 ** 2).toFixed(1)} MiB</span>}
        </div>
        <p className="break-all font-mono text-xs text-muted-foreground">{model.id}</p>
        {model.error && (
          <p role="alert" className="break-words text-sm text-critical">
            {model.error}
          </p>
        )}
        <dl className="grid grid-cols-2 gap-2 text-xs sm:grid-cols-4">
          {[
            [
              "Avg. latency",
              model.average_latency_ms == null ? "—" : `${model.average_latency_ms} ms`,
            ],
            ["Detections", model.detections],
            ["Inferences", model.runs],
            ["Errors", model.errors],
          ].map(([label, value]) => (
            <div key={label}>
              <dt className="text-muted-foreground">{label}</dt>
              <dd className="mt-1 font-mono">{value}</dd>
            </div>
          ))}
        </dl>
        <form
          className="space-y-3"
          onSubmit={(event) => {
            event.preventDefault();
            update({ ...draft, enabled: settings.enabled });
          }}
        >
          <div className="grid gap-3 sm:grid-cols-2">
            {(["confidence", "iou"] as const).map((field) => (
              <label key={field} className="grid gap-1 text-xs">
                {field === "confidence" ? "Confidence" : "Model IoU"} {draft[field].toFixed(2)}
                <input
                  type="range"
                  min=".01"
                  max="1"
                  step=".01"
                  value={draft[field]}
                  onChange={(event) => setDraft({ ...draft, [field]: event.target.valueAsNumber })}
                />
              </label>
            ))}
            <label className="grid gap-1 text-xs">
              Inference interval (ms)
              <input
                type="number"
                required
                min="50"
                max="5000"
                value={Number.isNaN(draft.interval_ms) ? "" : draft.interval_ms}
                className={modelInput}
                onChange={(event) =>
                  setDraft({ ...draft, interval_ms: event.target.valueAsNumber })
                }
              />
            </label>
            <label className="grid gap-1 text-xs">
              Priority
              <select
                className={modelInput}
                value={draft.priority}
                onChange={(event) => setDraft({ ...draft, priority: Number(event.target.value) })}
              >
                <option value={3}>High</option>
                <option value={2}>Normal</option>
                <option value={1}>Low</option>
              </select>
            </label>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <label className="flex items-center gap-2 text-xs">
              Box color
              <input
                type="color"
                value={draft.color}
                onChange={(event) => setDraft({ ...draft, color: event.target.value })}
              />
            </label>
            <Button type="submit" size="sm" disabled={busy || !edited}>
              Apply settings
            </Button>
            <Button
              size="sm"
              onClick={select}
              disabled={busy || selected || model.size_bytes == null}
            >
              Use only {model.name}
            </Button>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              onClick={reload}
              disabled={busy || model.size_bytes == null}
            >
              Reload
            </Button>
          </div>
        </form>
        <details className="rounded-lg border border-border px-3 py-2 text-xs">
          <summary className="cursor-pointer">Supported classes</summary>
          <div className="mt-2 max-h-40 overflow-auto leading-relaxed text-muted-foreground">
            {model.classes?.join(", ") ??
              (model.loading ? "Reading checkpoint…" : "Class list unavailable.")}
          </div>
        </details>
      </div>
    </Panel>
  );
}

function InferenceForm({
  settings,
  busy,
  update,
}: {
  settings: InferenceSettings;
  busy: boolean;
  update: (value: InferenceSettings) => void;
}) {
  const [mode, setMode] = useState(settings.mode);
  const [iou, setIou] = useState(settings.merge_iou);
  const [mapping, setMapping] = useState(
    Object.entries(settings.class_mappings)
      .map(([a, b]) => `${a} = ${b}`)
      .join("\n"),
  );

  function submit(event: FormEvent) {
    event.preventDefault();
    const pairs = mapping
      .split("\n")
      .filter((line) => line.trim())
      .map((line) => line.split("=").map((part) => part.trim()));
    if (pairs.some((pair) => pair.length !== 2 || pair.some((part) => !part))) {
      toast.error("Enter one alias = class pair per line.");
      return;
    }
    update({ mode, merge_iou: iou, class_mappings: Object.fromEntries(pairs) });
  }

  return (
    <form className="grid gap-4 p-4 sm:grid-cols-2" onSubmit={submit}>
      <label className="grid gap-1 text-sm">
        Scheduling mode
        <select
          value={mode}
          className={modelInput}
          onChange={(event) => setMode(event.target.value as InferenceSettings["mode"])}
        >
          <option value="smart">Smart Auto</option>
          <option value="sequential">Sequential</option>
          <option value="parallel">Parallel</option>
        </select>
      </label>
      <label className="grid gap-1 text-sm">
        Cross-model merge IoU {iou.toFixed(2)}
        <input
          type="range"
          min=".01"
          max="1"
          step=".01"
          value={iou}
          onChange={(event) => setIou(event.target.valueAsNumber)}
        />
      </label>
      <label className="grid gap-1 text-sm sm:col-span-2">
        Class mappings
        <span className="text-xs text-muted-foreground">One alias = canonical class per line</span>
        <textarea
          rows={3}
          className={`${modelInput} py-2 font-mono`}
          value={mapping}
          onChange={(event) => setMapping(event.target.value)}
        />
      </label>
      <Button size="sm" type="submit" disabled={busy} className="w-fit">
        Apply inference settings
      </Button>
    </form>
  );
}

export function ModelControls() {
  const { api, status, modelOverview, modelError, connectionState, acceptModels, clearFrame } =
    useVisionSystem();
  const [warning, setWarning] = useState<string | null>(null);
  const change = useMutation({
    mutationFn: (operation: () => Promise<ModelOverview | null>) => operation(),
    onSuccess: (overview) => {
      if (!overview) return;
      acceptModels(overview);
      toast.success(overview.dirty ? "Changes applied" : "Configuration up to date");
    },
    onError: (error) => toast.error(errorMessage(error)),
  });
  const busy = change.isPending || connectionState !== "connected";
  const action = (name: string, modelId?: string, confirmed = false) =>
    change.mutate(async () => {
      if (name === "enable-all" && !confirmed) {
        const result = await api.enableAllCheck();
        setWarning(result.warning);
        if (result.warning) return null;
      }
      try {
        const result = await api.modelAction(name, modelId, confirmed);
        setWarning(null);
        if (name !== "save") clearFrame(true);
        return result;
      } catch (error) {
        if (name === "enable-all" && !confirmed) {
          const result = await api.enableAllCheck();
          setWarning(result.warning);
          if (result.warning) return null;
        }
        throw error;
      }
    });

  if (!modelOverview)
    return (
      <Panel>
        <PanelHeader title="Available models" />
        {modelError || connectionState === "disconnected" ? (
          <p role="alert" className="p-4 text-sm text-critical">
            {modelError ? errorMessage(modelError) : "FastAPI is disconnected."}
          </p>
        ) : (
          <div
            role="status"
            aria-label="Loading models"
            className="m-4 h-20 animate-pulse rounded-lg bg-secondary"
          />
        )}
      </Panel>
    );
  const active = modelOverview.models.filter((model) => model.settings.enabled);
  return (
    <div className="grid gap-4">
      <Panel>
        <PanelHeader
          title="Active models"
          description={active.length ? `${active.length} enabled` : "No models enabled"}
          action={modelOverview.dirty ? <Badge>Unsaved</Badge> : null}
        />
        <div className="space-y-3 p-4">
          <div className="flex flex-wrap gap-2">
            {active.map((model) => (
              <Badge key={model.id}>
                <span
                  className="mr-1 inline-block size-2 rounded-full"
                  style={{ background: model.settings.color }}
                />
                {model.name}
              </Badge>
            ))}
          </div>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" disabled={busy} onClick={() => action("enable-all")}>
              Enable all models
            </Button>
            <Button
              size="sm"
              disabled={busy || !active.length}
              onClick={() => action("disable-all")}
            >
              Disable all models
            </Button>
            <Button size="sm" disabled={busy || !active.length} onClick={() => action("reload")}>
              Reload active models
            </Button>
            <Button size="sm" disabled={busy} onClick={() => action("restore-defaults")}>
              Restore default configuration
            </Button>
            <Button
              size="sm"
              variant="primary"
              disabled={busy || !modelOverview.dirty}
              onClick={() => action("save")}
            >
              Save configuration
            </Button>
          </div>
          {change.isPending && (
            <p role="status" className="text-xs text-muted-foreground">
              Applying changes…
            </p>
          )}
          {warning && (
            <div role="alert" className="space-y-2 rounded-lg bg-secondary p-3 text-sm">
              <p>{warning}</p>
              <div className="flex gap-2">
                <Button
                  size="sm"
                  disabled={busy}
                  onClick={() => action("enable-all", undefined, true)}
                >
                  Enable anyway
                </Button>
                <Button size="sm" variant="ghost" onClick={() => setWarning(null)}>
                  Cancel
                </Button>
              </div>
            </div>
          )}
        </div>
      </Panel>
      <GpuResources gpu={status?.gpu} />
      <Panel>
        <PanelHeader
          title="Inference settings"
          description={`Effective scheduling · ${modelOverview.effective_mode}`}
        />
        <InferenceForm
          key={JSON.stringify(modelOverview.inference)}
          settings={modelOverview.inference}
          busy={busy}
          update={(settings) => change.mutate(() => api.updateInference(settings))}
        />
      </Panel>
      <section aria-label="Available models" className="space-y-3">
        <h2 className="text-lg font-semibold">Available models</h2>
        <div className="grid gap-4 xl:grid-cols-2">
          {modelOverview.models.map((model) => (
            <ModelCard
              key={model.id + JSON.stringify({ ...model.settings, enabled: false })}
              model={model}
              busy={busy}
              update={(settings) =>
                change.mutate(async () => {
                  const next = await api.updateModel(model.id, settings);
                  clearFrame(true);
                  return next;
                })
              }
              reload={() => action("reload", model.id)}
              select={() => action("select", model.id)}
              selected={active.length === 1 && active[0]?.id === model.id}
            />
          ))}
        </div>
      </section>
    </div>
  );
}
