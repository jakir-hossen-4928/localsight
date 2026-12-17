from __future__ import annotations

import getpass
import subprocess
import sys
from pathlib import Path


def main() -> None:
    try:
        from roboflow import Roboflow
    except ImportError:
        print("Roboflow package install করা হচ্ছে...")
        subprocess.check_call([sys.executable, "-m", "pip", "install", "roboflow"])
        from roboflow import Roboflow

    print("\nRoboflow Universe dataset download\n")
    api_key = getpass.getpass("Roboflow API key (input hidden): ").strip()
    workspace = input("Workspace slug: ").strip()
    project_slug = input("Project slug: ").strip()
    version = int(input("Dataset version number: ").strip())
    if not all([api_key, workspace, project_slug]) or version < 1:
        raise SystemExit("সব তথ্য সঠিকভাবে দিন।")

    rf = Roboflow(api_key=api_key)
    project = rf.workspace(workspace).project(project_slug)
    location = Path("datasets") / f"{project_slug}-v{version}"
    location.mkdir(parents=True, exist_ok=True)
    dataset = project.version(version).download("yolov8", location=str(location))
    print("\nDataset download complete.")
    print(f"Dataset folder: {location.resolve()}")
    print(f"Training YAML: {location / 'data.yaml'}")
    print("Training command:")
    print(f'python scripts/train_custom.py --data "{location / "data.yaml"}" --epochs 50')


if __name__ == "__main__":
    main()
