#!/usr/bin/env python3
"""Create a class-aware train/validation/test split from datasets/unified.

The source dataset is never modified. Existing validation and test images stay
in their respective splits; selected images are moved from train to validation
and test to improve class coverage. This is split stratification, not image
oversampling or synthetic class balancing.
"""

from __future__ import annotations

import argparse
import csv
import json
import math
import random
import shutil
import sys
from collections import Counter
from pathlib import Path
from typing import Any

try:
    import yaml
except ImportError:
    print("ERROR: PyYAML is missing. Install it with: python -m pip install pyyaml")
    raise SystemExit(1)

IMAGE_EXTENSIONS = {".jpg", ".jpeg", ".png", ".webp", ".bmp"}
SOURCE_SPLITS = {
    "train": "train",
    "valid": "valid",
    "test": "test",
}
OUTPUT_SPLITS = ("train", "valid", "test")


def load_names(data: dict[str, Any]) -> list[str]:
    names = data.get("names")
    if isinstance(names, list):
        return [str(x) for x in names]
    if isinstance(names, dict):
        return [str(names[k]) for k in sorted(names, key=lambda x: int(x))]
    raise ValueError("data.yaml must contain 'names' as a list or numeric-key dictionary")


def parse_label(label_path: Path, class_count: int) -> tuple[set[int], Counter[int]]:
    """Read unified YOLO detection labels; empty files are valid negatives."""
    classes: set[int] = set()
    instances: Counter[int] = Counter()
    try:
        lines = label_path.read_text(encoding="utf-8-sig").splitlines()
    except OSError as exc:
        raise ValueError(f"Cannot read label file {label_path}: {exc}") from exc

    for line_no, raw in enumerate(lines, 1):
        line = raw.strip()
        if not line:
            continue
        parts = line.split()
        if len(parts) != 5:
            raise ValueError(
                f"Expected converted YOLO detection row (5 values): {label_path}:{line_no}"
            )
        try:
            class_float = float(parts[0])
            if not math.isfinite(class_float) or not class_float.is_integer():
                raise ValueError("class id is not an integer")
            class_id = int(class_float)
            x, y, w, h = map(float, parts[1:])
        except Exception as exc:
            raise ValueError(f"Invalid label row {label_path}:{line_no}: {exc}") from exc

        if not 0 <= class_id < class_count:
            raise ValueError(f"Class ID out of range at {label_path}:{line_no}: {class_id}")
        if not all(math.isfinite(v) for v in (x, y, w, h)):
            raise ValueError(f"Non-finite box at {label_path}:{line_no}")
        if not (0 <= x <= 1 and 0 <= y <= 1 and 0 < w <= 1 and 0 < h <= 1):
            raise ValueError(f"Invalid normalized box at {label_path}:{line_no}")
        if x - w / 2 < -0.001 or y - h / 2 < -0.001 or x + w / 2 > 1.001 or y + h / 2 > 1.001:
            raise ValueError(f"Bounding box exceeds image boundary at {label_path}:{line_no}")

        classes.add(class_id)
        instances[class_id] += 1

    return classes, instances


def scan_dataset(source: Path, class_count: int) -> tuple[list[dict[str, Any]], dict[str, int]]:
    records: list[dict[str, Any]] = []
    summary = {"images": 0, "missing_labels": 0, "empty_labels": 0}

    for split in SOURCE_SPLITS:
        image_dir = source / split / "images"
        label_dir = source / split / "labels"
        if not image_dir.is_dir() or not label_dir.is_dir():
            raise FileNotFoundError(f"Missing split folders for '{split}': {image_dir} or {label_dir}")

        images = sorted(
            p for p in image_dir.iterdir()
            if p.is_file() and p.suffix.lower() in IMAGE_EXTENSIONS
        )
        for image_path in images:
            label_path = label_dir / f"{image_path.stem}.txt"
            if not label_path.is_file():
                summary["missing_labels"] += 1
                raise ValueError(
                    f"Missing label for image: {image_path}\n"
                    "Fix the source unified dataset before creating unified_v2."
                )
            classes, instances = parse_label(label_path, class_count)
            if not classes:
                summary["empty_labels"] += 1
            records.append({
                "source_split": split,
                "split": split,
                "image": image_path,
                "label": label_path,
                "classes": classes,
                "instances": instances,
            })
            summary["images"] += 1

    return records, summary


