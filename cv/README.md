# LabSeat CV · 座位检测与占座状态引擎 (CS353FZ Group 30)

Computer-vision part of LabSeat: YOLO11 object detection + a four-state seat occupancy engine,
with a Python API and an optional FastAPI HTTP service (CORS on) so the web front-end can call it.
计算机视觉部分：YOLO11 检测 + 四态占座引擎，提供 Python 接口和可选的 HTTP 服务（已开 CORS），网页前端直接调用即可。

For the booking API bridge, the isolated A-to-B replay, and verified model usage, see [CV integration](INTEGRATION.md). 预约 API 桥接、隔离回放与真实推理见[视觉接入说明](INTEGRATION.md)。

```
configs/      seat ROI examples (JSON / YAML)            座位区域配置示例
src/occupancy seat_state.py (state machine), config.py   状态机、配置读取
src/detection yolo_detector.py (YOLO wrapper), fused_detector.py (3-path)   检测器
src/api       service.py (Python API), server.py (HTTP)  对外接口
scripts/      download_weights / run_demo / smoke_test
tests/        18 upstream tests and 6 booking-bridge tests
weights/      local destination for separately downloaded official YOLO11 weights
examples/     frontend_example.html (fetch example)
week13_eval/  week-13 evaluation scripts (reference only)
```

## 1. Install 安装

Python 3.10+ (tested 3.13).

```bash
python -m venv .venv && source .venv/bin/activate        # Windows: .venv\Scripts\activate
pip install -r requirements.txt
python scripts/download_weights.py
shasum -a 256 weights/*.pt  # compare with the official checksums in INTEGRATION.md
# CPU-only torch (smaller): pip install torch torchvision --index-url https://download.pytorch.org/whl/cpu
# NVIDIA GPU: install the CUDA build of torch from pytorch.org first, then the line above
python -m pytest -q                                      # optional: pip install -r requirements-dev.txt first
```

Weights are in `weights/` (yolo11s.pt 19 MB, yolo11l.pt 51 MB, official Ultralytics v8.4.0 release assets).
If they are missing: `python scripts/download_weights.py`.
The Ultralytics package and YOLO11 weights are AGPL-3.0 licensed; keep that in mind when redistributing.

## 2. Python API 用法

```python
from src.api.service import LabSeatCV

cv = LabSeatCV.from_config("configs/seats.example.json")   # or .yaml, or LabSeatCV.from_dict({...})
result = cv.update("frame.jpg", t=12.5)    # path | bytes | data-URI | BGR ndarray ; t = seconds (optional)
for seat in result["seats"]:
    print(seat["seat_id"], seat["state"], seat["duration_s"])

cv.detect("frame.jpg")                       # stateless detection only
cv.seats()                                   # latest state of all seats
cv.reset()                                   # clear history
```

One `LabSeatCV` = one camera. Call `update` once per frame **in time order** (the ABODA demo clips were run at 10 frames/s; all debounce times are in seconds, not frames):
debouncing and the AWAY → SEAT_HOGGING timer need the history. If `t` is omitted, wall-clock time since
construction is used. If you already have detections, call `cv.update_from_detections(dets, t)` with
`Detection(label, conf, (x1, y1, x2, y2))` objects from `src.detection` (labels: person, backpack, handbag, suitcase, laptop, book; send everything with conf ≥ 0.05, the engine applies its own thresholds).

## 3. HTTP service 启动

```bash
uvicorn src.api.server:app --host 0.0.0.0 --port 8000
# env: LABSEAT_CONFIG=configs/seats.example.json  LABSEAT_DEVICE=cpu|0  LABSEAT_CORS="http://localhost:3000,https://your.site"
```

Interactive docs: `http://localhost:8000/docs`. CORS allows all origins by default (`LABSEAT_CORS` to restrict).
The model loads on the first request (a few seconds). Requests are processed one at a time (one lock).

