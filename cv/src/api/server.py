"""Optional FastAPI HTTP service (CORS enabled).

    uvicorn src.api.server:app --host 0.0.0.0 --port 8000

Environment variables
    LABSEAT_CONFIG    seat ROI config file (default configs/seats.example.json)
    LABSEAT_WEIGHTS   weights directory (default ./weights)
    LABSEAT_DEVICE    "cpu", "0" (first GPU) ... (default: Ultralytics auto)
    LABSEAT_CORS      comma separated allowed origins (default "*")

Images are accepted in three ways (all endpoints):
    multipart/form-data   field name "file"
    application/json      {"image": "data:image/jpeg;base64,..."}   (same as the LabSeat demo page)
    image/jpeg | image/png | image/webp   raw body
"""
from __future__ import annotations

import os
import threading
from pathlib import Path
from typing import Any, Dict, Optional

from fastapi import FastAPI, HTTPException, Query, Request
from fastapi.middleware.cors import CORSMiddleware
from starlette.concurrency import run_in_threadpool

from src.api.service import STATE_DESCRIPTIONS, LabSeatCV
from src.detection.fused_detector import FusedDetector
from src.occupancy.config import load_seats_config, parse_seats_config

ROOT = Path(__file__).resolve().parents[2]
CONFIG_PATH = Path(os.environ.get("LABSEAT_CONFIG", ROOT / "configs" / "seats.example.json"))
MAX_BYTES = 20 * 1024 * 1024

app = FastAPI(title="LabSeat CV API", version="1.0.0",
              description="Object detection + four-state seat occupancy for the LabSeat project.")
origins = [o.strip() for o in os.environ.get("LABSEAT_CORS", "*").split(",") if o.strip()]
app.add_middleware(CORSMiddleware, allow_origins=origins, allow_methods=["*"], allow_headers=["*"],
                   allow_credentials=False)

_lock = threading.Lock()
_detector: Optional[FusedDetector] = None
_cameras: Dict[str, LabSeatCV] = {}
_default_camera: Optional[str] = None


def get_detector() -> FusedDetector:
    global _detector
    if _detector is None:
        _detector = FusedDetector(device=os.environ.get("LABSEAT_DEVICE") or None)
    return _detector


def _register(cv: LabSeatCV) -> LabSeatCV:
    global _default_camera
    _cameras[cv.seats_config.camera_id] = cv
    if _default_camera is None:
        _default_camera = cv.seats_config.camera_id
    return cv


def get_camera(camera: Optional[str]) -> LabSeatCV:
    if not _cameras:
        _register(LabSeatCV(load_seats_config(CONFIG_PATH), get_detector()))
    key = camera or _default_camera
    if key not in _cameras:
        raise HTTPException(404, f"unknown camera {key!r}; known: {sorted(_cameras)}")
    return _cameras[key]


async def read_image(request: Request) -> Any:
    ctype = (request.headers.get("content-type") or "").lower()
    try:
        if ctype.startswith("multipart/form-data"):
            form = await request.form()
            up = form.get("file") or form.get("image")
            if up is None or not hasattr(up, "read"):
                raise HTTPException(400, 'multipart body needs a file field named "file"')
            data = await up.read()
        elif ctype.startswith("application/json"):
            body = await request.json()
            data = body.get("image") if isinstance(body, dict) else None
            if not isinstance(data, str):
                raise HTTPException(400, 'JSON body needs {"image": "data:image/...;base64,..."}')
            if len(data) > MAX_BYTES * 1.4:
                raise HTTPException(413, "image too large")
            return data
        else:
            data = await request.body()
    except HTTPException:
        raise
    except Exception as e:  # malformed body
        raise HTTPException(400, f"could not read request body: {e}") from None
    if not data:
        raise HTTPException(400, "empty image")
    if len(data) > MAX_BYTES:
        raise HTTPException(413, "image too large (max 20 MB)")
    return data


async def _run(fn, *args, **kwargs):
    def locked():
        with _lock:
            try:
                return fn(*args, **kwargs)
            except ValueError as e:
                raise HTTPException(400, str(e)) from None
    return await run_in_threadpool(locked)


@app.get("/health")
def health() -> Dict[str, Any]:
    return {"status": "ok", "cameras": sorted(_cameras), "config": str(CONFIG_PATH),
            "states": STATE_DESCRIPTIONS}


@app.post("/detect")
async def detect(request: Request, conf: Optional[float] = Query(None, ge=0.01, le=0.95),
                 mode: str = Query("fast", pattern="^(fast|full)$"), camera: Optional[str] = None):
    """Object detection. mode=fast: yolo11s@640, all COCO classes with class_id (same shape as the
    LabSeat demo page). mode=full: three-path fused detector (person, backpack, handbag, suitcase, laptop, book)."""
    image = await read_image(request)
    cv = get_camera(camera)
    return await _run(cv.detect, image, conf, mode == "fast")


@app.post("/seats/update")
async def seats_update(request: Request, t: Optional[float] = Query(None, description="frame time in seconds"),
                       conf: Optional[float] = Query(None, ge=0.01, le=0.95), camera: Optional[str] = None,
                       detections: bool = True):
    """Send one frame, get every seat's state. Call in time order (the demo clips were run at 10 fps)."""
    image = await read_image(request)
    cv = get_camera(camera)
    return await _run(cv.update, image, t, conf, detections)


@app.get("/seats")
def seats(camera: Optional[str] = None):
    """Latest state of every seat from the most recent /seats/update."""
    return get_camera(camera).seats()


@app.put("/seats/config")
async def seats_config(request: Request):
    """Replace the ROI config of a camera (same JSON as configs/seats.example.json). Resets history."""
    body = await request.json()
    try:
        parse_seats_config(body)
    except (ValueError, TypeError, KeyError) as e:
        raise HTTPException(400, str(e)) from None
    def apply():
        cam_id = str(body.get("camera_id", "cam-1"))
        if cam_id in _cameras:
            _cameras[cam_id].set_config(body)
        else:
            get_camera(None) if not _cameras else None
            _register(LabSeatCV.from_dict(body, get_detector()))
        return _cameras[cam_id].seats()
    return await _run(apply)


@app.post("/seats/reset")
def seats_reset(camera: Optional[str] = None):
    def do():
        cv = get_camera(camera)
        cv.reset()
        return cv.seats()
    with _lock:
        return do()