def class_image_counts(records: list[dict[str, Any]], class_count: int) -> Counter[int]:
    counts: Counter[int] = Counter()
    for record in records:
        counts.update(record["classes"])
    for class_id in range(class_count):
        counts.setdefault(class_id, 0)
    return counts


def stratify_from_train(
    records: list[dict[str, Any]],
    class_names: list[str],
    val_ratio: float,
    test_ratio: float,
    seed: int,
) -> dict[str, Any]:
    """Move train images to val/test to improve per-class image coverage."""
    rng = random.Random(seed)
    total_by_class = class_image_counts(records, len(class_names))

    current: dict[str, Counter[int]] = {
        split: Counter() for split in OUTPUT_SPLITS
    }
    for record in records:
        current[record["split"]].update(record["classes"])

    targets: dict[str, dict[int, int]] = {"valid": {}, "test": {}}
    low_sample: list[dict[str, Any]] = []

    for class_id, total in total_by_class.items():
        if total < 3:
            low_sample.append({
                "class_id": class_id,
                "class_name": class_names[class_id],
                "images_containing_class": total,
                "reason": "Fewer than 3 distinct images; cannot guarantee train, validation and test coverage.",
            })
            targets["valid"][class_id] = current["valid"][class_id]
            targets["test"][class_id] = current["test"][class_id]
        else:
            targets["valid"][class_id] = max(
                current["valid"][class_id], math.ceil(total * val_ratio)
            )
            targets["test"][class_id] = max(
                current["test"][class_id], math.ceil(total * test_ratio)
            )

    moved_counts = Counter()
    move_details: dict[str, list[str]] = {"valid": [], "test": []}

    # Build an inverted index once. This avoids rescanning all ~73k images
    # for every selected holdout image.
    train_indices: set[int] = set()
    train_class_images: Counter[int] = Counter()
    by_class: dict[int, set[int]] = {cid: set() for cid in range(len(class_names))}
    for index, record in enumerate(records):
        if record["split"] == "train":
            train_indices.add(index)
            for cid in record["classes"]:
                by_class[cid].add(index)
                train_class_images[cid] += 1

    for target_split in ("valid", "test"):
        while True:
            deficits = {
                cid: max(0, targets[target_split][cid] - current[target_split][cid])
                for cid in range(len(class_names))
            }
            needed_classes = [cid for cid, deficit in deficits.items() if deficit > 0]
            if not needed_classes:
                break

            available_classes = [
                cid for cid in needed_classes
                if by_class[cid].intersection(train_indices)
            ]
            if not available_classes:
                break

            # Prioritize the rarest class that still needs holdout coverage.
            focus_class = min(
                available_classes,
                key=lambda cid: (total_by_class[cid], -deficits[cid], cid)
            )
            candidate_indices = [
                index for index in by_class[focus_class].intersection(train_indices)
                # Keep at least one labelled training image for every class
                # present in a moved multi-label image.
                if all(train_class_images[cid] > 1 for cid in records[index]["classes"])
            ]
            if not candidate_indices:
                # No safe train image remains for this class; report the deficit.
                by_class[focus_class].clear()
                continue
            rng.shuffle(candidate_indices)

            def score(index: int) -> float:
                record = records[index]
                value = 0.0
                for cid in record["classes"]:
                    deficit = deficits.get(cid, 0)
                    if deficit > 0:
                        rarity_weight = 1.0 / math.sqrt(max(1, total_by_class[cid]))
                        value += rarity_weight
                return value

            best_index = max(candidate_indices, key=score)
            best = records[best_index]
            best["split"] = target_split
            train_indices.remove(best_index)
            for cid in best["classes"]:
                train_class_images[cid] -= 1
            current[target_split].update(best["classes"])
            moved_counts[target_split] += 1
            move_details[target_split].append(best["image"].name)

    remaining_deficits: dict[str, dict[str, int]] = {"valid": {}, "test": {}}
    for split in ("valid", "test"):
        for cid, target in targets[split].items():
            deficit = max(0, target - current[split][cid])
            if deficit:
                remaining_deficits[split][class_names[cid]] = deficit

    return {
        "total_by_class_images": total_by_class,
        "targets": targets,
        "current": current,
        "moved_counts": moved_counts,
        "move_details": move_details,
        "low_sample_classes": low_sample,
        "remaining_deficits": remaining_deficits,
    }