An image can be sent as **multipart** field `file`, as **JSON** `{"image": "data:image/jpeg;base64,..."}`
(same as the LabSeat demo page), or as a **raw** `image/jpeg|png|webp` body (max 20 MB).

| Endpoint | Purpose |
|---|---|
| `GET /health` | liveness, cameras, state descriptions |
| `POST /detect?conf=0.25&mode=fast\|full` | detection boxes. `fast` = yolo11s@640, COCO labels + `class_id` (same shape as the demo page's `/api/infer`). `full` = 3-path fused detector, labels `person` / `backpack` / `handbag` / `suitcase` / `laptop` / `book` (conf ≥ 0.05, de-duplicated for display) |
| `POST /seats/update?t=<sec>&camera=<id>&detections=true` | send one frame, get every seat's state (advances the state machine) |
| `GET /seats?camera=<id>` | latest state of all seats, no image needed |
| `PUT /seats/config` | replace ROIs / thresholds with a JSON config (resets history) |
| `POST /seats/reset?camera=<id>` | clear history |

Errors: `400` bad image/config, `404` unknown camera, `413` image too large.

### Response of `POST /seats/update`

```json
{
  "camera_id": "lab-cam-1", "timestamp": 1.5, "profile": "demo", "hogging_after_s": 15.0,
  "image_size": [640, 480], "inference_ms": 223.5,
  "seats": [
    {"seat_id": "A1", "state": "OCCUPIED", "state_since": 1.0, "duration_s": 0.5,
     "person": {"present": true, "conf": 0.9311},
     "items": {"static": 0, "seen": 0}, "away_s": 0.0, "changed": true},
    {"seat_id": "A2", "state": "VACANT", "state_since": 0.0, "duration_s": 1.5,
     "person": {"present": false, "conf": 0.0}, "items": {"static": 0, "seen": 0},
     "away_s": 0.0, "changed": false}
  ],
  "detections": [{"label": "person", "confidence": 0.9311, "xyxy": [117.8, 149.6, 255.1, 358.2]}]
}
```
`state_since` / `timestamp` are in the same time base as the `t` you send. `changed` is true on the frame
when the state switched. `items.static` = 1 when belongings that have lain still on the desk are confirmed (debounced), `items.seen` = 1 if a still item is seen in this frame (0/1, not counts); `away_s` = seconds since the person left.

`POST /detect` (fast) returns `{"width","height","inference_ms","mode","detections":[{"class_id","label","confidence","xyxy"}]}`.

### Front-end example 前端调用

```js
async function updateSeats(blobOrFile) {
  const fd = new FormData();
  fd.append("file", blobOrFile);                        // e.g. canvas.toBlob(...) of the camera frame
  const t = Date.now() / 1000;
  const res = await fetch(`http://localhost:8000/seats/update?t=${t}`, { method: "POST", body: fd });
  if (!res.ok) throw new Error((await res.json()).detail);
  return (await res.json()).seats;                      // [{seat_id, state, ...}]
}
// poll cheaply without sending an image:  fetch("http://localhost:8000/seats").then(r => r.json())
```
A complete page is in `examples/frontend_example.html`.

## 4. Seat states 状态含义

| State | Meaning 含义 | Enters when |
|---|---|---|
| `VACANT` 空座 | nobody, nothing left | no debounced person and no debounced item |
| `OCCUPIED` 有人 | a person is in the seat zone | person box centre inside the seat zone for ≥ 0.4 s (conf ≥ 0.30) |
| `AWAY` 暂离 | person left, belongings stay on the desk | person gone ≥ 3 s and an item on the desk, still for 2 s (≤ 20 px) and seen ≥ 1 s |
| `SEAT_HOGGING` 占座 | belongings left alone longer than the threshold | `hog_after_s` since the **last time the person was seen** (15 s demo / 15 min production) |

`profile: demo` = 15 s until SEAT_HOGGING (so a short clip shows all four states); `profile: production` = 15 min.
Belongings = COCO `backpack, handbag, suitcase, laptop, book`. The person is judged by the **centre of the person box**
(`person_anchor: center`; `foot` = bottom centre, `overlap` = share of the seat zone covered).
An item counts only if ≥ 50 % of its box lies inside the desk zone.

## 5. Seat ROI config 配置

JSON or YAML (`configs/seats.example.json|yaml`, normalized example in `configs/seats.normalized.example.json`,
ROIs of the ABODA test clips in `configs/aboda_video{7,9,10}.json`, coordinates only):

```yaml
camera_id: lab-cam-1
profile: demo               # demo | production
normalized: false           # true -> coordinates are 0..1 fractions of width/height
config:                     # optional overrides (StateConfig fields)
  person_min_conf: 0.30
