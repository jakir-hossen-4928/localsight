import { Link, useNavigate } from "@tanstack/react-router";
import {
  Activity,
  BarChart3,
  Bell,
  Camera,
  Crosshair,
  Database,
  LayoutDashboard,
  ScanLine,
  Settings,
  Video,
} from "lucide-react";
import { lazy, Suspense, useEffect, useState } from "react";
import { useVisionSystem } from "@/lib/use-vision-system";
import type { ViewId } from "@/lib/vision-types";
import { detectionKey, formatConfidence, formatTime } from "@/lib/vision-utils";
import { ModelControls } from "./ModelControls";
import { CameraWorkspace } from "./CameraWorkspace";
import { EventsPanel, EventRow, RecentEvents } from "./EventsPanel";
import { IntelligencePanel } from "./IntelligencePanel";
import { CameraControls, DatasetPanel, SettingsPanel } from "./DashboardControls";
import { Badge, Button, EmptyState, Panel, PanelHeader } from "./ui";

const AnalyticsPanel = lazy(() =>
  import("./AnalyticsPanel").then(({ AnalyticsPanel: Panel }) => ({ default: Panel })),
);

export const dashboardViews = [
  { id: "overview", title: "Overview", icon: LayoutDashboard },
  { id: "monitor", title: "Live monitoring", icon: Video },
  { id: "cameras", title: "Cameras", icon: Camera },
  { id: "events", title: "Detection events", icon: Activity },
  { id: "tracking", title: "Tracking", icon: Crosshair },
  { id: "analytics", title: "Analytics", icon: BarChart3 },
  { id: "alerts", title: "Alerts", icon: Bell },
  { id: "models", title: "Models", icon: ScanLine },
  { id: "datasets", title: "Roboflow datasets", icon: Database },
  { id: "settings", title: "Settings", icon: Settings },
] as const;

function HistoryView() {
  const [query, setQuery] = useState("");
  const [severity, setSeverity] = useState("all");
  const [type, setType] = useState("all");
  return (
    <EventsPanel
      query={query}
      severity={severity}
      type={type}
      onQueryChange={setQuery}
      onSeverityChange={setSeverity}
      onTypeChange={setType}
    />
  );
}

function AlertsView() {
  const { events, dismissedAlertIds, dismissAlert, restoreAlerts } = useVisionSystem();
  const alerts = events.filter(
    (event) => event.severity !== "info" && !dismissedAlertIds.has(event.id),
  );
  return (
    <Panel>
      <PanelHeader
        title="Recent priority events"
        action={
          <Button size="sm" onClick={restoreAlerts} disabled={!dismissedAlertIds.size}>
            Restore dismissed
          </Button>
        }
      />
      {alerts.length ? (
        alerts.map((event) => (
          <div
            key={event.id}
            className="flex flex-wrap items-center justify-between border-b border-border last:border-0"
          >
            <div className="min-w-0 flex-1">
              <EventRow event={event} />
            </div>
            <Button
              className="m-2"
              variant="ghost"
              size="sm"
              onClick={() => dismissAlert(event.id)}
            >
              Dismiss
            </Button>
          </div>
        ))
      ) : (
        <EmptyState
          icon={<Bell />}
          title="No priority alerts"
          description="Camera connection and configured detection alerts appear here."
        />
      )}
    </Panel>
  );
}

