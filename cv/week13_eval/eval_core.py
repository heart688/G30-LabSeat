#!/usr/bin/env python3
"""COCO-style detection metrics with class remapping and optional relaxed seat IoU.

Matching and AP interpolation follow Ultralytics (box_iou + greedy
confidence-order matching + ap_per_class), so raw results can be checked
against the official val dump.
"""
from __future__ import annotations

import sys
from collections import defaultdict
from pathlib import Path

import numpy as np
from PIL import Image

sys.path.insert(0, str(Path(__file__).resolve().parent))
from common import (
    BELONGINGS_ID,
    BELONGING_SOURCE_IDS,
    COCO_NAMES,
    OUT,
    SEAT_EXPAND,
    SEAT_ID,
    SEAT_SOURCE_IDS,
    STANDARD_IOU_THRESHOLDS,
    yolo_to_xyxy,
    load_manifest,
)

from ultralytics.utils.metrics import ap_per_class, box_iou
import torch


CLASS_ALIASES = {
    BELONGINGS_ID: "belongings",
    SEAT_ID: "seat",
}


def class_name(cid: int) -> str:
    if cid in CLASS_ALIASES:
        return CLASS_ALIASES[cid]
    if 0 <= cid < len(COCO_NAMES):
        return COCO_NAMES[cid]
    return str(cid)


def remap_id(cid: int, merge_belongings: bool, merge_seats: bool) -> int:
    if merge_belongings and cid in BELONGING_SOURCE_IDS:
        return BELONGINGS_ID
    if merge_seats and cid in SEAT_SOURCE_IDS:
        return SEAT_ID
    return cid


def load_ground_truth(subset_root: Path | None = None) -> dict[str, dict]:
    """Load YOLO-format labels for the 400-image subset, boxes in xyxy pixels."""
    subset_root = subset_root or (OUT / "subset")
    manifest = load_manifest()
    image_dir = subset_root / "images"
    label_dir = subset_root / "labels"
    gt: dict[str, dict] = {}
    for rec in manifest["images"]:
        stem = rec["id"]
        image_name = rec["image"]
        image_path = image_dir / image_name
        with Image.open(image_path) as im:
            width, height = im.size
        labels = []
        text = (label_dir / f"{stem}.txt").read_text(encoding="utf-8").strip()
        if text:
            for line in text.splitlines():
                parts = line.split()
                if len(parts) < 5:
                    continue
                cid = int(float(parts[0]))
                cx, cy, w, h = map(float, parts[1:5])
                xyxy = yolo_to_xyxy(cx, cy, w, h, width, height)
                area = max(0.0, xyxy[2] - xyxy[0]) * max(0.0, xyxy[3] - xyxy[1])
                labels.append({"cls": cid, "xyxy": xyxy, "area": area})
        gt[stem] = {
            "stem": stem,
            "file_name": image_name,
            "width": width,
            "height": height,
            "labels": labels,
        }
    return gt


def load_predictions(path: Path) -> dict[str, list[dict]]:
    """Load Ultralytics predictions.json (category_id is 1-indexed YOLO id)."""
    import json

    raw = json.loads(path.read_text(encoding="utf-8"))
    by_stem: dict[str, list[dict]] = defaultdict(list)
    for det in raw:
        file_name = det.get("file_name")
        if file_name:
            stem = Path(file_name).stem
        else:
            stem = f"{int(det['image_id']):012d}"
        cid = int(det["category_id"]) - 1  # 1..80 -> 0..79
        x, y, w, h = det["bbox"]
        xyxy = [float(x), float(y), float(x + w), float(y + h)]
        by_stem[stem].append({"cls": cid, "conf": float(det["score"]), "xyxy": xyxy})
    # confidence descending
    for stem, dets in by_stem.items():
        dets.sort(key=lambda d: -d["conf"])
    return dict(by_stem)


def greedy_match(pred_cls: np.ndarray, true_cls: np.ndarray, iou: np.ndarray, thresholds: np.ndarray) -> np.ndarray:
    """Ultralytics-style greedy matching. pred_cls must already be conf-sorted."""
    n_pred = pred_cls.shape[0]
    n_thr = len(thresholds)
    correct = np.zeros((n_pred, n_thr), dtype=bool)
    if n_pred == 0 or true_cls.shape[0] == 0:
        return correct
    iou = iou * (true_cls[:, None] == pred_cls[None, :])
    matched = np.zeros((iou.shape[0], n_thr), dtype=bool)
    min_thr = float(thresholds.min())
    for j in np.flatnonzero((iou >= min_thr).any(0)):
        available = np.where(matched, 0, iou[:, j, None])
        k = available.argmax(0)
        correct[j] = available[k, range(n_thr)] >= thresholds
        matched[k, range(n_thr)] |= correct[j]
    return correct


