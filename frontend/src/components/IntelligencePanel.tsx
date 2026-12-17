import { AnimatePresence, motion } from "framer-motion";
import { Bell, ChevronRight, Clock3, ShieldAlert } from "lucide-react";
import { useVisionSystem } from "@/lib/use-vision-system";
import type { VisionEvent } from "@/lib/vision-types";
import { detectionKey, formatConfidence, formatTime } from "@/lib/vision-utils";
import { Badge, Button, EmptyState, Panel, PanelHeader, StatusDot } from "./ui";

export function eventLabel(event: VisionEvent): string {
  if (event.message) return event.message;
  if (event.label) return `${event.label} ${event.type.replaceAll("_", " ")}`;
  return event.type.replaceAll("_", " ").replace(/^./, (letter) => letter.toUpperCase());
}

export function IntelligencePanel({ onOpenAlerts }: { onOpenAlerts: () => void }) {
  const { detections, selectedId, setSelectedId, events, connectionState, settings } =
    useVisionSystem();
  const alerts = events
    .filter(
      (event) =>
        event.severity !== "info" ||
        event.type.includes("alert") ||
        event.type.includes("disconnect"),
    )
    .slice(0, 3);
  return (
    <div className="flex min-w-0 flex-col gap-4">
      <Panel className="overflow-hidden">
        <PanelHeader title="Detection inspector" />
        {detections.length ? (
          <table className="w-full table-fixed text-left text-xs">
            <caption className="sr-only">Objects in the current detection frame</caption>
            <thead className="border-b border-border bg-secondary/45 text-muted-foreground">
              <tr>
                <th scope="col" className="px-2 py-2 font-medium sm:px-3">
                  Detected object
                </th>
                <th scope="col" className="px-2 py-2 font-medium sm:px-3">
                  Detection confidence
                </th>
                <th scope="col" className="px-2 py-2 font-medium sm:px-3">
                  Tracking ID
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border/70">
              {detections.map((detection) => {
                const key = detectionKey(detection);
                const isSelected = key === selectedId;
                return (
                  <tr key={key} className={isSelected ? "bg-secondary/40" : undefined}>
                    <th scope="row" className="px-2 py-1 sm:px-3">
                      <button
                        type="button"
                        aria-pressed={isSelected}
                        onClick={() => setSelectedId(key)}
                        className="w-full cursor-pointer rounded-sm py-1 text-left wrap-anywhere font-semibold hover:text-info"
                      >
                        {detection.label}
                      </button>
                    </th>
                    <td className="px-2 py-2 font-mono font-semibold tabular-nums text-success sm:px-3">
                      {formatConfidence(detection.confidence)}
                    </td>
                    <td className="px-2 py-2 font-mono wrap-anywhere sm:px-3">
                      {detection.trackId ?? "Not provided"}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        ) : (
          <p className="px-4 py-4 text-xs text-muted-foreground">No objects detected</p>
        )}
      </Panel>

      <Panel className="overflow-hidden">
        <PanelHeader
          title="Alert center"
          description={`${alerts.length} recent priority events`}
          action={
            <Button size="sm" variant="ghost" onClick={onOpenAlerts}>
              View all
              <ChevronRight className="size-3.5" />
            </Button>
          }
        />
        {alerts.length ? (
          <div className="divide-y divide-border/70">
            {alerts.map((event) => (
              <motion.div
                key={event.id}
                initial={{ opacity: 0, x: 5 }}
                animate={{ opacity: 1, x: 0 }}
                className="flex gap-3 px-4 py-3"
              >
                <div
                  className={`mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-lg ${event.severity === "critical" ? "bg-critical-soft text-critical" : "bg-warning-soft text-warning"}`}
                >
                  <ShieldAlert className="size-3.5" />
                </div>
                <div className="min-w-0 flex-1">
                  <p className="line-clamp-2 text-xs leading-5 font-medium">{eventLabel(event)}</p>
                  <p className="mt-1 flex items-center gap-1.5 font-mono text-[10px] text-muted-foreground">
                    <Clock3 className="size-3" />
                    {formatTime(event.timestamp)} · {event.cameraName ?? "System"}
                  </p>
                </div>
              </motion.div>
            ))}
          </div>
        ) : (
          <EmptyState
            compact
            icon={<Bell className="size-4" />}
            title="No priority alerts"
            description="Configured alerts and connection events will appear here."
          />
        )}
        <div className="flex items-center justify-between border-t border-border bg-secondary/35 px-4 py-2.5 text-[10px] text-muted-foreground">
          <span className="flex items-center gap-1.5">
            <StatusDot state={connectionState === "connected" ? "online" : "offline"} />
            Alert rules active locally
          </span>
          <span>Sound {settings.soundEnabled ? "on" : "off"}</span>
        </div>
      </Panel>
    </div>
  );
}
