from pathlib import Path
import yaml

BASE = Path(__file__).resolve().parent / "datasets"

EXTENSIONS = {".jpg", ".jpeg", ".png", ".webp"}

print("\n========== CORRECTED DATASET PATH CHECK ==========")

for folder in sorted(BASE.iterdir()):

    if not folder.is_dir():
        continue

    yaml_files = list(folder.rglob("data.yaml"))

    if not yaml_files:
        continue

    yaml_file = yaml_files[0]

    with open(yaml_file, "r", encoding="utf-8") as f:
        data = yaml.safe_load(f) or {}

    print("\n" + "=" * 55)
    print("DATASET:", folder.name)
    print("=" * 55)

    for split in ["train", "val", "test"]:

        raw = data.get(split)

        if not raw:
            print(split.upper(), ": NOT CONFIGURED")
            continue

        if isinstance(raw, list):
            raw = raw[0]

        # Correct folder names
        aliases = {
            "train": ["train"],
            "val": ["valid", "val"],
            "test": ["test"]
        }

        candidates = []

        # First check actual dataset folders
        for name in aliases[split]:
            candidates.append(folder / name / "images")

        # Then check YAML path
        raw_path = Path(raw)

        if raw_path.is_absolute():
            candidates.append(raw_path)
        else:
            candidates.append(folder / raw_path)

            # Roboflow ../ path fallback
            if str(raw).startswith("../"):
                candidates.append(
                    folder / str(raw)[3:]
                )

        found = next(
            (p.resolve() for p in candidates if p.is_dir()),
            None
        )

        if found:

            count = sum(
                1 for p in found.iterdir()
                if p.is_file() and p.suffix.lower() in EXTENSIONS
            )

            print(
                f"{split.upper():8} OK | Images: {count}"
            )
            print("         ", found)

        else:

            print(f"{split.upper():8} NOT FOUND")

print("\n========== PATH CHECK COMPLETED ==========")