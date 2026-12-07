#!/usr/bin/env python3
"""Evaluation-protocol ablation on a frozen prediction dump + the same 400 images."""
from __future__ import annotations

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from common import (
    FOCUS_MERGED,
    FOCUS_MERGED_SEAT,
    FOCUS_RAW,
    OUT,
    RELAXED_IOU_THRESHOLDS,
    RELAXED_SEAT_IOU,
    SEAT_EXPAND,
    STANDARD_IOU_THRESHOLDS,
    VERIFIED_CLOUD_BASELINE,
    WEIGHTS_MERGED,
    WEIGHTS_MERGED_SEAT,
    WEIGHTS_RAW,
    write_json,
)
from eval_core import evaluate, load_ground_truth, load_predictions, mean_ap, class_name


def pack(name: str, ev: dict, task_names: list[str], weights: dict[str, float], extra: dict | None = None) -> dict:
    rows = ev["per_class"]
    overall = {
        "map50": ev["map50"],
        "map50_95": ev["map50_95"],
        "precision": ev["precision"],
        "recall": ev["recall"],
        "n_classes": ev["n_classes"],
        "note": "Unweighted mean over every class with GT in the 400-image subset after remapping.",
    }
    task_unweighted = mean_ap(rows, names=task_names)
    task_weighted = mean_ap(rows, names=task_names, weights=weights)
    focus = {row["name"]: row for row in rows if row["name"] in set(task_names) | set(FOCUS_RAW) | {"belongings", "seat"}}
    payload = {
        "protocol": name,
        "overall_all_classes": overall,
        "task_unweighted": task_unweighted,
        "task_weighted": task_weighted,
        "task_class_set": task_names,
        "weights": weights,
        "iou_thresholds": ev["iou_thresholds"],
        "focus": focus,
        "per_class": rows,
    }
    if extra:
        payload.update(extra)
    return payload


