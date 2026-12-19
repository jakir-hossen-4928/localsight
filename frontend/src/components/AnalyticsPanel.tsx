import {
  BarChart3,
  Camera,
  ChartNoAxesColumnIncreasing,
  Database,
  Gauge,
  PieChart as PieChartIcon,
} from "lucide-react";
import { useMemo } from "react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Line,
  LineChart,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { useVisionSystem } from "@/lib/use-vision-system";
import { formatTime } from "@/lib/vision-utils";
import { EmptyState, Panel, PanelHeader } from "./ui";

const CHART_COLORS = [
  "var(--info)",
  "var(--success)",
  "var(--warning)",
  "var(--critical)",
  "var(--muted-foreground)",
];

function ChartTooltip({
  active,
  payload,
  label,
}: {
  active?: boolean;
  payload?: { name?: string; value?: number }[];
  label?: string;
}) {
  if (!active || !payload?.length) return null;
  return (
    <div className="rounded-lg border border-border bg-card px-3 py-2 text-xs shadow-modal">
      <p className="mb-1 font-medium">{label}</p>
      {payload.map((item, index) => (
        <p key={`${item.name}-${index}`} className="text-muted-foreground">
          {item.name}: <span className="font-mono text-foreground">{item.value}</span>
        </p>
      ))}
    </div>
  );
}

