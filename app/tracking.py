from itertools import count


def box_overlap(first: list[float], second: list[float]) -> float:
    ax1, ay1, ax2, ay2 = first
    bx1, by1, bx2, by2 = second
    intersection = max(0, min(ax2, bx2) - max(ax1, bx1)) * max(0, min(ay2, by2) - max(ay1, by1))
    union = (ax2 - ax1) * (ay2 - ay1) + (bx2 - bx1) * (by2 - by1) - intersection
    return intersection / union if union > 0 else 0.0


class ObjectTracker:
    def __init__(self) -> None:
        self._ids = count(1)
        self._tracks: dict[int, tuple[int | str, list[float], float]] = {}

    def reset(self) -> None:
        self._tracks.clear()

    def update(self, detections: list[tuple[int | str, list[float]]], captured_at: float) -> list[int]:
        self._tracks = {
            track_id: track
            for track_id, track in self._tracks.items()
            if captured_at - track[2] <= 5.0
        }
        # shortcut: overlap needs nearby boxes, use motion or appearance if fast moves must retain IDs.
        candidates = []
        for index, (class_id, box) in enumerate(detections):
            for track_id, (previous_class, previous_box, _) in self._tracks.items():
                if class_id == previous_class:
                    overlap = box_overlap(box, previous_box)
                    if overlap >= 0.3:
                        candidates.append((-overlap, index, track_id))

        assignments = {}
        matched_tracks = set()
        for _, index, track_id in sorted(candidates):
            if index not in assignments and track_id not in matched_tracks:
                assignments[index] = track_id
                matched_tracks.add(track_id)

        ids = []
        for index, (class_id, box) in enumerate(detections):
            track_id = assignments[index] if index in assignments else next(self._ids)
            self._tracks[track_id] = (class_id, box, captured_at)
            ids.append(track_id)
        return ids