seats:
  - id: A1
    seat: [100, 100, 300, 420]   # person zone: the centre of a seated person's box falls in here
    desk: [300, 280, 560, 420]   # item zone: where belongings are put
```

Draw `seat` around where a seated (or standing) person's box centre will be, `desk` around the table surface in front of it.
Use `normalized: true` if frames may arrive in different resolutions. Fixed camera assumed.

| Field (`config:`) | Default | Meaning |
|---|---|---|
| `person_min_conf` | 0.30 | min confidence for a person |
| `item_min_conf` | 0.15 production / **0.10 demo** | min confidence for belongings (low-contrast bags score low) |
| `person_anchor` | `center` | `center` / `foot` / `overlap`: which point of the person box must be in the seat zone |
| `person_seat_overlap` | 0.10 | only for `overlap`: intersection / seat-zone area |
| `item_box_overlap` | 0.50 | intersection / item-box area that must lie inside the desk zone |
| `person_on_s` / `person_off_s` | 0.4 / 3.0 | debounce before entering / leaving OCCUPIED |
| `item_on_s` / `item_off_s` | 1.0 / 4.0 | debounce for belongings (items are hidden by the person; 4 s bridges that) |
| `item_static_s` | 2.0 | an item only counts after it stayed still this long (0 = off) |
| `item_static_px` | 20 | max movement of the item centre within that time |
| `hog_after_s` | 900 production / **15 demo** | seconds after the last person sighting until AWAY → SEAT_HOGGING |

## 6. Detector

`FusedDetector.detect` runs three passes and keeps all boxes with conf ≥ 0.05: yolo11s @ 960 on the full frame
(person + items), yolo11l @ 640 on the full frame (items only) and yolo11s @ 960 on a crop around each desk zone
(+40 px, items only, helps small bags / books). The engine merges all item classes and sources and takes the best
item confidence inside the desk zone. It is slower than the single `fast` pass
(about 0.25 s/frame on an 8-core CPU for a 640×480 frame; much faster on GPU).
No accuracy figures are claimed for the engine on library footage.

## 7. Demo on a video 视频演示

```bash
python scripts/run_demo.py --video clip.avi --config configs/seats.example.json --fps 10
# -> demo_out/states.csv, events.csv, overlay.mp4
python scripts/smoke_test.py some_image.jpg
```

Test videos are **not** in this repo (no licence). The public ABODA abandoned-object dataset (Academia Sinica) is
what the demo used; search "ABODA abandoned object detection dataset" and download it yourself, research/course use only.
The ROIs used for ABODA video 7 / 9 / 10 are in `configs/aboda_video*.json` (frame size 720×480). With `--fps 10` and the demo clock the
state switches happen at the times listed in `REPRODUCTION.md` (if present) / the project notes.

## 8. Limits 注意

* Needs a fixed camera; ROIs are drawn by hand per camera.
* Low-contrast belongings (dark bag on a dark desk) are detected with low confidence (demo `item_min_conf` is already 0.10).
* The engine only knows "a person is in the seat zone" – it does not identify people.
* Not tuned or evaluated on real library footage yet.