export function AnalyticsPanel() {
  const { events, metricsHistory, connectionState, modelOverview } = useVisionSystem();
  const data = useMemo(() => {
    const activityMap = new Map<string, number>();
    const objectsMap = new Map<string, number>();
    const categoriesMap = new Map<string, number>();
    const camerasMap = new Map<string, number>();
    const modelsMap = new Map<string, number>();
    events.forEach((event) => {
      const date = new Date(event.timestamp);
      const bucket = Number.isNaN(date.getTime())
        ? "Unknown"
        : date.toLocaleTimeString("en", { hour: "2-digit", minute: "2-digit", hour12: false });
      activityMap.set(bucket, (activityMap.get(bucket) ?? 0) + 1);
      if (event.label) {
        objectsMap.set(event.label, (objectsMap.get(event.label) ?? 0) + 1);
        categoriesMap.set(event.label, (categoriesMap.get(event.label) ?? 0) + 1);
      }
      const camera = event.cameraName ?? "Unspecified";
      camerasMap.set(camera, (camerasMap.get(camera) ?? 0) + 1);
      const sources = event.models?.length
        ? event.models.map((model) => model.name)
        : [event.model ?? "Unspecified"];
      for (const model of sources) modelsMap.set(model, (modelsMap.get(model) ?? 0) + 1);
    });
    const toRows = (map: Map<string, number>) =>
      [...map.entries()]
        .map(([name, value]) => ({ name, value }))
        .sort((a, b) => b.value - a.value);
    return {
      activity: [...activityMap.entries()].map(([time, count]) => ({ time, count })).reverse(),
      objects: toRows(objectsMap).slice(0, 8),
      categories: toRows(categoriesMap).slice(0, 5),
      cameras: toRows(camerasMap),
      models: toRows(modelsMap),
    };
  }, [events]);

  if (!events.length) {
    return (
      <Panel>
        <EmptyState
          icon={<BarChart3 className="size-5" />}
          title="No detection analytics yet"
          description={
            connectionState === "connected"
              ? "Run detection to build charts from the backend's actual SQLite history."
              : "Connect FastAPI and run detection. This dashboard never fills charts with sample data."
          }
        />
      </Panel>
    );
  }

  return (
    <div className="grid gap-4 xl:grid-cols-2">
      <Panel className="overflow-hidden xl:col-span-2">
        <PanelHeader
          title="Detection activity"
          description="History records grouped by time"
          action={
            <span className="font-mono text-[10px] text-muted-foreground">
              {events.length} TOTAL EVENTS
            </span>
          }
        />
        <div className="h-64 p-4">
          <ResponsiveContainer width="100%" height="100%">
            <LineChart data={data.activity}>
              <CartesianGrid stroke="var(--border)" vertical={false} />
              <XAxis
                dataKey="time"
                tick={{ fill: "var(--muted-foreground)", fontSize: 10 }}
                axisLine={false}
                tickLine={false}
              />
              <YAxis
                allowDecimals={false}
                tick={{ fill: "var(--muted-foreground)", fontSize: 10 }}
                axisLine={false}
                tickLine={false}
                width={30}
              />
              <Tooltip content={<ChartTooltip />} />
              <Line
                type="monotone"
                dataKey="count"
                name="Detections"
                stroke="var(--info)"
                strokeWidth={2}
                dot={{ fill: "var(--card)", stroke: "var(--info)", strokeWidth: 2, r: 3 }}
                activeDot={{ r: 4 }}
                animationDuration={400}
              />
            </LineChart>
          </ResponsiveContainer>
        </div>
      </Panel>
      <Panel className="overflow-hidden">
        <PanelHeader
          title="Most detected objects"
          description="Actual history frequency"
          action={<ChartNoAxesColumnIncreasing className="size-4 text-muted-foreground" />}
        />
        <div className="h-64 p-4">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={data.objects} layout="vertical" margin={{ left: 12 }}>
              <CartesianGrid stroke="var(--border)" horizontal={false} />
              <XAxis
                type="number"
                allowDecimals={false}
                tick={{ fill: "var(--muted-foreground)", fontSize: 10 }}
                axisLine={false}
                tickLine={false}
              />
              <YAxis
                type="category"
                dataKey="name"
                width={76}
                tick={{ fill: "var(--muted-foreground)", fontSize: 10 }}
                axisLine={false}
                tickLine={false}
              />
              <Tooltip content={<ChartTooltip />} />
              <Bar
                dataKey="value"
                name="Events"
                fill="var(--info)"
                radius={[0, 4, 4, 0]}
                barSize={16}
                animationDuration={400}
              />
            </BarChart>
          </ResponsiveContainer>
        </div>
      </Panel>
      <Panel className="overflow-hidden">
        <PanelHeader
          title="Object distribution"
          description="Detected labels by share"
          action={<PieChartIcon className="size-4 text-muted-foreground" />}
        />
        <div className="grid h-64 grid-cols-[1.2fr_1fr] items-center p-4">
          <ResponsiveContainer width="100%" height="100%">
            <PieChart>
              <Pie
                data={data.categories}
                dataKey="value"
                nameKey="name"
                innerRadius={48}
                outerRadius={74}
                paddingAngle={3}
                stroke="var(--card)"
                strokeWidth={2}
                animationDuration={400}
              >
                {data.categories.map((entry, index) => (
                  <Cell key={entry.name} fill={CHART_COLORS[index % CHART_COLORS.length]} />
                ))}
              </Pie>
              <Tooltip content={<ChartTooltip />} />
            </PieChart>
          </ResponsiveContainer>
          <div className="space-y-2.5">
            {data.categories.map((entry, index) => (
              <div key={entry.name} className="flex items-center gap-2 text-xs">
                <span
                  className="size-2 rounded-full"
                  style={{ backgroundColor: CHART_COLORS[index % CHART_COLORS.length] }}
                />
                <span className="min-w-0 flex-1 truncate capitalize text-muted-foreground">
                  {entry.name}
                </span>
                <span className="font-mono text-foreground">{entry.value}</span>
              </div>
            ))}
          </div>
        </div>
      </Panel>
      <Panel className="overflow-hidden">
        <PanelHeader
          title="Camera activity"
          description="Events by reported source"
          action={<Camera className="size-4 text-muted-foreground" />}
        />
        <div className="h-56 p-4">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={data.cameras}>
              <CartesianGrid stroke="var(--border)" vertical={false} />
              <XAxis
                dataKey="name"
                tick={{ fill: "var(--muted-foreground)", fontSize: 10 }}
                axisLine={false}
                tickLine={false}
              />
              <YAxis
                allowDecimals={false}
                tick={{ fill: "var(--muted-foreground)", fontSize: 10 }}
                axisLine={false}
                tickLine={false}
                width={30}
              />
              <Tooltip content={<ChartTooltip />} />
              <Bar
                dataKey="value"
                name="Events"
                fill="var(--success)"
                radius={[4, 4, 0, 0]}
                barSize={28}
                animationDuration={400}
              />
            </BarChart>
          </ResponsiveContainer>
        </div>
      </Panel>
      <Panel className="overflow-hidden">
        <PanelHeader
          title="Detection source"
          description="History records by contributing model"
          action={<Database className="size-4 text-muted-foreground" />}
        />
        <div className="p-4">
          {data.models.map((item, index) => (
            <div key={item.name} className="border-b border-border/70 py-3 last:border-0">
              <div className="mb-2 flex items-center justify-between gap-3 text-xs">
                <span className="truncate font-medium">{item.name}</span>
                <span className="font-mono text-muted-foreground">{item.value}</span>
              </div>
              <div className="h-1.5 overflow-hidden rounded-full bg-muted">
                <div
                  className="h-full rounded-full"
                  style={{
                    width: `${(item.value / events.length) * 100}%`,
                    backgroundColor: CHART_COLORS[index % CHART_COLORS.length],
                  }}
                />
              </div>
            </div>
          ))}
        </div>
      </Panel>
      <Panel className="overflow-hidden xl:col-span-2">
        <PanelHeader title="Model performance" description="Current backend session" />
        <div className="overflow-x-auto p-4">
          <table className="w-full text-left text-xs">
            <thead className="text-muted-foreground">
              <tr>
                {["Model", "Inferences", "Detections", "Errors", "Avg. latency"].map((label) => (
                  <th key={label} scope="col" className="px-2 pb-2">
                    {label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {modelOverview?.models.map((model) => (
                <tr className="border-t border-border" key={model.id}>
                  <th scope="row" className="p-2 font-medium">
                    {model.name}
                  </th>
                  <td className="p-2">{model.runs}</td>
                  <td className="p-2">{model.detections}</td>
                  <td className="p-2">{model.errors}</td>
                  <td className="p-2">
                    {model.average_latency_ms == null ? "—" : `${model.average_latency_ms} ms`}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Panel>
      <Panel className="overflow-hidden xl:col-span-2">
        <PanelHeader
          title="System performance history"
          description="Measured telemetry samples from the backend"
          action={<Gauge className="size-4 text-muted-foreground" />}
        />
        {metricsHistory.length ? (
          <div className="h-52 p-4">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={metricsHistory}>
                <XAxis dataKey="timestamp" tickFormatter={formatTime} />
                <YAxis unit=" ms" />
                <Tooltip />
                <Line dataKey="latencyMs" name="Inference latency (ms)" stroke="var(--info)" />
              </LineChart>
            </ResponsiveContainer>
          </div>
        ) : (
          <EmptyState
            compact
            icon={<Gauge className="size-4" />}
            title="No latency samples in this session"
            description="Run detection to record inference times."
          />
        )}
      </Panel>
    </div>
  );
}
