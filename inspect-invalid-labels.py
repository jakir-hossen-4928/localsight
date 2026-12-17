from pathlib import Path
import yaml
import math

ROOT = Path(__file__).resolve().parent / "datasets"

EXTENSIONS = {".jpg", ".jpeg", ".png", ".webp"}

print("\n========== FINAL DATASET AUDIT ==========")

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

    print("\nDATASET:", dataset.name)

    normalized = {}

    for i, name in enumerate(class_names):
        key = str(name).strip().casefold()
        normalized.setdefault(key, []).append((i, name))

    duplicates = [
        items for items in normalized.values()
        if len(items) > 1
    ]

    if duplicates:
        print("DUPLICATE CLASSES:", duplicates)

    errors = []
    orphan_labels = []
    empty_count = 0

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

        for label in labels:

            if label.stem not in images:
                orphan_labels.append(str(label))
                continue

            lines = label.read_text(
                encoding="utf-8-sig"
            ).splitlines()

            valid_lines = [
                line.strip() for line in lines if line.strip()
            ]

            if not valid_lines:
                empty_count += 1
                continue

            for line_no, line in enumerate(lines, 1):

                if not line.strip():
                    continue

                parts = line.split()

                try:
                    if len(parts) != 5:
                        raise ValueError(
                            "Expected 5 YOLO detection values"
                        )

                    class_id = int(parts[0])

                    if str(class_id) != parts[0]:
                        raise ValueError("Invalid class ID")

                    if not 0 <= class_id < len(class_names):
                        raise ValueError("Class ID out of range")

                    x, y, w, h = map(float, parts[1:])

                    if not all(map(math.isfinite, [x, y, w, h])):
                        raise ValueError("Non-finite coordinates")

                    if not (
                        0 <= x <= 1 and
                        0 <= y <= 1 and
                        0 < w <= 1 and
                        0 < h <= 1
                    ):
                        raise ValueError("Invalid normalized box")

                    if (
                        x - w / 2 < -0.001 or
                        y - h / 2 < -0.001 or
                        x + w / 2 > 1.001 or
                        y + h / 2 > 1.001
                    ):
                        raise ValueError("Box exceeds image boundary")

                except Exception as exc:

                    errors.append(
                        f"{label} | Line {line_no} | {exc} | {line}"
                    )

    print("EMPTY LABEL FILES:", empty_count)
    print("ORPHAN LABEL FILES:", len(orphan_labels))
    print("INVALID LABEL LINES:", len(errors))

    if orphan_labels:
        print("\nORPHAN LABEL EXAMPLES:")
        for item in orphan_labels[:10]:
            print(item)

    if errors:
        print("\nINVALID ANNOTATION EXAMPLES:")
        for item in errors[:20]:
            print(item)

print("\n========== AUDIT COMPLETED ==========")