def count_instances(records: list[dict[str, Any]], class_count: int) -> tuple[dict[str, Counter[int]], dict[str, Counter[int]]]:
    image_counts = {split: Counter() for split in OUTPUT_SPLITS}
    instance_counts = {split: Counter() for split in OUTPUT_SPLITS}
    for record in records:
        split = record["split"]
        image_counts[split].update(record["classes"])
        instance_counts[split].update(record["instances"])
    for split in OUTPUT_SPLITS:
        for cid in range(class_count):
            image_counts[split].setdefault(cid, 0)
            instance_counts[split].setdefault(cid, 0)
    return image_counts, instance_counts


def write_outputs(
    records: list[dict[str, Any]],
    source: Path,
    output: Path,
    class_names: list[str],
    plan: dict[str, Any],
    source_yaml: dict[str, Any],
    scan_summary: dict[str, int],
    dry_run: bool,
) -> None:
    image_counts, instance_counts = count_instances(records, len(class_names))
    split_counts = Counter(record["split"] for record in records)

    print("\n========== CLASS-AWARE SPLIT PREVIEW ==========")
    print(f"Source images: {len(records):,}")
    print(f"Train images: {split_counts['train']:,}")
    print(f"Validation images: {split_counts['valid']:,}")
    print(f"Test images: {split_counts['test']:,}")
    print(f"Moved from train to validation: {plan['moved_counts']['valid']:,}")
    print(f"Moved from train to test: {plan['moved_counts']['test']:,}")
    print(f"Empty-label negative images: {scan_summary['empty_labels']:,}")
    print(f"Classes with fewer than 3 labelled images: {len(plan['low_sample_classes'])}")

    if plan["remaining_deficits"]["valid"] or plan["remaining_deficits"]["test"]:
        print("WARNING: Some class split targets could not be met:")
        print(json.dumps(plan["remaining_deficits"], indent=2, ensure_ascii=False))

    if plan["low_sample_classes"]:
        print("Low-sample classes:")
        for item in plan["low_sample_classes"]:
            print(f"  - {item['class_name']}: {item['images_containing_class']} images")

    if dry_run:
        print("\nDRY RUN ONLY: no files were copied or modified.")
        return

    if output.exists():
        raise FileExistsError(
            f"Output already exists: {output}\n"
            "Choose another --output path or use --overwrite to replace it."
        )

    for split in OUTPUT_SPLITS:
        (output / split / "images").mkdir(parents=True, exist_ok=True)
        (output / split / "labels").mkdir(parents=True, exist_ok=True)

    print("\n========== WRITING UNIFIED_V2 ==========")
    counters = Counter()
    total = len(records)

    for index, record in enumerate(records, 1):
        split = record["split"]
        # Prefix names to guarantee collision-free image/label pairs.
        new_stem = f"{index:07d}_{record['image'].stem}"
        new_image = output / split / "images" / f"{new_stem}{record['image'].suffix.lower()}"
        new_label = output / split / "labels" / f"{new_stem}.txt"
        shutil.copy2(record["image"], new_image)
        shutil.copy2(record["label"], new_label)
        counters[split] += 1

        if index % 2000 == 0 or index == total:
            print(f"  copied {index:,}/{total:,} images...")

    output_yaml = {
        "path": output.resolve().as_posix(),
        "train": "train/images",
        "val": "valid/images",
        "test": "test/images",
        "nc": len(class_names),
        "names": class_names,
    }
    (output / "data.yaml").write_text(
        yaml.safe_dump(output_yaml, sort_keys=False, allow_unicode=True),
        encoding="utf-8",
    )

    csv_path = output / "class_counts.csv"
    with csv_path.open("w", newline="", encoding="utf-8-sig") as f:
        writer = csv.writer(f)
        writer.writerow([
            "class_id", "class_name",
            "train_images", "valid_images", "test_images", "total_images",
            "train_instances", "valid_instances", "test_instances", "total_instances",
        ])
        for cid, name in enumerate(class_names):
            ti = image_counts["train"][cid]
            vi = image_counts["valid"][cid]
            ei = image_counts["test"][cid]
            to = instance_counts["train"][cid]
            vo = instance_counts["valid"][cid]
            eo = instance_counts["test"][cid]
            writer.writerow([cid, name, ti, vi, ei, ti + vi + ei, to, vo, eo, to + vo + eo])

    report = {
        "source": str(source.resolve()),
        "output": str(output.resolve()),
        "classes": class_names,
        "ratios": {"validation_target": 0.15, "test_target": 0.08},
        "seed": plan.get("seed"),
        "scan_summary": scan_summary,
        "split_images": dict(counters),
        "moved_from_train": dict(plan["moved_counts"]),
        "class_image_counts": {
            name: {
                split: image_counts[split][cid]
                for split in OUTPUT_SPLITS
            }
            for cid, name in enumerate(class_names)
        },
        "class_instance_counts": {
            name: {
                split: instance_counts[split][cid]
                for split in OUTPUT_SPLITS
            }
            for cid, name in enumerate(class_names)
        },
        "low_sample_classes": plan["low_sample_classes"],
        "remaining_target_deficits": plan["remaining_deficits"],
        "notes": [
            "This process stratifies split coverage; it does not oversample or synthesize training images.",
            "Original unified dataset was not modified.",
            "Existing validation and test images were retained; additional holdout images were moved from train.",
            "Exact duplicate removal was performed by the prior unified-dataset preparation step; near-duplicate detection is not performed here.",
        ],
    }
    (output / "split_report.json").write_text(
        json.dumps(report, indent=2, ensure_ascii=False), encoding="utf-8"
    )

    for filename in ("ATTRIBUTION.txt", "merge_report.json"):
        src = source / filename
        if src.is_file():
            shutil.copy2(src, output / filename)

    print("\n========== UNIFIED_V2 BUILD COMPLETE ==========")
    print("Output:", output.resolve())
    print("YAML:", output / "data.yaml")
    print("Class counts:", csv_path)
    print("Report:", output / "split_report.json")
    print("Original unified dataset was not modified.")


