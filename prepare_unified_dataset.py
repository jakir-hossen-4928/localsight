#!/usr/bin/env python3
"""Safely merge multiple Roboflow YOLO datasets into one detection dataset.

- Keeps source datasets unchanged.
- Converts YOLO segmentation polygons to enclosing YOLO detection boxes.
- Remaps class IDs into one global class list.
- Merges case-insensitive duplicate class names.
- Excludes the ambiguous "Unknown Unlabeled" class by default.
- Preserves empty label files as negative images.
- Skips images with missing label files and reports them.
- Skips orphan label files and reports them.
- Deduplicates exact duplicate images by SHA-256 and prevents split leakage
  by preferring test > valid > train when the same image appears in multiple splits.
- Merges annotations from exact duplicate images before writing one output image.

Run from the project root:
  .venv\\Scripts\\python.exe prepare_unified_dataset.py --dry-run
  .venv\\Scripts\\python.exe prepare_unified_dataset.py

Use --overwrite only if you intentionally want to replace datasets/unified.
"""

from __future__ import annotations

import argparse
import csv
import hashlib
import json
import math
import re
import shutil
import sys
from collections import Counter, defaultdict
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import yaml

IMAGE_EXTENSIONS = {".jpg", ".jpeg", ".png", ".webp", ".bmp"}
SPLIT_PRIORITY = {"train": 0, "valid": 1, "test": 2}
# This label is ambiguous and is not useful as a concrete detection category.
# Remove it from this set only if you have inspected its images and want to keep it.
EXCLUDED_CLASSES = {"unknown unlabeled"}


@dataclass
class ImageRecord:
    dataset_name: str
    split: str
    image_path: Path
    digest: str
    annotations: list[tuple[int, float, float, float, float]]


def norm_name(value: Any) -> str:
    return " ".join(str(value).strip().casefold().split())


def safe_stem(value: str) -> str:
    value = re.sub(r"[^A-Za-z0-9_-]+", "_", value).strip("_")
    return value[:70] or "image"


def parse_names(raw_names: Any) -> list[str]:
    if isinstance(raw_names, list):
        return [str(x) for x in raw_names]
    if isinstance(raw_names, dict):
        pairs = sorted(raw_names.items(), key=lambda item: int(item[0]))
        return [str(value) for _, value in pairs]
    raise ValueError("data.yaml 'names' must be a list or numeric-key dictionary")


def load_dataset_yaml(dataset_dir: Path) -> tuple[Path, dict[str, Any]] | None:
    direct = dataset_dir / "data.yaml"
    if direct.is_file():
        yaml_path = direct
    else:
        matches = sorted(dataset_dir.rglob("data.yaml"))
        if not matches:
            return None
        yaml_path = matches[0]

    with yaml_path.open("r", encoding="utf-8-sig") as handle:
        data = yaml.safe_load(handle) or {}
    if not isinstance(data, dict):
        raise ValueError(f"Invalid YAML structure: {yaml_path}")
    return yaml_path, data


def resolve_image_dir(dataset_dir: Path, yaml_path: Path, data: dict[str, Any], split: str) -> Path | None:
    aliases = {
        "train": ["train"],
        "valid": ["valid", "val"],
        "test": ["test"],
    }

    candidates: list[Path] = []

    # Prefer the standard Roboflow folder structure. This avoids common
    # ../train/images path inconsistencies in exported data.yaml files.
    for alias in aliases[split]:
        candidates.append(dataset_dir / alias / "images")

    yaml_key = "val" if split == "valid" else split
    raw_value = data.get(yaml_key)
    if raw_value is None and split == "valid":
        raw_value = data.get("valid")

    if isinstance(raw_value, list):
        raw_values = raw_value
    elif raw_value is None:
        raw_values = []
    else:
        raw_values = [raw_value]

    configured_root = data.get("path")
    if configured_root:
        root = Path(str(configured_root))
        if not root.is_absolute():
            root = (yaml_path.parent / root).resolve()
    else:
        root = yaml_path.parent

    for raw in raw_values:
        raw_path = Path(str(raw))
        if raw_path.is_absolute():
            candidates.append(raw_path)
        else:
            candidates.append(root / raw_path)
            candidates.append(yaml_path.parent / raw_path)
            candidates.append(dataset_dir / raw_path)

    seen: set[str] = set()
    for candidate in candidates:
        try:
            resolved = candidate.resolve()
        except OSError:
            continue
        key = str(resolved).casefold()
        if key in seen:
            continue
        seen.add(key)
        if resolved.is_dir():
            return resolved
    return None


