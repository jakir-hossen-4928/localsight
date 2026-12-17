from pathlib import Path
from collections import Counter
import yaml
import math

ROOT = Path(__file__).resolve().parent / "datasets"

EXTENSIONS = {".jpg", ".jpeg", ".png", ".webp"}

print("\n========== YOLO DETECTION + SEGMENTATION AUDIT ==========")

for dataset in sorted(ROOT.iterdir()):

    if not dataset.is_dir():
        continue

    yaml_files = list(dataset.rglob("data.yaml"))

    if not yaml_files:
        continue

    config = yaml.safe_load(
        yaml_files[0].read_text(encoding="utf-8")
    ) or {}

    names = config.get("names", [])

    if isinstance(names, list):
        class_names = names
    else:
        class_names = [
            names[k] for k in sorted(names, key=lambda x: int(x))
        ]

    formats = Counter()
    class_counts = Counter()

    invalid = []
    orphan = []
    empty = 0
    missing = 0
    image_count = 0

    print("\n" + "=" * 55)
    print("DATASET:", dataset.name)
    print("=" * 55)

    normalized = {}

    for i, name in enumerate(class_names):
        key = str(name).strip().casefold()
        normalized.setdefault(key, []).append((i, name))

    for group in normalized.values():
        if len(group) > 1:
            print("DUPLICATE CLASS:", group)

    for image_dir in dataset.rglob("images"):

        if image_dir.parent.name.lower() not in {
            "train", "valid", "val", "test"
        }:
            continue

        label_dir = image_dir.parent / "labels"

        if not label_dir.exists():
            continue

        images = {
            p.stem for p in image_dir.iterdir()
            if p.is_file() and p.suffix.lower() in EXTENSIONS
        }

        labels = list(label_dir.glob("*.txt"))

        image_count += len(images)

        label_stems = {p.stem for p in labels}

        missing += len(images - label_stems)

        for label in labels:

            if label.stem not in images:
                orphan.append(str(label))
                continue

            lines = label.read_text(
                encoding="utf-8-sig"
            ).splitlines()

            valid_lines = [
                line.strip() for line in lines
                if line.strip()
            ]

            if not valid_lines:
                empty += 1
                continue

            for line_no, line in enumerate(lines, 1):

                if not line.strip():
                    continue

                parts = line.split()

                try:

                    class_value = float(parts[0])

                    if not math.isfinite(class_value):
                        raise ValueError("Invalid class ID")

                    if not class_value.is_integer():
                        raise ValueError("Class ID must be integer")

                    class_id = int(class_value)

                    if not 0 <= class_id < len(class_names):
                        raise ValueError("Class ID out of range")

                    coords = [float(x) for x in parts[1:]]

                    if not all(math.isfinite(x) for x in coords):
                        raise ValueError("Non-finite coordinates")

                    # YOLO Detection: class + x + y + width + height
                    if len(parts) == 5:

                        x, y, w, h = coords

                        if not (
                            0 <= x <= 1 and
                            0 <= y <= 1 and
                            0 < w <= 1 and
                            0 < h <= 1
                        ):
                            raise ValueError("Invalid bounding box")

                        if (
                            x - w / 2 < -0.001 or
                            y - h / 2 < -0.001 or
                            x + w / 2 > 1.001 or
                            y + h / 2 > 1.001
                        ):
                            raise ValueError("Box outside image")

                        formats["Detection"] += 1

                    # YOLO Segmentation: class + polygon coordinates
                    elif (
                        len(coords) >= 6 and
                        len(coords) % 2 == 0
                    ):

                        if not all(0 <= x <= 1 for x in coords):
                            raise ValueError("Polygon coordinate outside image")

                        points = list(zip(coords[0::2], coords[1::2]))

                        area = 0

                        for i in range(len(points)):
                            x1, y1 = points[i]
                            x2, y2 = points[(i + 1) % len(points)]

                            area += x1 * y2 - x2 * y1

                        if abs(area) < 1e-10:
                            raise ValueError("Degenerate polygon")

                        formats["Segmentation"] += 1

                    else:
                        raise ValueError("Unknown YOLO label format")

                    class_counts[class_id] += 1

                except Exception as error:

                    invalid.append(
                        f"{label.name} | Line {line_no} | {error}"
                    )

    print("\nTOTAL IMAGES:", image_count)
    print("DETECTION ANNOTATIONS:", formats["Detection"])
    print("SEGMENTATION ANNOTATIONS:", formats["Segmentation"])
    print("EMPTY LABEL FILES:", empty)
    print("MISSING LABEL FILES:", missing)
    print("ORPHAN LABEL FILES:", len(orphan))
    print("INVALID ANNOTATIONS:", len(invalid))

    print("\nCLASS DISTRIBUTION:")

    for cid, name in enumerate(class_names):
        print(
            f"{name}: {class_counts[cid]}"
        )

    if invalid:
        print("\nINVALID EXAMPLES:")

        for item in invalid[:10]:
            print(item)

    if orphan:
        print("\nORPHAN EXAMPLES:")

        for item in orphan[:5]:
            print(item)

print("\n========== AUDIT FINISHED ==========")