def main() -> int:
    parser = argparse.ArgumentParser(
        description="Create a class-aware split for an existing unified YOLO dataset."
    )
    parser.add_argument("--source", default="datasets/unified", help="Source unified dataset folder")
    parser.add_argument("--output", default="datasets/unified_v2", help="New output folder")
    parser.add_argument("--val-ratio", type=float, default=0.15, help="Target validation image ratio per class (default: 0.15)")
    parser.add_argument("--test-ratio", type=float, default=0.08, help="Target test image ratio per class (default: 0.08)")
    parser.add_argument("--seed", type=int, default=42, help="Deterministic random seed")
    parser.add_argument("--dry-run", action="store_true", help="Preview split without copying files")
    args = parser.parse_args()

    if args.val_ratio <= 0 or args.test_ratio <= 0 or args.val_ratio + args.test_ratio >= 0.5:
        parser.error("val-ratio and test-ratio must be positive and sum to less than 0.5")

    project_root = Path(__file__).resolve().parent
    source = (project_root / args.source).resolve()
    output = (project_root / args.output).resolve()

    if not source.is_dir():
        print(f"ERROR: Source dataset folder not found: {source}")
        return 1
    if output.exists() and not args.dry_run:
        print(f"ERROR: Output folder already exists: {output}")
        print("Choose a new --output path. This script will not delete existing data.")
        return 1

    yaml_path = source / "data.yaml"
    if not yaml_path.is_file():
        print(f"ERROR: data.yaml not found: {yaml_path}")
        return 1

    with yaml_path.open("r", encoding="utf-8") as f:
        source_yaml = yaml.safe_load(f) or {}
    class_names = load_names(source_yaml)

    print("========== CLASS-AWARE DATASET PREPARATION ==========")
    print("Source:", source)
    print("Output:", output)
    print("Classes:", len(class_names))
    print("Validation target:", f"{args.val_ratio:.0%}")
    print("Test target:", f"{args.test_ratio:.0%}")
    print("Seed:", args.seed)

    records, scan_summary = scan_dataset(source, len(class_names))
    print("Scanned images:", f"{len(records):,}")
    print("Empty-label negative images:", f"{scan_summary['empty_labels']:,}")

    plan = stratify_from_train(
        records, class_names, args.val_ratio, args.test_ratio, args.seed
    )
    plan["seed"] = args.seed

    write_outputs(
        records, source, output, class_names, plan, source_yaml,
        scan_summary, args.dry_run
    )
    return 0


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except KeyboardInterrupt:
        print("\nCancelled by user. Source dataset remains unchanged.")
        raise SystemExit(130)
    except Exception as exc:
        print(f"\nERROR: {exc}", file=sys.stderr)
        raise SystemExit(1)