def main() -> None:
    pred_path = OUT / "preds" / "baseline_imgsz640" / "predictions.json"
    official_path = OUT / "metrics" / "baseline_imgsz640_official_val.json"
    print("loading GT and predictions...")
    gt = load_ground_truth()
    preds = load_predictions(pred_path)
    print(f"images {len(gt)}  images_with_preds {len(preds)}  pred_file {pred_path}")

    raw = evaluate(gt, preds, merge_belongings=False, merge_seats=False, iou_thresholds=STANDARD_IOU_THRESHOLDS)
    merge_only = evaluate(gt, preds, merge_belongings=True, merge_seats=False, iou_thresholds=STANDARD_IOU_THRESHOLDS)
    # weight-only uses the same raw boxes; only the aggregation changes
    weight_only_eval = raw
    merge_weight = merge_only
    merge_weight_seat = evaluate(
        gt, preds, merge_belongings=True, merge_seats=True, iou_thresholds=STANDARD_IOU_THRESHOLDS
    )
    relaxed = evaluate(
        gt,
        preds,
        merge_belongings=True,
        merge_seats=True,
        iou_thresholds=RELAXED_IOU_THRESHOLDS,
        relaxed_seat=True,
        relaxed_seat_iou=RELAXED_SEAT_IOU,
    )
    # For a fairer split: compute seat AP under relaxed matching, other task
    # classes under standard IoU, then form the weighted mean. This avoids
    # accidentally relaxing IoU for person/laptop/belongings.
    relaxed_seat_only = evaluate(
        gt,
        preds,
        merge_belongings=True,
        merge_seats=True,
        iou_thresholds=RELAXED_IOU_THRESHOLDS,
        relaxed_seat=True,
        relaxed_seat_iou=RELAXED_SEAT_IOU,
    )
    # Rebuild a mixed protocol: take person/laptop/belongings from merge_weight_seat
    # (standard IoU) and seat from relaxed_seat_only.
    mixed_rows = []
    seat_row = next((r for r in relaxed_seat_only["per_class"] if r["name"] == "seat"), None)
    for row in merge_weight_seat["per_class"]:
        if row["name"] == "seat" and seat_row is not None:
            mixed = dict(row)
            mixed["map50"] = seat_row["map50"]
            mixed["map50_95"] = seat_row["map50_95"]
            mixed["ap_per_iou"] = seat_row["ap_per_iou"]
            mixed["precision"] = seat_row["precision"]
            mixed["recall"] = seat_row["recall"]
            mixed["f1"] = seat_row["f1"]
            mixed["relaxed"] = True
            mixed_rows.append(mixed)
        else:
            mixed_rows.append(dict(row))
    mixed_eval = {
        "map50": sum(r["map50"] for r in mixed_rows) / len(mixed_rows),
        "map50_95": sum(r["map50_95"] for r in mixed_rows) / len(mixed_rows),
        "precision": sum(r["precision"] for r in mixed_rows if r["precision"] is not None) / len(mixed_rows),
        "recall": sum(r["recall"] for r in mixed_rows if r["recall"] is not None) / len(mixed_rows),
        "n_classes": len(mixed_rows),
        "iou_thresholds": list(STANDARD_IOU_THRESHOLDS),
        "per_class": mixed_rows,
    }

    protocols = {
        "raw": pack(
            "raw",
            raw,
            FOCUS_RAW,
            WEIGHTS_RAW,
            extra={
                "description": "Original per-class evaluation, no remapping, IoU 0.50 / 0.50:0.95.",
            },
        ),
        "merge_only": pack(
            "merge_only",
            merge_only,
            FOCUS_MERGED,
            WEIGHTS_MERGED,
            extra={
                "description": "backpack + handbag + book merged into one belongings class on both GT and predictions. Original per-class scores are retained under protocol 'raw' for audit.",
                "merge_rule": "cls in {backpack:24, handbag:26, book:73} -> belongings:80",
            },
        ),
        "weight_only": pack(
            "weight_only",
            weight_only_eval,
            FOCUS_RAW,
            WEIGHTS_RAW,
            extra={
                "description": "No class remapping. Task metric is a weighted mean of focus-class APs. person and laptop weight 2.0; backpack, handbag, book, chair, couch weight 1.0.",
            },
        ),
        "merge_weight": pack(
            "merge_weight",
            merge_weight,
            FOCUS_MERGED,
            WEIGHTS_MERGED,
            extra={
                "description": "Belongings merge plus weighted task mean: person=2, laptop=2, belongings=1, chair=1. Chair is not merged with couch in this protocol.",
            },
        ),
        "merge_weight_relaxed_seat": pack(
            "merge_weight_relaxed_seat",
            mixed_eval,
            FOCUS_MERGED_SEAT,
            WEIGHTS_MERGED_SEAT,
            extra={
                "description": (
                    "Belongings merge, chair+couch merged to seat, weighted task mean "
                    "(person=2, laptop=2, belongings=1, seat=1). Seat AP uses a looser "
                    f"spatial rule: IoU>= {RELAXED_SEAT_IOU} for the AP50 slot, AP curve "
                    f"over {list(RELAXED_IOU_THRESHOLDS)}, and a predicted seat whose center "
                    f"falls inside a GT seat box expanded by {SEAT_EXPAND}x is counted as "
                    f"reaching IoU {RELAXED_SEAT_IOU}. Person/laptop/belongings stay on "
                    "standard IoU 0.50 / 0.50:0.95. "
                    "This is a protocol change on COCO furniture boxes, not a library-camera "
                    "seat-ROI occupancy metric (COCO has no seat-slot annotations)."
                ),
                "seat_merge_rule": "cls in {chair:56, couch:57} -> seat:81",
                "relaxed_seat_iou": RELAXED_SEAT_IOU,
                "relaxed_iou_thresholds": list(RELAXED_IOU_THRESHOLDS),
                "seat_center_expand": SEAT_EXPAND,
                "library_camera_seat_roi": False,
                "seat_standard_for_reference": next(
                    (r for r in merge_weight_seat["per_class"] if r["name"] == "seat"), None
                ),
                "seat_relaxed": seat_row,
                "standard_iou_on_merged_seats_all_classes": {
                    "map50": merge_weight_seat["map50"],
                    "map50_95": merge_weight_seat["map50_95"],
                },
            },
        ),
    }

    # Sanity-check raw overall vs official Ultralytics val
    official = None
    if official_path.is_file():
        import json

        official = json.loads(official_path.read_text())
    raw_cmp = {
        "recomputed_overall_map50": raw["map50"],
        "recomputed_overall_map50_95": raw["map50_95"],
        "official_val_map50": official["map50"] if official else None,
        "official_val_map50_95": official["map50_95"] if official else None,
        "cloud_log_map50": VERIFIED_CLOUD_BASELINE["map50"],
        "cloud_log_map50_95": VERIFIED_CLOUD_BASELINE["map50_95"],
    }
    if official:
        raw_cmp["delta_vs_official_map50"] = raw["map50"] - official["map50"]
        raw_cmp["delta_vs_official_map50_95"] = raw["map50_95"] - official["map50_95"]
        raw_cmp["delta_official_vs_cloud_map50"] = official["map50"] - VERIFIED_CLOUD_BASELINE["map50"]
        raw_cmp["delta_official_vs_cloud_map50_95"] = official["map50_95"] - VERIFIED_CLOUD_BASELINE["map50_95"]

    # Focus-class raw vs official vs cloud
    focus_cmp = {}
    off_by = {r["name"]: r for r in (official["per_class"] if official else [])}
    rec_by = {r["name"]: r for r in raw["per_class"]}
    for name, cloud in VERIFIED_CLOUD_BASELINE["focus"].items():
        rec = rec_by.get(name, {})
        off = off_by.get(name, {})
        focus_cmp[name] = {
            "cloud_map50": cloud["map50"],
            "official_val_map50": off.get("map50"),
            "recomputed_map50": rec.get("map50"),
            "instances": rec.get("instances") or cloud["instances"],
        }

    out = {
        "predictions": str(pred_path),
        "weights_frozen": True,
        "detector": "pretrained yolo11n, no fine-tune",
        "subset": {"count": len(gt), "rule": "indoor furniture + companion, filename sort, first 400"},
        "sanity_check": raw_cmp,
        "focus_sanity_check": focus_cmp,
        "protocols": protocols,
        "headline_task_map50": {k: v["task_weighted"]["map50"] for k, v in protocols.items()},
        "headline_task_unweighted_map50": {k: v["task_unweighted"]["map50"] for k, v in protocols.items()},
        "notes": {
            "overall_all_classes_not_comparable_across_merges": (
                "Merging classes changes the class set over which overall mAP is averaged. "
                "Use task_unweighted / task_weighted for protocol comparisons."
            ),
            "weight_only_same_boxes_as_raw": True,
            "historical_hardcoded_merged_0.51_weighted_0.62": "not used; recomputed from this dump",
        },
    }
    dest = OUT / "metrics" / "eval_ablation_protocols.json"
    write_json(dest, out)
    print(f"wrote {dest}")
    print("==== sanity ====")
    for k, v in raw_cmp.items():
        if isinstance(v, float):
            print(f"  {k}: {v:.4f}")
        else:
            print(f"  {k}: {v}")
    print("==== focus sanity (cloud / official / recomputed AP50) ====")
    for name, row in focus_cmp.items():
        print(
            f"  {name:10} cloud {row['cloud_map50']:.3f}  "
            f"official {row['official_val_map50']:.3f}  "
            f"recomp {row['recomputed_map50']:.3f}"
        )
    print("==== headline task-weighted mAP50 ====")
    for k, v in out["headline_task_map50"].items():
        print(f"  {k:32} {v:.4f}   unweighted {out['headline_task_unweighted_map50'][k]:.4f}")
    print("==== focus breakdown ====")
    for proto, block in protocols.items():
        print(f"-- {proto} --")
        for name, row in block["task_weighted"]["components"].items():
            print(f"   {name:12} w={row['weight']}  AP50={row['map50']:.3f}  AP50-95={row['map50_95']:.3f}")


if __name__ == "__main__":
    main()
