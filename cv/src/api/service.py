"""Python API: image / frame + seat ROI config -> per-seat state JSON.

    from src.api.service import LabSeatCV
    cv = LabSeatCV.from_config("configs/seats.example.json")
    result = cv.update(frame_bgr_or_path_or_bytes, t=12.5)   # t in seconds, optional
    result["seats"][0]["state"]   # "VACANT" | "OCCUPIED" | "AWAY" | "SEAT_HOGGING"

One ``LabSeatCV`` = one camera. Call ``update`` once per frame in time order (about 10 frames/s is what the
engine was tuned with; 1-5 fps also works); the engine needs the history of previous frames for debouncing and
for the AWAY -> SEAT_HOGGING timer. Use ``detect`` for stateless detection only.

This module is a thin adapter: detection = ``FusedDetector`` (original three-path logic), state logic =
the original ``src.occupancy.seat_state`` engine.
"""
from __future__ import annotations

import base64
import re
import time
from pathlib import Path
from typing import Any, Dict, List, Optional, Sequence, Union

import numpy as np

from src.detection.fused_detector import FusedDetector
from src.detection.yolo_detector import Detection
from src.occupancy.config import SeatsConfig, load_seats_config, parse_seats_config
from src.occupancy.seat_state import OccupancyEngine, observe

ImageLike = Union[str, Path, bytes, np.ndarray]
_DATA_URI = re.compile(r"^data:image/[a-zA-Z+.-]+;base64,(.+)$", re.S)

STATE_DESCRIPTIONS = {
    "VACANT": "Seat is empty",
    "OCCUPIED": "A person is sitting here",
    "AWAY": "Person stepped away, belongings still on the desk",
    "SEAT_HOGGING": "Belongings left alone longer than the hogging threshold",
}


def load_image(image: ImageLike) -> np.ndarray:
    """Return a BGR uint8 array from a path, bytes, data-URI string or ndarray."""
    import cv2
    if isinstance(image, np.ndarray):
        if image.ndim != 3 or image.shape[2] != 3:
            raise ValueError("ndarray frames must be HxWx3 BGR")
        return image
    if isinstance(image, (str, Path)) and not (isinstance(image, str) and image.startswith("data:")):
        arr = cv2.imread(str(image), cv2.IMREAD_COLOR)
        if arr is None:
            raise ValueError(f"could not read image file: {image}")
        return arr
    if isinstance(image, str):
        m = _DATA_URI.match(image.strip())
        if not m:
            raise ValueError("string image must be a file path or a data:image/...;base64 URI")
        image = base64.b64decode(m.group(1), validate=False)
    arr = cv2.imdecode(np.frombuffer(image, np.uint8), cv2.IMREAD_COLOR)
    if arr is None:
        raise ValueError("could not decode image bytes (JPEG / PNG / WEBP expected)")
    return arr


def _iou(a, b) -> float:
    w = min(a[2], b[2]) - max(a[0], b[0])
    h = min(a[3], b[3]) - max(a[1], b[1])
    if w <= 0 or h <= 0:
        return 0.0
    inter = w * h
    return inter / ((a[2] - a[0]) * (a[3] - a[1]) + (b[2] - b[0]) * (b[3] - b[1]) - inter)


def dedupe(dets: Sequence[Detection], iou: float = 0.55) -> List[Detection]:
    """Display-only per-label NMS (the engine itself always sees the raw, un-deduplicated list)."""
    kept: List[Detection] = []
    for d in sorted(dets, key=lambda d: -d.conf):
        if all(not (k.label == d.label and _iou(k.xyxy, d.xyxy) >= iou) for k in kept):
            kept.append(d)
    return kept


def det_to_dict(d: Detection) -> Dict[str, Any]:
    return {"label": d.label, "confidence": round(d.conf, 4), "xyxy": [round(v, 2) for v in d.xyxy]}