def _iou_matrix(gt_xyxy: np.ndarray, pred_xyxy: np.ndarray) -> np.ndarray:
    if len(gt_xyxy) == 0 or len(pred_xyxy) == 0:
        return np.zeros((len(gt_xyxy), len(pred_xyxy)), dtype=np.float32)
    return box_iou(torch.as_tensor(gt_xyxy, dtype=torch.float32), torch.as_tensor(pred_xyxy, dtype=torch.float32)).numpy()


def center_in_expanded(gt_xyxy: np.ndarray, pred_xyxy: np.ndarray, scale: float = SEAT_EXPAND) -> np.ndarray:
    """Boolean MxN: predicted box center falls inside a scale-expanded GT box."""
    if len(gt_xyxy) == 0 or len(pred_xyxy) == 0:
        return np.zeros((len(gt_xyxy), len(pred_xyxy)), dtype=bool)
    gw = gt_xyxy[:, 2] - gt_xyxy[:, 0]
    gh = gt_xyxy[:, 3] - gt_xyxy[:, 1]
    gcx = (gt_xyxy[:, 0] + gt_xyxy[:, 2]) / 2.0
    gcy = (gt_xyxy[:, 1] + gt_xyxy[:, 3]) / 2.0
    x1 = gcx - gw * scale / 2.0
    y1 = gcy - gh * scale / 2.0
    x2 = gcx + gw * scale / 2.0
    y2 = gcy + gh * scale / 2.0
    pcx = (pred_xyxy[:, 0] + pred_xyxy[:, 2]) / 2.0
    pcy = (pred_xyxy[:, 1] + pred_xyxy[:, 3]) / 2.0
    return (
        (pcx[None, :] >= x1[:, None])
        & (pcx[None, :] <= x2[:, None])
        & (pcy[None, :] >= y1[:, None])
        & (pcy[None, :] <= y2[:, None])
    )


