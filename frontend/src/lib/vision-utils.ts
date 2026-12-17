import type { BoundingBox, Detection, Point, Severity, VisionEvent } from "./vision-types";

export function transformBox(
  box: BoundingBox,
  rotation: 0 | 90 | 180 | 270,
  mirror: boolean,
): BoundingBox {
  let result = { ...box };
  if (rotation === 90) {
    result = { x: 1 - box.y - box.height, y: box.x, width: box.height, height: box.width };
  } else if (rotation === 180) {
    result = {
      x: 1 - box.x - box.width,
      y: 1 - box.y - box.height,
      width: box.width,
      height: box.height,
    };
  } else if (rotation === 270) {
    result = { x: box.y, y: 1 - box.x - box.width, width: box.height, height: box.width };
  }
  return mirror ? { ...result, x: 1 - result.x - result.width } : result;
}

export function transformPoint(point: Point, rotation: 0 | 90 | 180 | 270, mirror: boolean): Point {
  let result = { ...point };
  if (rotation === 90) result = { x: 1 - point.y, y: point.x };
  if (rotation === 180) result = { x: 1 - point.x, y: 1 - point.y };
  if (rotation === 270) result = { x: point.y, y: 1 - point.x };
  return mirror ? { x: 1 - result.x, y: result.y } : result;
}

export function formatConfidence(value: number | null): string {
  return value === null ? "N/A" : `${(value * 100).toFixed(1)}%`;
}

export function formatNumber(value: number | null, digits = 0): string {
  return value === null || !Number.isFinite(value) ? "N/A" : value.toFixed(digits);
}

export function formatTime(value: string | null): string {
  if (!value) return "N/A";
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? "N/A"
    : new Intl.DateTimeFormat("en", {
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
        hour12: false,
      }).format(date);
}

export function formatDuration(firstSeen: string | null, lastSeen: string | null): string {
  if (!firstSeen || !lastSeen) return "N/A";
  const seconds = Math.max(
    0,
    (new Date(lastSeen).getTime() - new Date(firstSeen).getTime()) / 1000,
  );
  if (!Number.isFinite(seconds)) return "N/A";
  if (seconds < 60) return `${Math.round(seconds)}s`;
  return `${Math.floor(seconds / 60)}m ${Math.round(seconds % 60)}s`;
}

export function detectionKey(detection: Detection): string {
  return detection.trackId ?? detection.id;
}

export function mergeEvents(
  incoming: VisionEvent[],
  current: VisionEvent[],
  limit = 500,
): VisionEvent[] {
  const map = new Map<string, VisionEvent>();
  [...incoming, ...current].forEach((event) => {
    if (!map.has(event.id)) map.set(event.id, event);
  });
  const deduped: VisionEvent[] = [];
  for (const event of [...map.values()].sort((a, b) => b.timestamp.localeCompare(a.timestamp))) {
    const recent = deduped.find(
      (candidate) =>
        candidate.type === event.type &&
        candidate.trackId !== null &&
        candidate.trackId === event.trackId &&
        Math.abs(new Date(candidate.timestamp).getTime() - new Date(event.timestamp).getTime()) <
          10_000,
    );
    if (!recent) deduped.push(event);
    if (deduped.length >= limit) break;
  }
  return deduped;
}

function escapeCsv(value: string | number | null): string {
  const text = value === null ? "" : String(value);
  return `"${text.replaceAll('"', '""')}"`;
}

export function eventsToCsv(events: VisionEvent[]): string {
  const rows = [
    ["Timestamp", "Event", "Object", "Tracking ID", "Camera", "Confidence", "Severity", "Message"],
    ...events.map((event) => [
      event.timestamp,
      event.type,
      event.label,
      event.trackId,
      event.cameraName,
      event.confidence === null ? null : event.confidence.toFixed(4),
      event.severity,
      event.message,
    ]),
  ];
  return `\uFEFF${rows.map((row) => row.map((value) => escapeCsv(value)).join(",")).join("\r\n")}`;
}

export function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

export function severityWeight(severity: Severity): number {
  return severity === "critical" ? 3 : severity === "warning" ? 2 : 1;
}