class LabSeatCV:
    def __init__(self, seats_config: SeatsConfig, detector: Optional[FusedDetector] = None):
        self.seats_config = seats_config
        self.detector = detector or FusedDetector()
        self.engine: OccupancyEngine = seats_config.to_engine()
        self._engine_size: Optional[tuple] = None  # (w, h) the normalized ROIs were scaled for
        self._t0 = time.time()
        self._prev_state: Dict[str, str] = {}
        self.last_result: Optional[Dict[str, Any]] = None

    # -- construction
    @classmethod
    def from_config(cls, path: str | Path, detector: Optional[FusedDetector] = None) -> "LabSeatCV":
        return cls(load_seats_config(path), detector)

    @classmethod
    def from_dict(cls, data: Dict[str, Any], detector: Optional[FusedDetector] = None) -> "LabSeatCV":
        return cls(parse_seats_config(data), detector)

    def set_config(self, data: Dict[str, Any]) -> None:
        """Replace ROIs / thresholds; resets the state history."""
        self.seats_config = parse_seats_config(data)
        self.engine = self.seats_config.to_engine()
        self._engine_size = None
        self._prev_state = {}
        self.last_result = None

    def reset(self) -> None:
        self.engine = (OccupancyEngine(self.seats_config.scaled_rois(*self._engine_size), self.seats_config.state_config)
                       if self._engine_size else self.seats_config.to_engine())
        self._prev_state = {}
        self.last_result = None
        self._t0 = time.time()

    # -- operations
    def _ensure_rois(self, width: int, height: int) -> None:
        if self.seats_config.normalized and self._engine_size != (width, height):
            rois = self.seats_config.scaled_rois(width, height)
            self.engine = OccupancyEngine(rois, self.seats_config.state_config)
            self._engine_size = (width, height)
            self._prev_state = {}

    def _desk_boxes(self, w: int, h: int):
        return [r.desk for r in self.seats_config.scaled_rois(w, h)]

    def detect(self, image: ImageLike, conf: Optional[float] = None, fast: bool = True) -> Dict[str, Any]:
        """Stateless detection. ``fast``: one yolo11s@640 pass, all COCO classes (demo-page format).
        ``full``: the three-path fused detector (person + backpack/handbag/suitcase/laptop/book)."""
        img = load_image(image)
        h, w = img.shape[:2]
        t0 = time.perf_counter()
        if fast:
            raw = self.detector.detect_raw(img, 640, 0.25 if conf is None else conf)
            dets = [{"class_id": c, "label": n, "confidence": round(s, 4), "xyxy": [round(v, 2) for v in b]}
                    for c, n, s, b in sorted(raw, key=lambda r: -r[2])]
        else:
            ds = dedupe(self.detector.detect(img, self._desk_boxes(w, h), 0.05 if conf is None else conf))
            dets = [det_to_dict(d) for d in ds]
        return {"width": w, "height": h, "inference_ms": round((time.perf_counter() - t0) * 1000, 1),
                "mode": "fast" if fast else "full", "detections": dets}

    def update(self, image: ImageLike, t: Optional[float] = None, conf: Optional[float] = None,
               include_detections: bool = True) -> Dict[str, Any]:
        """Run the fused detector and advance the seat state machines by one frame."""
        img = load_image(image)
        h, w = img.shape[:2]
        self._ensure_rois(w, h)
        ts = float(t) if t is not None else time.time() - self._t0
        t0 = time.perf_counter()
        dets = self.detector.detect(img, self._desk_boxes(w, h), 0.05 if conf is None else conf)
        ms = (time.perf_counter() - t0) * 1000
        return self.update_from_detections(dets, ts, width=w, height=h, inference_ms=ms,
                                           include_detections=include_detections)

    def update_from_detections(self, dets: Sequence[Detection], t: float, width: Optional[int] = None,
                               height: Optional[int] = None, inference_ms: Optional[float] = None,
                               include_detections: bool = True) -> Dict[str, Any]:
        """Same as ``update`` but with your own ``Detection`` list (labels person / backpack / handbag /
        suitcase / laptop / book; send everything >= 0.05, the engine applies its own thresholds)."""
        if width and height:
            self._ensure_rois(width, height)
        dets = list(dets)
        cfg = self.seats_config.state_config
        snaps = self.engine.update(t, dets)
        seats = []
        for roi in self.engine.machines.values():
            s = snaps[roi.roi.name]
            obs = observe(dets, roi.roi, cfg)
            changed = self._prev_state.get(roi.roi.name, "vacant") != s.state.value
            self._prev_state[roi.roi.name] = s.state.value
            seats.append({
                "seat_id": roi.roi.name,
                "state": s.state.value.upper(),
                "state_since": round(s.state_since, 3),
                "duration_s": round(max(0.0, s.t - s.state_since), 3),
                "person": {"present": bool(s.person), "conf": round(obs.person_conf, 4)},
                "items": {"static": int(s.item), "seen": int(s.raw_item)},
                "away_s": round(s.away_elapsed, 3),
                "changed": changed,
            })
        out: Dict[str, Any] = {
            "camera_id": self.seats_config.camera_id,
            "timestamp": round(t, 3),
            "profile": self.seats_config.profile,
            "hogging_after_s": cfg.hog_after_s,
            "image_size": [width, height] if width and height else None,
            "inference_ms": round(inference_ms, 1) if inference_ms is not None else None,
            "seats": seats,
        }
        if include_detections:
            out["detections"] = [det_to_dict(d) for d in dedupe(dets) if d.conf >= 0.10]
        self.last_result = out
        return out

    def seats(self) -> Dict[str, Any]:
        """Current state of every seat (last ``update``), or VACANT placeholders before any frame."""
        if self.last_result:
            return {k: v for k, v in self.last_result.items() if k != "detections"}
        return {
            "camera_id": self.seats_config.camera_id, "timestamp": None,
            "profile": self.seats_config.profile,
            "hogging_after_s": self.seats_config.state_config.hog_after_s,
            "image_size": None, "inference_ms": None,
            "seats": [{"seat_id": r.name, "state": "VACANT", "state_since": None, "duration_s": 0.0,
                       "person": {"present": False, "conf": 0.0}, "items": {"static": 0, "seen": 0},
                       "away_s": 0.0, "changed": False} for r in self.seats_config.rois],
        }