def evaluate(
    gt: dict[str, dict],
    preds: dict[str, list[dict]],
    merge_belongings: bool = False,
    merge_seats: bool = False,
    iou_thresholds: tuple[float, ...] = STANDARD_IOU_THRESHOLDS,
    relaxed_seat: bool = False,
    relaxed_seat_iou: float | None = None,
    gt_keep: dict[str, list[bool]] | None = None,
) -> dict:
    """Evaluate remapped detections. gt_keep[stem] masks GT boxes (True = use)."""
    thresholds = np.asarray(iou_thresholds, dtype=np.float32)
    tp_list = []
    conf_list = []
    pred_cls_list = []
    target_cls_list = []
    images_per_cls = defaultdict(set)
    inst_per_cls = defaultdict(int)

    for stem, rec in gt.items():
        labels = rec["labels"]
        keep = gt_keep[stem] if gt_keep is not None else [True] * len(labels)
        gt_boxes, gt_cls = [], []
        for lab, flag in zip(labels, keep):
            if not flag:
                continue
            cid = remap_id(lab["cls"], merge_belongings, merge_seats)
            gt_boxes.append(lab["xyxy"])
            gt_cls.append(cid)
            inst_per_cls[cid] += 1
            images_per_cls[cid].add(stem)
        gt_boxes = np.asarray(gt_boxes, dtype=np.float32).reshape(-1, 4)
        gt_cls_arr = np.asarray(gt_cls, dtype=np.int32)

        dets = preds.get(stem, [])
        if dets:
            pred_boxes = np.asarray([d["xyxy"] for d in dets], dtype=np.float32).reshape(-1, 4)
            pred_conf = np.asarray([d["conf"] for d in dets], dtype=np.float32)
            pred_cls = np.asarray(
                [remap_id(d["cls"], merge_belongings, merge_seats) for d in dets], dtype=np.int32
            )
        else:
            pred_boxes = np.zeros((0, 4), dtype=np.float32)
            pred_conf = np.zeros((0,), dtype=np.float32)
            pred_cls = np.zeros((0,), dtype=np.int32)

        iou = _iou_matrix(gt_boxes, pred_boxes)
        if relaxed_seat and len(gt_boxes) and len(pred_boxes):
            # For seat-seat pairs, a center-in-expanded-GT hit is treated as IoU
            # at least relaxed_seat_iou (the relaxed AP50 threshold), not as 1.0.
            # High-IoU thresholds still require a real overlap.
            seat_gt = gt_cls_arr == SEAT_ID
            seat_pr = pred_cls == SEAT_ID
            if seat_gt.any() and seat_pr.any() and relaxed_seat_iou is not None:
                hit = center_in_expanded(gt_boxes, pred_boxes)
                pair = seat_gt[:, None] & seat_pr[None, :] & hit
                iou = np.where(pair, np.maximum(iou, relaxed_seat_iou), iou)

        correct = greedy_match(pred_cls, gt_cls_arr, iou, thresholds)
        if len(pred_cls):
            tp_list.append(correct)
            conf_list.append(pred_conf)
            pred_cls_list.append(pred_cls)
        if len(gt_cls_arr):
            target_cls_list.append(gt_cls_arr)

    if not target_cls_list:
        return {"map50": None, "map50_95": None, "per_class": [], "class_ids": []}

    target_cls = np.concatenate(target_cls_list)
    if tp_list:
        tp = np.concatenate(tp_list, axis=0)
        conf = np.concatenate(conf_list)
        pred_cls = np.concatenate(pred_cls_list)
    else:
        tp = np.zeros((0, len(thresholds)), dtype=bool)
        conf = np.zeros((0,), dtype=np.float32)
        pred_cls = np.zeros((0,), dtype=np.int32)

    stats = ap_per_class(tp, conf, pred_cls, target_cls, plot=False)
    # returns: tp, fp, p, r, f1, ap, unique_classes, p_curve, r_curve, f1_curve, x, prec_values
    p, r, f1, ap, unique_classes = stats[2], stats[3], stats[4], stats[5], stats[6]
    unique_classes = np.asarray(unique_classes, dtype=int)

    # ap shape (nc, 10); column 0 is the first threshold (0.50 standard, or 0.30 relaxed)
    rows = []
    for i, cid in enumerate(unique_classes):
        rows.append(
            {
                "class_id": int(cid),
                "name": class_name(int(cid)),
                "images": len(images_per_cls[int(cid)]),
                "instances": inst_per_cls[int(cid)],
                "precision": float(p[i]) if np.isfinite(p[i]) else None,
                "recall": float(r[i]) if np.isfinite(r[i]) else None,
                "f1": float(f1[i]) if np.isfinite(f1[i]) else None,
                "map50": float(ap[i, 0]) if np.isfinite(ap[i, 0]) else None,
                "map50_95": float(ap[i].mean()) if np.isfinite(ap[i].mean()) else None,
                "ap_per_iou": [float(x) for x in ap[i].tolist()],
            }
        )
    rows.sort(key=lambda row: row["class_id"])
    map50 = float(np.mean([row["map50"] for row in rows if row["map50"] is not None]))
    map50_95 = float(np.mean([row["map50_95"] for row in rows if row["map50_95"] is not None]))
    precision = float(np.mean([row["precision"] for row in rows if row["precision"] is not None]))
    recall = float(np.mean([row["recall"] for row in rows if row["recall"] is not None]))
    return {
        "map50": map50,
        "map50_95": map50_95,
        "precision": precision,
        "recall": recall,
        "n_classes": len(rows),
        "iou_thresholds": [float(x) for x in thresholds],
        "per_class": rows,
    }


def mean_ap(rows: list[dict], names: list[str] | None = None, weights: dict[str, float] | None = None) -> dict:
    """Unweighted or weighted mean of per-class AP over a named class set."""
    by_name = {row["name"]: row for row in rows}
    used = []
    for name in (names or [row["name"] for row in rows]):
        row = by_name.get(name)
        if row is None or row.get("map50") is None:
            continue
        w = 1.0 if weights is None else float(weights.get(name, 0.0))
        if weights is not None and name not in weights:
            continue
        used.append((name, w, row["map50"], row["map50_95"]))
    if not used:
        return {"map50": None, "map50_95": None, "classes": [], "weights_used": {}, "n": 0}
    wsum = sum(w for _, w, _, _ in used)
    return {
        "map50": sum(w * a for _, w, a, _ in used) / wsum,
        "map50_95": sum(w * a for _, w, _, a in used) / wsum,
        "classes": [name for name, _, _, _ in used],
        "weights_used": {name: w for name, w, _, _ in used},
        "components": {
            name: {"weight": w, "map50": a50, "map50_95": a95} for name, w, a50, a95 in used
        },
        "n": len(used),
    }


def overlap_fraction(box_a: list[float], box_b: list[float]) -> float:
    """intersection(a,b) / area(a)."""
    x1 = max(box_a[0], box_b[0])
    y1 = max(box_a[1], box_b[1])
    x2 = min(box_a[2], box_b[2])
    y2 = min(box_a[3], box_b[3])
    inter = max(0.0, x2 - x1) * max(0.0, y2 - y1)
    area = max(0.0, box_a[2] - box_a[0]) * max(0.0, box_a[3] - box_a[1])
    if area <= 0:
        return 0.0
    return inter / area
