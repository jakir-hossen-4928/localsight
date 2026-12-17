from pathlib import Path
from collections import Counter
import yaml

ROOT = Path(__file__).resolve().parent / "datasets"

IMAGE_EXTENSIONS = {
    ".jpg", ".jpeg", ".png", ".webp"
}

print("\n========================================")
print("       ROBOFLOW DATASET QUALITY CHECK")
print("========================================")

if not ROOT.exists():
    print("ERROR: datasets folder not found")
    raise SystemExit(1)

for dataset in sorted(ROOT.iterdir()):

    if not dataset.is_dir():
        continue

    yaml_files = list(dataset.rglob("data.yaml"))

    if not yaml_files:
        continue

    yaml_file = yaml_files[0]

    print("\n" + "=" * 55)
    print("DATASET:", dataset.name)
    print("=" * 55)

    try:
        with open(yaml_file, "r", encoding="utf-8") as f:
            config = yaml.safe_load(f) or {}
    except Exception as e:
        print("YAML ERROR:", e)
        continue

    names = config.get("names", [])

    if isinstance(names, list):
        class_names = {
            i: str(name)
            for i, name in enumerate(names)
        }
    elif isinstance(names, dict):
        class_names = {
            int(i): str(name)
            for i, name in names.items()
        }
    else:
        class_names = {}

    print("\nCLASSES:", len(class_names))

    for cid, name in class_names.items():
        print("  ", cid, ":", name)

    total_images = 0
    total_labels = 0
    missing_labels = 0
    empty_labels = 0
    invalid_labels = 0

    class_counts = Counter()

    for split in ["train", "valid", "val", "test"]:

        image_dirs = [
            p for p in dataset.rglob("images")
            if p.is_dir()
            and p.parent.name.lower() == split
        ]

        for image_dir in image_dirs:

            images = [
                p for p in image_dir.iterdir()
                if p.is_file()
                and p.suffix.lower() in IMAGE_EXTENSIONS
            ]

            label_dir = image_dir.parent / "labels"

            labels = (
                list(label_dir.glob("*.txt"))
                if label_dir.exists()
                else []
            )

            label_stems = {p.stem for p in labels}

            split_missing = sum(
                1 for image in images
                if image.stem not in label_stems
            )

            total_images += len(images)
            total_labels += len(labels)
            missing_labels += split_missing

            print(
                "\n",
                split.upper(),
                "| Images:", len(images),
                "| Labels:", len(labels),
                "| Missing:", split_missing
            )

            for label_file in labels:

                try:
                    lines = label_file.read_text(
                        encoding="utf-8"
                    ).splitlines()
                except Exception:
                    invalid_labels += 1
                    continue

                if not lines or not any(x.strip() for x in lines):
                    empty_labels += 1
                    continue

                for line in lines:

                    parts = line.strip().split()

                    if not parts:
                        continue

                    try:
                        class_id = int(float(parts[0]))

                        if len(parts) < 5:
                            invalid_labels += 1
                            continue

                        if class_id not in class_names:
                            invalid_labels += 1
                            continue

                        class_counts[class_id] += 1

                    except Exception:
                        invalid_labels += 1

    print("\nTOTAL IMAGES:", total_images)
    print("TOTAL LABEL FILES:", total_labels)
    print("MISSING LABELS:", missing_labels)
    print("EMPTY LABELS:", empty_labels)
    print("INVALID ANNOTATIONS:", invalid_labels)

    print("\nOBJECT INSTANCES PER CLASS:")

    for cid, name in class_names.items():
        print(
            f"  {name}: {class_counts.get(cid, 0)}"
        )

print("\n========================================")
print("       QUALITY CHECK COMPLETED")
print("========================================")