function TrackingView() {
  const { detections } = useVisionSystem();
  return (
    <Panel>
      <PanelHeader
        title="Latest detected objects"
        description="Persistent tracking IDs are unavailable from this detector."
      />
      {detections.length ? (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <caption className="sr-only">Latest analysis results</caption>
            <thead>
              <tr>
                {["Object", "Confidence", "Tracking ID", "Received"].map((column) => (
                  <th key={column} scope="col" className="px-4 py-3">
                    {column}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {detections.map((item) => (
                <tr key={detectionKey(item)} className="border-t border-border">
                  <th scope="row" className="px-4 py-3 font-medium">
                    {item.label}
                  </th>
                  <td className="px-4 py-3">{formatConfidence(item.confidence)}</td>
                  <td className="px-4 py-3">{item.trackId ?? "Unavailable"}</td>
                  <td className="px-4 py-3">{formatTime(item.timestamp)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <EmptyState
          icon={<Crosshair />}
          title="No current detections"
          description="Analyze a frame in Live monitoring to populate this view."
        />
      )}
    </Panel>
  );
}

export function Dashboard({ view }: { view: ViewId }) {
  const navigate = useNavigate();
  const { status, connectionState, metrics } = useVisionSystem();
  const title = dashboardViews.find((item) => item.id === view)?.title ?? "Overview";
  const go = (next: Exclude<ViewId, "overview">) => {
    void navigate({ to: "/$view", params: { view: next } });
  };
  useEffect(() => {
    document.title = `${title} · LocalSight`;
  }, [title]);
  return (
    <div className="min-h-screen lg:grid lg:grid-cols-[224px_minmax(0,1fr)]">
      <aside className="border-b border-border bg-card lg:sticky lg:top-0 lg:h-screen lg:border-r lg:border-b-0">
        <a
          href="#dashboard-content"
          className="sr-only z-50 focus:not-sr-only focus:absolute focus:bg-card focus:p-2"
        >
          Skip to content
        </a>
        <Link to="/" className="flex items-center gap-3 px-5 py-5 font-semibold tracking-tight">
          <img src="/localsight.svg" alt="" width={36} height={36} />
          LocalSight
        </Link>
        <nav
          aria-label="Dashboard"
          className="grid grid-cols-2 gap-1 px-3 pb-4 sm:grid-cols-4 lg:grid-cols-1"
        >
          {dashboardViews.map(({ id, title: name, icon: Icon }) => {
            const className = `flex min-h-10 items-center gap-2 rounded-lg px-3 text-sm focus-visible:outline-2 focus-visible:outline-ring ${view === id ? "bg-info-soft font-semibold text-info" : "text-muted-foreground hover:bg-secondary"}`;
            return id === "overview" ? (
              <Link
                key={id}
                to="/"
                aria-current={view === id ? "page" : undefined}
                className={className}
              >
                <Icon className="size-4 shrink-0" />
                {name}
              </Link>
            ) : (
              <Link
                key={id}
                to="/$view"
                params={{ view: id }}
                aria-current={view === id ? "page" : undefined}
                className={className}
              >
                <Icon className="size-4 shrink-0" />
                {name}
              </Link>
            );
          })}
        </nav>
      </aside>
      <main className="min-w-0 px-4 pb-8 pt-6 sm:px-6 xl:px-8">
        <header className="mb-5 flex flex-wrap items-center justify-between gap-3">
          <h1
            id="dashboard-content"
            tabIndex={-1}
            className="text-2xl font-semibold tracking-[-0.035em]"
          >
            {title}
          </h1>
          <div className="flex flex-wrap items-center gap-2" aria-label="System status">
            <Badge tone={connectionState === "connected" ? "success" : "warning"}>
              Backend {connectionState}
            </Badge>
            <Badge tone={status?.camera?.connected ? "success" : "neutral"}>
              Camera {status?.camera?.connected ? "live" : "offline"}
            </Badge>
            {status?.modelLoaded ? <Badge>{status.device ?? "Device unknown"}</Badge> : null}
            {metrics?.latencyMs != null ? <Badge>{metrics.latencyMs.toFixed(1)} ms</Badge> : null}
          </div>
        </header>
        {(view === "overview" || view === "monitor") && (
          <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,2.35fr)_minmax(300px,1fr)]">
            <div className="min-w-0 space-y-4">
              <CameraWorkspace mode={view} onOpenCameras={() => go("cameras")} />
              {view === "overview" && <RecentEvents onOpenEvents={() => go("events")} />}
            </div>
            <IntelligencePanel onOpenAlerts={() => go("alerts")} />
          </div>
        )}
        {view === "cameras" && <CameraControls />}
        {view === "events" && <HistoryView />}
        {view === "tracking" && <TrackingView />}
        {view === "analytics" && (
          <Suspense fallback={<p>Loading analytics…</p>}>
            <AnalyticsPanel />
          </Suspense>
        )}
        {view === "alerts" && <AlertsView />}
        {view === "models" && <ModelControls />}
        {view === "datasets" && <DatasetPanel />}
        {view === "settings" && <SettingsPanel />}
      </main>
    </div>
  );
}
