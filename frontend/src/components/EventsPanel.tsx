import { useMutation, useQueryClient } from "@tanstack/react-query";
import { AnimatePresence, motion } from "framer-motion";
import {
  Activity,
  BellRing,
  CameraOff,
  CheckCircle2,
  ChevronRight,
  Download,
  Eye,
  FileClock,
  Search,
  Trash2,
} from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { useVisionSystem } from "@/lib/use-vision-system";
import type { VisionEvent } from "@/lib/vision-types";
import { downloadBlob, eventsToCsv, formatConfidence, formatTime } from "@/lib/vision-utils";
import { eventLabel } from "./IntelligencePanel";
import { Badge, Button, EmptyState, Modal, Panel, PanelHeader } from "./ui";

function EventIcon({ event }: { event: VisionEvent }) {
  const className = "size-3.5";
  if (event.type.includes("disconnect")) return <CameraOff className={className} />;
  if (event.type.includes("alert")) return <BellRing className={className} />;
  if (event.type.includes("complete")) return <CheckCircle2 className={className} />;
  return <Activity className={className} />;
}

export function EventRow({
  event,
  onView,
}: {
  event: VisionEvent;
  onView?: (event: VisionEvent) => void;
}) {
  return (
    <motion.div
      layout
      initial={{ opacity: 0, y: -4 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0 }}
      className="group flex items-center gap-3 px-4 py-3 transition-colors hover:bg-secondary/40"
    >
      <div
        className={`flex size-8 shrink-0 items-center justify-center rounded-lg ${event.severity === "critical" ? "bg-critical-soft text-critical" : event.severity === "warning" ? "bg-warning-soft text-warning" : "bg-info-soft text-info"}`}
      >
        <EventIcon event={event} />
      </div>
      <div className="min-w-0 flex-1">
        <p className="truncate text-xs font-medium text-foreground">{eventLabel(event)}</p>
        <p className="mt-1 truncate font-mono text-[10px] text-muted-foreground">
          {event.cameraName ?? "System"}
          {event.models?.length
            ? ` · ${event.models.map((model) => model.name).join(", ")}`
            : event.model
              ? ` · ${event.model}`
              : ""}
          {event.trackId ? ` · TRACK ${event.trackId}` : ""}
          {event.confidence !== null ? ` · ${formatConfidence(event.confidence)}` : ""}
        </p>
      </div>
      <div className="shrink-0 text-right">
        <p className="font-mono text-[10px] text-muted-foreground">{formatTime(event.timestamp)}</p>
        <p className="mt-1 text-[10px] text-muted-foreground capitalize">{event.severity}</p>
      </div>
      {onView ? (
        <Button
          size="icon"
          variant="ghost"
          className="size-8"
          aria-label={`View event ${event.id}`}
          onClick={() => onView(event)}
        >
          <ChevronRight className="size-3.5" />
        </Button>
      ) : null}
    </motion.div>
  );
}

export function RecentEvents({ onOpenEvents }: { onOpenEvents: () => void }) {
  const { events } = useVisionSystem();
  return (
    <Panel className="overflow-hidden">
      <PanelHeader
        title="Recent activity"
        description="Detection and system event timeline"
        action={
          <Button size="sm" variant="ghost" onClick={onOpenEvents}>
            Full history
            <ChevronRight className="size-3.5" />
          </Button>
        }
      />
      {events.length ? (
        <div className="divide-y divide-border/70">
          <AnimatePresence initial={false}>
            {events.slice(0, 4).map((event) => (
              <EventRow key={event.id} event={event} />
            ))}
          </AnimatePresence>
        </div>
      ) : (
        <EmptyState
          compact
          icon={<FileClock className="size-4" />}
          title="No event history"
          description="Run a detection to create a real entry in the backend's local history."
        />
      )}
    </Panel>
  );
}

