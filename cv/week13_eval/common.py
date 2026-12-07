#!/usr/bin/env python3
"""Shared constants and I/O for the week-13 LabSeat vision experiments."""

from __future__ import annotations

import json
import math
import os
from pathlib import Path


def _env_path(key: str, default) -> Path:
    value = os.environ.get(key)
    return Path(value) if value else Path(default)


# Override on the Windows laptop with WEEK13_ROOT, CS353_DATA, CS353_WEIGHTS.
# Defaults match the shared box layout.
ROOT = _env_path("WEEK13_ROOT", Path(__file__).resolve().parents[1])
OUT = _env_path("WEEK13_OUT", ROOT / "out")
DATA_ROOT = _env_path("CS353_DATA", "/workspace/cs353fz/data")
WEIGHTS = _env_path(
    "CS353_WEIGHTS",
    "/workspace/cs353fz/video_kit/weeks/week4/case_study/weights/yolo11n.pt",
)
COCO_ANN = _env_path("CS353_COCO_ANN", DATA_ROOT / "coco" / "annotations" / "instances_val2017.json")

# Keep the canonical 80-name list in lockstep with yolo_eval/scripts/cs353_common.py
COCO_NAMES = [
    "person", "bicycle", "car", "motorcycle", "airplane", "bus", "train", "truck",
    "boat", "traffic light", "fire hydrant", "stop sign", "parking meter", "bench",
    "bird", "cat", "dog", "horse", "sheep", "cow", "elephant", "bear", "zebra",
    "giraffe", "backpack", "umbrella", "handbag", "tie", "suitcase", "frisbee",
    "skis", "snowboard", "sports ball", "kite", "baseball bat", "baseball glove",
    "skateboard", "surfboard", "tennis racket", "bottle", "wine glass", "cup",
    "fork", "knife", "spoon", "bowl", "banana", "apple", "sandwich", "orange",
    "broccoli", "carrot", "hot dog", "pizza", "donut", "cake", "chair", "couch",
    "potted plant", "bed", "dining table", "toilet", "tv", "laptop", "mouse",
    "keyboard", "remote", "cell phone", "microwave", "oven", "toaster", "sink",
    "refrigerator", "book", "clock", "vase", "scissors", "teddy bear", "hair drier",
    "toothbrush",
]
assert len(COCO_NAMES) == 80
NAME_TO_ID = {n: i for i, n in enumerate(COCO_NAMES)}

PERSON_ID = 0
BACKPACK_ID = 24
HANDBAG_ID = 26
SUITCASE_ID = 28
CHAIR_ID = 56
COUCH_ID = 57
TABLE_ID = 60
LAPTOP_ID = 63
BOOK_ID = 73

BELONGING_SOURCE_IDS = (BACKPACK_ID, HANDBAG_ID, BOOK_ID)
SEAT_SOURCE_IDS = (CHAIR_ID, COUCH_ID)

# Synthetic class ids used only after remapping (do not collide with 0-79).
BELONGINGS_ID = 80
SEAT_ID = 81

FOCUS_RAW = ["person", "backpack", "handbag", "laptop", "book", "chair", "couch"]
FOCUS_MERGED = ["person", "laptop", "belongings", "chair"]
FOCUS_MERGED_SEAT = ["person", "laptop", "belongings", "seat"]

# Task-evaluation weights. person and laptop are up-weighted because they more
# directly indicate active seat use. Belongings / seat stay at unit weight.
WEIGHTS_RAW = {
    "person": 2.0,
    "laptop": 2.0,
    "backpack": 1.0,
    "handbag": 1.0,
    "book": 1.0,
    "chair": 1.0,
    "couch": 1.0,
}
WEIGHTS_MERGED = {
    "person": 2.0,
    "laptop": 2.0,
    "belongings": 1.0,
    "chair": 1.0,
}
WEIGHTS_MERGED_SEAT = {
    "person": 2.0,
    "laptop": 2.0,
    "belongings": 1.0,
    "seat": 1.0,
}

# Relaxed seat-matching rule (protocol only; not a library seat-ROI).
# A predicted seat matches a GT seat at the "relaxed AP50" operating point if
# IoU >= RELAXED_SEAT_IOU. The relaxed AP50-95 curve uses RELAXED_IOU_THRESHOLDS.
# We also report a center-in-expanded-box recall as a secondary, looser hit rule.
RELAXED_SEAT_IOU = 0.30
RELAXED_IOU_THRESHOLDS = tuple(round(0.30 + 0.05 * i, 2) for i in range(10))  # 0.30:0.05:0.75
STANDARD_IOU_THRESHOLDS = tuple(round(0.50 + 0.05 * i, 2) for i in range(10))  # 0.50:0.05:0.95
SEAT_EXPAND = 1.20  # GT box width/height scale for the center-in-box hit rule

# COCO area bins (pixels^2)
AREA_SMALL = 32 * 32
AREA_MEDIUM = 96 * 96

# Occlusion proxy: a GT box is treated as occluded if another GT box overlaps it
# by at least this fraction of its own area. Person overlap is recorded separately.
OCCLUDE_FRAC = 0.30

# Confusion-matrix operating point (not used for AP).
CONF_VIS = 0.25
IOU_MATCH = 0.50

VERIFIED_CLOUD_BASELINE = {
    "source": "/workspace/cs353fz/yolo_eval/cloud_run_log.txt",
    "weights": "yolo11n.pt",
    "ultralytics_version": "8.4.183",
    "imgsz": 640,
    "device": "cpu",
    "subset_count": 400,
    "instances_all": 5935,
    "map50": 0.4201,
    "map50_95": 0.2973,
    "precision": 0.5214,
    "recall": 0.4150,
    "focus": {
        "person": {"map50": 0.799, "map50_95": 0.556, "precision": 0.658, "recall": 0.773, "images": 336, "instances": 1547},
        "laptop": {"map50": 0.635, "map50_95": 0.504, "precision": 0.657, "recall": 0.620, "images": 54, "instances": 71},
        "chair": {"map50": 0.398, "map50_95": 0.239, "precision": 0.472, "recall": 0.397, "images": 289, "instances": 929},
        "backpack": {"map50": 0.328, "map50_95": 0.165, "precision": 0.442, "recall": 0.365, "images": 34, "instances": 52},
        "book": {"map50": 0.191, "map50_95": 0.0782, "precision": 0.362, "recall": 0.183, "images": 77, "instances": 416},
        "handbag": {"map50": 0.159, "map50_95": 0.0718, "precision": 0.328, "recall": 0.125, "images": 28, "instances": 56},
    },
}


def num(value):
    if value is None:
        return None
    number = float(value)
    if math.isnan(number) or math.isinf(number):
        return None
    return number


def write_json(path: Path, payload) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(payload, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")


def read_json(path: Path):
    return json.loads(path.read_text(encoding="utf-8"))


def yolo_to_xyxy(cx, cy, w, h, width: int, height: int) -> list[float]:
    x1 = (cx - w / 2.0) * width
    y1 = (cy - h / 2.0) * height
    x2 = (cx + w / 2.0) * width
    y2 = (cy + h / 2.0) * height
    return [x1, y1, x2, y2]


def load_manifest(path: Path | None = None) -> dict:
    return read_json(path or (OUT / "subset_manifest.json"))
