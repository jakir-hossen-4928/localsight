# LocalSight (Windows)

এই project-এ Android ফোনের camera stream কম্পিউটারে এনে Python + YOLO দিয়ে object detection করা যায়। Browser dashboard-এ live preview ও bounding box দেখা যায়।

## 1. প্রজেক্ট চালু করার নিয়ম

Project folder-এ PowerShell খুলুন। `.venv` তৈরি থাকলে চালান:

```powershell
.\Start-AIVision.ps1
```

Launcher React frontend build করে একই PC-তে [ড্যাশবোর্ড](http://127.0.0.1:8000) খুলবে। FastAPI পেছনে চলবে এবং লগ `runs/` ফোল্ডারে থাকবে। প্রথমবারের environment setup বা সমস্যা সমাধানের জন্য [ইংরেজি রান গাইড](README.md) দেখুন।

প্রথমবার YOLO model `yolo11n.pt` download হতে পারে। Internet connection লাগবে।

## 2. DroidCam Windows Client দিয়ে ক্যামেরা সংযোগ

1. ফোনে **DroidCam** অ্যাপ এবং PC-তে [DroidCam Windows Client](https://droidcam.app/windows/) খুলুন।
2. Wi-Fi দিয়ে সংযোগ করলে ফোন ও PC একই নেটওয়ার্কে রাখুন। Windows Client-এ ফোন নির্বাচন করে সংযোগ দিন।
3. Client-এ ফোনের ভিডিও দেখা গেলে সেটি খোলা রাখুন।
4. Dashboard-এর **Cameras** পেজে source `0` দিয়ে **Connect camera** চাপুন। **Live monitoring** পেজে DroidCam-এর ভিডিও দেখুন।
5. অন্য ক্যামেরা খুললে **Disconnect** চাপুন এবং পরের নম্বরটি ব্যবহার করুন।

## 3. Dashboard

Open: http://127.0.0.1:8000

- Live Vision: camera stream এবং YOLO detections.
- Auto detect: প্রায় 1.3 সেকেন্ড পরপর নতুন frame বিশ্লেষণের চেষ্টা করে; PC speed অনুযায়ী গতি কমবেশি হবে।
- Analyze now: একটি frame হাতে বিশ্লেষণ করে।
- History: detection metadata SQLite-এ local save হয়।
- Models: একসঙ্গে একাধিক স্থানীয় YOLO মডেল চালু করুন। **Save configuration** চাপলে মডেল, ইনফারেন্স ও লাইভ ডিসপ্লের সেটিংস SQLite-এ সংরক্ষিত হবে।

## 4. Roboflow custom dataset

Dashboard-এর **Datasets → Enable Open Images V7** থেকে ৬০১টি নির্দিষ্ট শ্রেণির pretrained মডেল চালু করা যায়। মডেলের ফাইল `models/yolov8n-oiv7.pt`। নতুন কপিতে ফাইলটি প্রয়োজন হলে [Ultralytics-এর অফিসিয়াল মডেল](https://github.com/ultralytics/assets/releases/download/v8.4.0/yolov8n-oiv7.pt) ডাউনলোড করে ওই স্থানে রাখুন।

Dashboard-এ ফল ও সবজি, ল্যাবের সরঞ্জাম, সাধারণ বস্তু এবং ইলেকট্রনিক্সের জন্য Roboflow dataset লিংক দেওয়া আছে।

- [সার্কিটের যন্ত্রাংশ](https://universe.roboflow.com/roboflow-100/circuit-elements/dataset/1)
- [হাতের ওয়ার্কশপ টুল](https://universe.roboflow.com/mechanical-tools/mechanical-tools-10000/dataset/3)
- [বোতল, কাপ ও ক্যান](https://universe.roboflow.com/roboflow-universe-projects/beverage-containers-3atxb/dataset/3)
- [আপেল, নাশপাতি ও অন্যান্য টেবিল ফল](https://universe.roboflow.com/villiger-enst375/table-fruit-v2-fruits-360/dataset/5)
- [গ্রীষ্মমণ্ডলীয় ও সাধারণ ফল](https://universe.roboflow.com/yaj-d94uo/fruits-npv9j)
- [মিশ্র ফল ও সবজি](https://universe.roboflow.com/yolo-jpkho/combined-vegetables-fruits/dataset/1)
- [ল্যাবের কাচের সরঞ্জাম](https://universe.roboflow.com/campus-74j4n/scienceobject02/dataset/1)
- [স্কুল ল্যাবের সরঞ্জাম](https://universe.roboflow.com/school-cresr/chem-apparatus)
- [পদার্থবিজ্ঞান ল্যাবের যন্ত্রপাতি](https://universe.roboflow.com/robiul-awoul-robin-bfbb5/phyeq24-utchc/dataset/6)
- সাধারণ বস্তু শনাক্তকরণের জন্য [Objects365](https://universe.roboflow.com/objects-365-consortium/objects-365/dataset/1) এবং [COCO](https://universe.roboflow.com/microsoft/coco)

পছন্দের version থেকে YOLOv8 format-এ export করুন অথবা project folder থেকে download script চালান।

```powershell
.\.venv\Scripts\python.exe scripts\download_roboflow.py
```

Script terminal-এ API key চাইবে; input দেখা যাবে না। Dataset download শেষে `data.yaml` path ব্যবহার করে:

```powershell
.\.venv\Scripts\python.exe scripts\train_custom.py --data "datasets\YOUR-DATASET\data.yaml" --epochs 50 --device cpu
```

Training সময় লাগতে পারে। প্রতিটি run আলাদা folder-এ save হবে। Training শেষে terminal-এ দেখানো `best.pt` path Settings-এ load করুন।

## 5. Troubleshooting

- `Python not found`: Python 3.11 install করে PowerShell restart করুন।
- `ERR_CONNECTION_REFUSED` দেখালে [PowerShell startup guide](RUN_POWERSHELL.txt) অনুযায়ী সার্ভার চালু করুন।
- ফোনের ভিডিও না এলে প্রথমে DroidCam Windows Client-এ ফোনের preview দেখা যাচ্ছে কি না দেখুন। তারপর Dashboard-এর camera source নম্বর পরীক্ষা করুন।
- `YOLO model download` fail: internet/proxy/firewall পরীক্ষা করুন; পরে Analyze Now চাপুন।
- ভিডিও চললেও শনাক্তকরণ ব্যর্থ হলে [রান গাইডের CUDA পরীক্ষা](README.md#video-works-but-detection-fails) দেখুন।

## Security and limitations

Server শুধু `127.0.0.1`-এ bind হয়; অন্য LAN device সরাসরি dashboard access করতে পারবে না। Camera URL user-provided local stream হওয়া উচিত। YOLO inference local PC-তে হয়।

YOLO pretrained model কেবল তার training classes চিনতে পারে। নতুন electronic parts বা custom objects চিনতে Roboflow dataset দিয়ে training দরকার।