def sha256_file(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def parse_label_file(
    label_path: Path,
    source_to_global: dict[int, int | None],
) -> tuple[list[tuple[int, float, float, float, float]], Counter[str], list[str]]:
    annotations: list[tuple[int, float, float, float, float]] = []
    stats: Counter[str] = Counter()
    errors: list[str] = []
    seen: set[tuple[int, float, float, float, float]] = set()

    try:
        lines = label_path.read_text(encoding="utf-8-sig").splitlines()
    except Exception as exc:
        return [], Counter({"unreadable_label_files": 1}), [f"{label_path}: {exc}"]

    if not any(line.strip() for line in lines):
        stats["empty_label_files"] += 1
        return [], stats, errors

    for line_no, line in enumerate(lines, start=1):
        parts = line.strip().split()
        if not parts:
            continue

        try:
            class_float = float(parts[0])
            if not math.isfinite(class_float) or not class_float.is_integer():
                raise ValueError("class id is not an integer")
            source_class = int(class_float)
            if source_class not in source_to_global:
                raise ValueError(f"class id {source_class} is not declared in data.yaml")

            global_class = source_to_global[source_class]
            if global_class is None:
                stats["excluded_class_annotations"] += 1
                continue

            values = [float(value) for value in parts[1:]]
            if not all(math.isfinite(value) for value in values):
                raise ValueError("non-finite coordinate")

            if len(parts) == 5:
                # YOLO detection: class cx cy width height
                cx, cy, width, height = values
                if not (0 <= cx <= 1 and 0 <= cy <= 1 and 0 < width <= 1 and 0 < height <= 1):
                    raise ValueError("invalid normalized bounding box")
                if cx - width / 2 < -0.001 or cy - height / 2 < -0.001 or cx + width / 2 > 1.001 or cy + height / 2 > 1.001:
                    raise ValueError("bounding box extends outside image")
                cx = min(1.0, max(0.0, cx))
                cy = min(1.0, max(0.0, cy))
                width = min(1.0, max(0.0, width))
                height = min(1.0, max(0.0, height))
                stats["detection_annotations"] += 1

            elif len(values) >= 6 and len(values) % 2 == 0:
                # YOLO segmentation polygon: class x1 y1 x2 y2 ...
                if any(value < 0 or value > 1 for value in values):
                    raise ValueError("polygon coordinate outside [0, 1]")
                xs = values[0::2]
                ys = values[1::2]
                min_x, max_x = min(xs), max(xs)
                min_y, max_y = min(ys), max(ys)
                width = max_x - min_x
                height = max_y - min_y
                if width <= 0 or height <= 0:
                    raise ValueError("degenerate polygon")
                cx = (min_x + max_x) / 2
                cy = (min_y + max_y) / 2
                stats["segmentation_annotations_converted"] += 1

            else:
                raise ValueError("unsupported YOLO label row format")

            item = (
                global_class,
                round(cx, 6),
                round(cy, 6),
                round(width, 6),
                round(height, 6),
            )
            if item not in seen:
                seen.add(item)
                annotations.append(item)
            else:
                stats["duplicate_boxes_within_label"] += 1

        except Exception as exc:
            stats["invalid_annotation_lines"] += 1
            errors.append(f"{label_path} | line {line_no} | {exc} | {line.strip()}")

    if not annotations and stats["excluded_class_annotations"]:
        stats["images_left_negative_after_exclusion"] += 1

    return annotations, stats, errors


def main() -> int:
    parser = argparse.ArgumentParser(description="Build a unified YOLO detection dataset from Roboflow exports.")
    parser.add_argument("--dry-run", action="store_true", help="Scan and report without writing output files.")
    parser.add_argument("--overwrite", action="store_true", help="Replace only datasets/unified. Source datasets are never changed.")
    parser.add_argument("--include-unknown", action="store_true", help="Keep the 'Unknown Unlabeled' class instead of excluding it.")
    args = parser.parse_args()

    project_root = Path(__file__).resolve().parent
    datasets_root = project_root / "datasets"
    output_root = datasets_root / "unified"

    if not datasets_root.is_dir():
        print(f"ERROR: datasets folder not found: {datasets_root}")
        return 1

    excluded_classes = set() if args.include_unknown else set(EXCLUDED_CLASSES)
    dataset_dirs = [
        path for path in sorted(datasets_root.iterdir(), key=lambda p: p.name.casefold())
        if path.is_dir() and path.resolve() != output_root.resolve()
    ]

    sources: list[dict[str, Any]] = []
    class_names: list[str] = []
    class_lookup: dict[str, int] = {}

    print("\n========== DATASET PREPARATION: SCAN ==========")

    # First pass: load dataset metadata and build one global class map.
    for dataset_dir in dataset_dirs:
        loaded = load_dataset_yaml(dataset_dir)
        if loaded is None:
            continue
        yaml_path, data = loaded
        try:
            names = parse_names(data.get("names"))
        except Exception as exc:
            print(f"WARNING: Skipping {dataset_dir.name}: {exc}")
            continue

        source_map: dict[int, int | None] = {}
        for source_id, class_name in enumerate(names):
            key = norm_name(class_name)
            if key in excluded_classes:
                source_map[source_id] = None
                continue
            if key not in class_lookup:
                class_lookup[key] = len(class_names)
                class_names.append(" ".join(str(class_name).strip().split()))
            source_map[source_id] = class_lookup[key]

        sources.append({
            "name": dataset_dir.name,
            "directory": dataset_dir,
            "yaml_path": yaml_path,
            "data": data,
            "names": names,
            "source_map": source_map,
        })

    if not sources:
        print("ERROR: No datasets containing data.yaml were found directly under datasets/.")
        return 1

    print(f"Datasets found: {len(sources)}")
    print(f"Unified classes: {len(class_names)}")
    print("Excluded classes:", ", ".join(sorted(excluded_classes)) or "none")
    print("Class list:")
    for index, name in enumerate(class_names):
        print(f"  {index:02d}: {name}")

    # Second pass: scan image/label pairs and hash images for exact deduplication.
    records_by_hash: dict[str, list[ImageRecord]] = defaultdict(list)
    report: dict[str, Any] = {
        "datasets": {},
        "summary": {},
        "warnings": [],
        "excluded_classes": sorted(excluded_classes),
    }
    global_stats: Counter[str] = Counter()
    errors_sample: list[str] = []
    total_scan = 0

    for source in sources:
        dataset_name = source["name"]
        dataset_dir = source["directory"]
        yaml_path = source["yaml_path"]
        data = source["data"]
        source_map = source["source_map"]
        dataset_stats: Counter[str] = Counter()
        dataset_class_counts: Counter[int] = Counter()

        print(f"\nScanning: {dataset_name}")

        for split in ("train", "valid", "test"):
            image_dir = resolve_image_dir(dataset_dir, yaml_path, data, split)
            if image_dir is None:
                message = f"{dataset_name}: {split} images folder not found; split skipped."
                print("WARNING:", message)
                report["warnings"].append(message)
                dataset_stats[f"{split}_split_missing"] += 1
                continue

            label_dir = image_dir.parent / "labels"
            if not label_dir.is_dir():
                message = f"{dataset_name}: labels folder missing for {split}; split skipped to avoid treating unlabelled images as negatives."
                print("WARNING:", message)
                report["warnings"].append(message)
                dataset_stats[f"{split}_labels_folder_missing"] += 1
                continue

            images = sorted(
                [p for p in image_dir.iterdir() if p.is_file() and p.suffix.lower() in IMAGE_EXTENSIONS],
                key=lambda p: p.name.casefold(),
            )
            labels_by_stem: dict[str, Path] = {}
            for label_path in label_dir.glob("*.txt"):
                labels_by_stem[label_path.stem.casefold()] = label_path

            image_stems = {p.stem.casefold() for p in images}
            orphan_count = sum(1 for stem in labels_by_stem if stem not in image_stems)
            dataset_stats["orphan_label_files"] += orphan_count

            for image_path in images:
                label_path = labels_by_stem.get(image_path.stem.casefold())
                if label_path is None:
                    dataset_stats["images_skipped_missing_label"] += 1
                    continue

                annotations, label_stats, errors = parse_label_file(label_path, source_map)
                dataset_stats.update(label_stats)
                if len(errors_sample) < 30:
                    errors_sample.extend(errors[: 30 - len(errors_sample)])

                for annotation in annotations:
                    dataset_class_counts[annotation[0]] += 1

                try:
                    digest = sha256_file(image_path)
                except Exception as exc:
                    dataset_stats["images_skipped_unreadable"] += 1
                    if len(errors_sample) < 30:
                        errors_sample.append(f"{image_path}: cannot hash image: {exc}")
                    continue

                record = ImageRecord(
                    dataset_name=dataset_name,
                    split=split,
                    image_path=image_path,
                    digest=digest,
                    annotations=annotations,
                )
                records_by_hash[digest].append(record)
                dataset_stats[f"{split}_images_scanned"] += 1
                total_scan += 1

                if total_scan % 2000 == 0:
                    print(f"  scanned {total_scan:,} images...")

        report["datasets"][dataset_name] = {
            "stats": dict(dataset_stats),
            "class_instances": {
                class_names[class_id]: count
                for class_id, count in sorted(dataset_class_counts.items())
            },
            "source_yaml": str(yaml_path),
            "roboflow_metadata": data.get("roboflow", {}),
        }
        global_stats.update(dataset_stats)

    if not records_by_hash:
        print("ERROR: No valid image/label pairs were found.")
        return 1

    # Merge exact duplicate images. If the same image is in multiple splits,
    # keep it in the most protected evaluation split: test > valid > train.
    merged_records: list[tuple[str, ImageRecord, list[tuple[int, float, float, float, float]]]] = []
    split_counts = Counter()
    class_counts_by_split = {split: Counter() for split in ("train", "valid", "test")}
    duplicate_groups = 0
    duplicate_records_removed = 0

    for digest, group in records_by_hash.items():
        if len(group) > 1:
            duplicate_groups += 1
            duplicate_records_removed += len(group) - 1

        chosen = max(
            group,
            key=lambda record: (
                SPLIT_PRIORITY[record.split],
                record.dataset_name.casefold(),
                record.image_path.name.casefold(),
            ),
        )

        # Merge labels from identical image copies, then remove exact duplicate boxes.
        combined: set[tuple[int, float, float, float, float]] = set()
        for record in group:
            combined.update(record.annotations)

        annotations = sorted(combined)
        merged_records.append((digest, chosen, annotations))
        split_counts[chosen.split] += 1
        for annotation in annotations:
            class_counts_by_split[chosen.split][annotation[0]] += 1

    estimated_bytes = sum(record.image_path.stat().st_size for _, record, _ in merged_records)
    free_bytes = shutil.disk_usage(datasets_root).free

    print("\n========== MERGE PREVIEW ==========")
    print(f"Source image/label pairs scanned: {total_scan:,}")
    print(f"Unique exact images: {len(merged_records):,}")
    print(f"Duplicate image records removed: {duplicate_records_removed:,}")
    print(f"Duplicate image groups: {duplicate_groups:,}")
    print(f"Train images: {split_counts['train']:,}")
    print(f"Validation images: {split_counts['valid']:,}")
    print(f"Test images: {split_counts['test']:,}")
    print(f"Estimated image storage: {estimated_bytes / (1024**3):.2f} GiB")
    print(f"Free disk space: {free_bytes / (1024**3):.2f} GiB")
    print(f"Invalid annotation lines skipped: {global_stats['invalid_annotation_lines']:,}")
    print(f"Orphan label files skipped: {global_stats['orphan_label_files']:,}")
    print(f"Images skipped due to missing labels: {global_stats['images_skipped_missing_label']:,}")
    print(f"Polygon annotations converted: {global_stats['segmentation_annotations_converted']:,}")
    print(f"Unknown-class annotations excluded: {global_stats['excluded_class_annotations']:,}")

    if errors_sample:
        print("\nAnnotation/error samples (up to 30):")
        for item in errors_sample:
            print("  ", item)

    report["summary"] = {
        "source_datasets": len(sources),
        "unified_class_count": len(class_names),
        "classes": class_names,
        "source_image_label_pairs_scanned": total_scan,
        "unique_images": len(merged_records),
        "duplicate_image_groups": duplicate_groups,
        "duplicate_records_removed": duplicate_records_removed,
        "split_image_counts": dict(split_counts),
        "estimated_image_bytes": estimated_bytes,
        "invalid_annotation_lines_skipped": global_stats["invalid_annotation_lines"],
        "orphan_label_files_skipped": global_stats["orphan_label_files"],
        "images_skipped_missing_label": global_stats["images_skipped_missing_label"],
        "polygon_annotations_converted": global_stats["segmentation_annotations_converted"],
        "excluded_class_annotations": global_stats["excluded_class_annotations"],
    }

    if args.dry_run:
        print("\nDRY RUN ONLY: no files were copied or modified.")
        print("If the preview looks correct, run without --dry-run to create datasets/unified.")
        return 0

    if output_root.exists():
        if not args.overwrite:
            print(f"\nERROR: Output already exists: {output_root}")
            print("Nothing was changed. Rename/delete that output yourself, or rerun with --overwrite if you intend to replace it.")
            return 2
        print(f"\nRemoving existing output only: {output_root}")
        shutil.rmtree(output_root)

    if free_bytes < estimated_bytes + 512 * 1024 * 1024:
        print("WARNING: Free disk space is low. Build may fail while copying images.")

    for split in ("train", "valid", "test"):
        (output_root / split / "images").mkdir(parents=True, exist_ok=True)
        (output_root / split / "labels").mkdir(parents=True, exist_ok=True)

    print("\n========== WRITING UNIFIED DATASET ==========")
    for index, (digest, chosen, annotations) in enumerate(merged_records, start=1):
        split_dir = output_root / chosen.split
        filename = f"{digest[:20]}{chosen.image_path.suffix.lower()}"
        destination_image = split_dir / "images" / filename
        destination_label = split_dir / "labels" / f"{Path(filename).stem}.txt"

        shutil.copy2(chosen.image_path, destination_image)
        with destination_label.open("w", encoding="utf-8", newline="\n") as handle:
            for class_id, cx, cy, width, height in annotations:
                handle.write(
                    f"{class_id} {cx:.6f} {cy:.6f} {width:.6f} {height:.6f}\n"
                )

        if index % 2000 == 0 or index == len(merged_records):
            print(f"  written {index:,}/{len(merged_records):,} images...")

    yaml_data = {
        "path": output_root.resolve().as_posix(),
        "train": "train/images",
        "val": "valid/images",
        "test": "test/images",
        "nc": len(class_names),
        "names": class_names,
    }
    with (output_root / "data.yaml").open("w", encoding="utf-8") as handle:
        yaml.safe_dump(yaml_data, handle, sort_keys=False, allow_unicode=True)

    # Per-class counts for audit and imbalance review.
    with (output_root / "class_counts.csv").open("w", encoding="utf-8-sig", newline="") as handle:
        writer = csv.writer(handle)
        writer.writerow(["class_id", "class_name", "train_instances", "valid_instances", "test_instances", "total_instances"])
        for class_id, class_name in enumerate(class_names):
            train_n = class_counts_by_split["train"][class_id]
            valid_n = class_counts_by_split["valid"][class_id]
            test_n = class_counts_by_split["test"][class_id]
            writer.writerow([class_id, class_name, train_n, valid_n, test_n, train_n + valid_n + test_n])

    with (output_root / "merge_report.json").open("w", encoding="utf-8") as handle:
        json.dump(report, handle, indent=2, ensure_ascii=False)

    # Preserve available attribution metadata. Circuit Elements had no Roboflow
    # metadata in the inspected YAML, so its license must be checked separately.
    attribution_lines = [
        "Dataset source attribution",
        "==========================",
        "This unified dataset was generated from the source folders listed below.",
        "Review each source project's license and attribution requirements before redistribution or commercial use.",
        "",
    ]
    for source in sources:
        metadata = source["data"].get("roboflow", {}) or {}
        attribution_lines.append(f"Source folder: {source['name']}")
        attribution_lines.append(f"License in data.yaml: {metadata.get('license', 'NOT SPECIFIED IN data.yaml - verify source license')}")
        attribution_lines.append(f"Source URL: {metadata.get('url', 'NOT PRESENT IN data.yaml')}")
        attribution_lines.append("")
    (output_root / "ATTRIBUTION.txt").write_text("\n".join(attribution_lines), encoding="utf-8")

    print("\n========== DATASET BUILD COMPLETE ==========")
    print("Output:", output_root)
    print("Classes:", len(class_names))
    print("Train images:", split_counts["train"])
    print("Validation images:", split_counts["valid"])
    print("Test images:", split_counts["test"])
    print("YAML:", output_root / "data.yaml")
    print("Class counts:", output_root / "class_counts.csv")
    print("Report:", output_root / "merge_report.json")
    print("Attribution:", output_root / "ATTRIBUTION.txt")
    print("\nOriginal source datasets were not modified.")
    print("Next: inspect the report and run a separate training command only after review.")
    return 0


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except KeyboardInterrupt:
        print("\nCancelled by user. Source datasets were not modified.")
        raise SystemExit(130)
