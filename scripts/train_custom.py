from __future__ import annotations

import argparse
from pathlib import Path


def main() -> None:
    parser = argparse.ArgumentParser(description="Train a custom YOLO model from a Roboflow YOLOv8 dataset.")
    parser.add_argument("--data", required=True, help="Path to Roboflow data.yaml")
    parser.add_argument("--epochs", type=int, default=50)
    parser.add_argument("--imgsz", type=int, default=640)
    parser.add_argument("--device", default="cpu", help="cpu or 0 for first NVIDIA GPU")
    parser.add_argument("--model", default="yolo11n.pt", help="Base model")
    args = parser.parse_args()

    data_path = Path(args.data).expanduser().resolve()
    if not data_path.is_file():
        raise SystemExit(f"data.yaml পাওয়া যায়নি: {data_path}")
    if args.epochs < 1 or args.epochs > 500:
        raise SystemExit("epochs 1 থেকে 500-এর মধ্যে দিন।")

    from ultralytics import YOLO

    project_root = Path(__file__).resolve().parents[1]
    model = YOLO(args.model)
    model.train(
        data=str(data_path),
        epochs=args.epochs,
        imgsz=args.imgsz,
        device=args.device,
        project=str(project_root / "runs" / "detect"),
        name="custom",
        exist_ok=False,
    )
    print("Training finished.")
    print(f"Load in Dashboard Settings: {model.trainer.best.relative_to(project_root)}")


if __name__ == "__main__":
    main()
