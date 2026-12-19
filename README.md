<p align="center">
  <img src="frontend/public/localsight.svg" alt="" width="72" height="72">
</p>

<h1 align="center">LocalSight</h1>

<p align="center">Live object detection and tracking on your Windows PC.</p>

LocalSight runs Ultralytics YOLO on a webcam or phone-camera feed and displays the results in a local browser dashboard. Inference runs on your PC, and detection history is stored in SQLite. [Bangla setup guide](README_BN.md)

## Features

- Single-camera live preview from a Windows webcam, DroidCam, or an HTTP(S) camera stream.
- Multiple YOLO models on the same camera feed, with per-model confidence, IoU, inference interval and priority.
- Smart Auto, Sequential and Parallel scheduling, with GPU telemetry and CPU fallback.
- Model-colored bounding boxes with original checkpoint labels, live model and class filters, and a responsive detection inspector.
- Live diagnostics for loading, inference errors, raw and merged detections, rendered boxes, and GPU performance.
- Session tracking across nearby frames. IDs can change when the camera moves quickly, objects overlap, or a track expires.
- Searchable detection history, CSV export, analytics, and configurable local alerts.
- SQLite-backed model and display preferences, with class-aware merging and attribution to every contributing model.

## Models and training datasets

| Checkpoint | Dataset | Classes | How it was obtained |
| --- | --- | ---: | --- |
| `yolo11n.pt` | COCO | 80 | Ultralytics pretrained model, enabled by default. [YOLO11](https://docs.ultralytics.com/models/yolo11/) |
| `models/AI-Vision-55.pt` | Local Unified 55 v2 | 55 | Local custom detector, enabled by default. |
| `yolov8n.pt` | COCO | 80 | Ultralytics pretrained detector. [YOLOv8](https://docs.ultralytics.com/models/yolov8/) |
| `models/yolov8n-oiv7.pt` | Open Images V7 | 601 | Ultralytics pretrained model for a wider range of objects. [Weights](https://github.com/ultralytics/assets/releases/download/v8.4.0/yolov8n-oiv7.pt) |
| `models/circuit-elements-yolo11n.pt` | Roboflow 100 Circuit Elements v1 | 31 | Fine-tuned from YOLO11n on schematic symbols. [Dataset](https://universe.roboflow.com/roboflow-100/circuit-elements/dataset/1) |

The **Models** page reads classes from the local checkpoints. Place trusted files at the listed paths. To add another trusted checkpoint, register its project-relative path in `app/model_config.py`.

### Unified 55 v2 training

The **Unified 55 v2** YOLOv8n run completed 100 epochs. It used the merged dataset at `datasets/unified_v2/data.yaml`, built from these five local source folders:

- `datasets/better noise.v1i.yolov8/`
- `datasets/circuit-elements-rf100/`
- `datasets/Computer Hardware.yolov8/`
- `datasets/fruit-detector 2.v2i.yolov8/`
- `datasets/General Object Detection.v1i.yolov8/`

These folders feed one combined training run. Circuit Elements also has a separate YOLO11n checkpoint from an earlier run.

### Custom dataset sources

Counts refer to image files in the local dataset exports.

| Source export | Classes | Train | Validation | Test |
| --- | ---: | ---: | ---: | ---: |
| [Better Noise v1](https://universe.roboflow.com/pritams-workspace-zbd7y/better-noise/dataset/1) | 2 | 14,733 | 2,542 | 1,144 |
| [Computer Hardware](https://app.roboflow.com/jakirs-workspace/computer-hardware-7p6yh/dataset) | 5 | 1,887 | 312 | 170 |
| [Fruit Detector 2 v2](https://universe.roboflow.com/mywork-xaxr2/fruit-detector-2/dataset/2) | 10 | 13,642 | 5,906 | 2,481 |
| [General Object Detection v1](https://universe.roboflow.com/generalobjects4/general-object-detection-spknp/dataset/1) | 9 | 25,362 | 2,407 | 1,650 |
| [Circuit Elements v1](https://universe.roboflow.com/roboflow-100/circuit-elements/dataset/1) | 31 | 672 | 64 | 36 |
| **Unified 55 v2 after merging and rebalancing** | **55** | **52,984** | **13,318** | **6,664** |

The preparation script remaps class IDs, merges case-insensitive duplicates, converts segmentation polygons to bounding boxes, and deduplicates identical images by SHA-256. It excludes `Unknown Unlabeled` by default. The split script redistributes the merged images into train, validation, and test sets. The dashboard's other dataset links are resources for future training.

### Recorded custom training results

| Run | Best logged epoch | Image size | Precision | Recall | mAP50 | mAP50–95 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Circuit Elements YOLO11n | 20 | 640 px | 56.23% | 8.58% | 7.53% | 3.50% |
| Unified 55 YOLOv8n (interim log) | 55 | 640 px | 73.27% | 33.48% | 36.46% | 26.18% |

These are validation metrics from each run's `results.csv`, using the epoch with the highest logged mAP50–95 at the time of the December 17, 2026 check. The Unified 55 metrics are interim. The datasets differ, and no held-out test results were recorded. The custom checkpoints are experimental, especially Circuit Elements given its low recall.

## Run locally

You need Windows, Python 3.11, Node.js 22.12+ or 24 LTS with npm, and a webcam or DroidCam source. A CUDA-enabled PyTorch build enables GPU acceleration on NVIDIA hardware. LocalSight can also run inference on CPU. [Node.js downloads](https://nodejs.org/en/download) · [PyTorch installer](https://pytorch.org/get-started/locally/)

For a fresh checkout, create the virtual environment in PowerShell from the repository root.

```powershell
py -3.11 -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
.\.venv\Scripts\python.exe -c "import torch; print(torch.cuda.is_available())"
```

If the CUDA check prints `False` and you want GPU acceleration, install the Windows CUDA build recommended by the PyTorch installer into this virtual environment. Place at least one trusted checkpoint at its listed path. Checkpoint files are supplied separately, and inference only loads registered local files.

With `.venv` ready, launch the app.

```powershell
.\Start-AIVision.ps1
```

The launcher builds the frontend, starts FastAPI, and writes server logs under `runs/`. After upgrading, stop the previous LocalSight instance if it still owns port 8000, then run the launcher again. [Local dashboard](http://127.0.0.1:8000/)

### Connect a camera

1. For a phone, open DroidCam on your phone and in the Windows client. Wait until the Windows client shows video. [DroidCam setup](https://droidcam.app/windows/)
2. In **Cameras**, use webcam source `0`. If that opens another camera, disconnect and try `1`. You can also enter a direct HTTP(S) stream URL.
3. Open **Live monitoring** and select **Run detection** or **Start auto**. Adjust **Camera rotation** in **Cameras** if the image is sideways.
4. In **Models**, turn on multiple checkpoints or select **Use only AI-Vision-55** to run the custom detector by itself. Switching keeps the camera connected and clears incompatible filters. Select **Save configuration** to keep model, inference, and display preferences after a restart.

### Diagnose an empty preview

If the video is playing and no boxes appear, open **Detection diagnostics** in Live Monitoring. Check whether frames are being processed, whether the backend returned objects, and whether display filters reduced the overlay count. Check the model's confidence threshold in **Models** for objects with lower scores.

The RTX 5050 verification used the two local AI-Vision-55 validation images at confidence `0.15`. The browser rendered one `GPU` box on the first image and one `Bed` plus two `Shelf` boxes on the second. This was an integration check using known images, not a live-camera accuracy benchmark.

## Train with your own dataset

Export a dataset in YOLO format and place it under `datasets/`. Make sure its `data.yaml` split paths match your local folder layout. The optional [Roboflow download script](scripts/download_roboflow.py) prompts for dataset details and an API key in the terminal.

```powershell
.\.venv\Scripts\python.exe scripts/train_custom.py --data datasets/my-dataset/data.yaml --model yolo11n.pt --epochs 50 --imgsz 640 --device 0
```

The script prints the best checkpoint's path for the dashboard. For a merged dataset, run [prepare_unified_dataset.py](prepare_unified_dataset.py) before [balance_unified_dataset.py](balance_unified_dataset.py). Both accept `--dry-run`.

## Development

- `frontend/` contains the React, TypeScript, Vite, and Tailwind dashboard.
- `app/` contains FastAPI, OpenCV camera capture, YOLO inference, tracking, and SQLite history.
- `scripts/` contains the dataset downloader and custom training entry point.
- `datasets/`, `models/`, and `runs/` hold local datasets, custom weights, and training outputs. The Git ignore rules exclude dataset files, `models/*.pt`, run outputs, and local detection history.

Run the API in one terminal and Vite in another for frontend development. [API integration guide](docs/API_INTEGRATION.md) · [Local OpenAPI docs](http://127.0.0.1:8000/docs)

```powershell
.\.venv\Scripts\python.exe -m unittest discover -s tests -v
npm --prefix frontend ci
npm --prefix frontend test
npm --prefix frontend run typecheck
npm --prefix frontend run build
```

The server binds to `127.0.0.1` by default and has no built-in authentication. Use it as a local application.

## License

LocalSight's original code is licensed under the [MIT License](LICENSE).

Third-party dependencies, datasets, and model weights retain their respective terms. The four non-circuit Roboflow exports list CC BY 4.0 in their dataset metadata. Check the terms for each dataset and checkpoint before redistributing its files. [Ultralytics licensing](https://www.ultralytics.com/license)