export function EventsPanel({
  query,
  severity,
  type,
  onQueryChange,
  onSeverityChange,
  onTypeChange,
}: {
  query: string;
  severity: string;
  type: string;
  onQueryChange: (value: string) => void;
  onSeverityChange: (value: string) => void;
  onTypeChange: (value: string) => void;
}) {
  const {
    api,
    events,
    clearEventsLocally,
    connectionState,
    settings,
    status,
    historyLoading,
    historyError,
  } = useVisionSystem();
  const client = useQueryClient();
  const [selectedEvent, setSelectedEvent] = useState<VisionEvent | null>(null);
  const [confirmClear, setConfirmClear] = useState(false);
  const [confirmItem, setConfirmItem] = useState(false);
  const [date, setDate] = useState("");
  const [oldestFirst, setOldestFirst] = useState(false);
  const types = [...new Set(events.map((event) => event.type))].sort();
  const filtered = events
    .filter((event) => {
      const haystack =
        `${event.label ?? ""} ${event.trackId ?? ""} ${event.cameraName ?? ""} ${event.message ?? ""} ${event.type}`.toLowerCase();
      return (
        (!query || haystack.includes(query.toLowerCase())) &&
        (severity === "all" || event.severity === severity) &&
        (type === "all" || event.type === type) &&
        (!date || event.timestamp.slice(0, 10) === date)
      );
    })
    .sort((a, b) =>
      oldestFirst ? a.timestamp.localeCompare(b.timestamp) : b.timestamp.localeCompare(a.timestamp),
    );
  const clearMutation = useMutation({
    mutationFn: () => api.clearEvents(),
    onSuccess: () => {
      clearEventsLocally();
      setConfirmClear(false);
      toast.success("Backend detection history cleared.");
    },
    onError: (error) =>
      toast.error(error instanceof Error ? error.message : "History could not be cleared."),
  });
  const itemMutation = useMutation({
    mutationFn: (id: string) => {
      if (!status?.canDeleteHistoryItem || !/^\d+$/.test(id))
        throw new Error("Individual deletion is unavailable.");
      return api.clearEvents(id);
    },
    onSuccess: async () => {
      await client.invalidateQueries({ queryKey: ["vision-events", settings.baseUrl] });
      setSelectedEvent(null);
      setConfirmItem(false);
      toast.success("Detection removed.");
    },
    onError: (error) =>
      toast.error(error instanceof Error ? error.message : "Detection could not be removed."),
  });

  function exportEvents(): void {
    if (!filtered.length) return;
    downloadBlob(
      new Blob([eventsToCsv(filtered)], { type: "text/csv;charset=utf-8" }),
      `vision-history-${new Date().toISOString().slice(0, 10)}.csv`,
    );
    toast.success(`${filtered.length} events exported.`);
  }

  return (
    <>
      <Panel className="overflow-hidden">
        <PanelHeader
          title="Event history"
          description={`${filtered.length} of ${events.length} backend and live events`}
          action={
            <div className="flex gap-2">
              <Button size="sm" onClick={exportEvents} disabled={!filtered.length}>
                <Download className="size-3.5" />
                Export CSV
              </Button>
              <Button
                size="sm"
                variant="danger"
                onClick={() => setConfirmClear(true)}
                disabled={!events.length || connectionState !== "connected"}
              >
                <Trash2 className="size-3.5" />
                Clear history
              </Button>
            </div>
          }
        />
        <div className="grid gap-3 border-b border-border bg-secondary/30 p-3 sm:grid-cols-[minmax(0,1fr)_170px_190px]">
          <label className="relative">
            <span className="sr-only">Search events</span>
            <Search className="absolute top-1/2 left-3 size-3.5 -translate-y-1/2 text-muted-foreground" />
            <input
              value={query}
              onChange={(event) => onQueryChange(event.target.value)}
              placeholder="Search object, track, camera…"
              className="h-9 w-full rounded-lg border border-border bg-card pr-3 pl-9 text-xs outline-hidden placeholder:text-muted-foreground/70 focus:ring-3 focus:ring-ring/20"
            />
          </label>
          <select
            aria-label="Filter event severity"
            value={severity}
            onChange={(event) => onSeverityChange(event.target.value)}
            className="h-9 cursor-pointer rounded-lg border border-border bg-card px-3 text-xs outline-hidden focus:ring-3 focus:ring-ring/20"
          >
            <option value="all">All severities</option>
            <option value="info">Information</option>
            <option value="warning">Warning</option>
            <option value="critical">Critical</option>
          </select>
          <select
            aria-label="Filter event type"
            value={type}
            onChange={(event) => onTypeChange(event.target.value)}
            className="h-9 cursor-pointer rounded-lg border border-border bg-card px-3 text-xs outline-hidden focus:ring-3 focus:ring-ring/20"
          >
            <option value="all">All event types</option>
            {types.map((item) => (
              <option key={item} value={item}>
                {item.replaceAll("_", " ")}
              </option>
            ))}
          </select>
        </div>
        <div className="flex flex-wrap items-end gap-4 border-b border-border p-3 text-sm">
          <label className="grid gap-1">
            Date (UTC)
            <input
              className="rounded-lg border border-border bg-card p-2"
              type="date"
              value={date}
              onChange={(event) => setDate(event.target.value)}
            />
          </label>
          <label className="grid gap-1">
            Sort by time
            <select
              className="rounded-lg border border-border bg-card p-2"
              value={oldestFirst ? "oldest" : "newest"}
              onChange={(event) => setOldestFirst(event.target.value === "oldest")}
            >
              <option value="newest">Newest first</option>
              <option value="oldest">Oldest first</option>
            </select>
          </label>
        </div>
        {historyError && (
          <p role="alert" className="p-3 text-sm text-critical">
            {historyError}
          </p>
        )}
        {filtered.length ? (
          <div className="divide-y divide-border/70">
            <AnimatePresence initial={false}>
              {filtered.map((event) => (
                <EventRow key={event.id} event={event} onView={setSelectedEvent} />
              ))}
            </AnimatePresence>
          </div>
        ) : (
          <EmptyState
            icon={<Search className="size-5" />}
            title={
              historyLoading
                ? "Loading history"
                : events.length
                  ? "No matching events"
                  : "History is empty"
            }
            description={
              events.length
                ? "Change the search or filters to see other events."
                : "Detection results saved by FastAPI will appear here."
            }
          />
        )}
      </Panel>

      <Modal
        open={selectedEvent !== null && !confirmItem}
        onOpenChange={(open) => {
          if (!open) setSelectedEvent(null);
        }}
        title="Event details"
        description="A single entry from the activity timeline."
      >
        {selectedEvent ? (
          <div className="p-5">
            <div className="flex items-center gap-3">
              <div className="flex size-10 items-center justify-center rounded-xl bg-info-soft text-info">
                <EventIcon event={selectedEvent} />
              </div>
              <div>
                <p className="text-sm font-semibold">{eventLabel(selectedEvent)}</p>
                <p className="mt-1 font-mono text-[10px] text-muted-foreground">
                  {selectedEvent.id}
                </p>
              </div>
            </div>
            <dl className="mt-5 divide-y divide-border rounded-lg border border-border px-3">
              {[
                ["Timestamp", new Date(selectedEvent.timestamp).toLocaleString()],
                ["Type", selectedEvent.type],
                ["Object", selectedEvent.label ?? "N/A"],
                ["Tracking ID", selectedEvent.trackId ?? "N/A"],
                ...(selectedEvent.cameraName ? [["Camera", selectedEvent.cameraName]] : []),
                ["Confidence", formatConfidence(selectedEvent.confidence)],
                ["Severity", selectedEvent.severity],
              ].map(([label, value]) => (
                <div key={label} className="flex justify-between gap-4 py-3 text-xs">
                  <dt className="text-muted-foreground">{label}</dt>
                  <dd className="text-right font-medium break-all">{value}</dd>
                </div>
              ))}
            </dl>
            <Button className="mt-5 w-full" onClick={() => setSelectedEvent(null)}>
              <Eye className="size-4" />
              Close event
            </Button>
          </div>
        ) : null}
        {selectedEvent && status?.canDeleteHistoryItem && /^\d+$/.test(selectedEvent.id) && (
          <div className="px-5 pb-5">
            <Button variant="danger" onClick={() => setConfirmItem(true)}>
              Delete selected detection
            </Button>
          </div>
        )}
      </Modal>
      <Modal
        open={confirmItem}
        onOpenChange={setConfirmItem}
        title="Delete this detection?"
        description="This removes the selected record from local history."
      >
        <div className="flex justify-end gap-2 p-5">
          <Button onClick={() => setConfirmItem(false)}>Cancel</Button>
          <Button
            variant="danger"
            disabled={itemMutation.isPending || !selectedEvent}
            onClick={() => {
              if (selectedEvent) itemMutation.mutate(selectedEvent.id);
            }}
          >
            Delete detection
          </Button>
        </div>
      </Modal>

      <Modal
        open={confirmClear}
        onOpenChange={setConfirmClear}
        title="Clear detection history?"
        description="This permanently deletes the history stored by your FastAPI backend. This action cannot be undone."
      >
        <div className="flex justify-end gap-2 p-5">
          <Button onClick={() => setConfirmClear(false)}>Cancel</Button>
          <Button
            variant="danger"
            disabled={clearMutation.isPending}
            onClick={() => clearMutation.mutate()}
          >
            <Trash2 className="size-4" />
            {clearMutation.isPending ? "Clearing…" : "Clear backend history"}
          </Button>
        </div>
      </Modal>
    </>
  );
}
