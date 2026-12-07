#!/usr/bin/env python3
"""Run official Ultralytics val on the 400-image subset and dump predictions.json.

Default: pretrained yolo11n, imgsz=640, no tiling (baseline).
Pass --tile 320 for SAHI-style test-time improvement (tile size in source pixels,
each tile is letterboxed to --imgsz).
"""
from __future__ import annotations

import argparse
import json
import shutil
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from common import OUT, WEIGHTS, write_json, num, COCO_NAMES, VERIFIED_CLOUD_BASELINE


def per_class_from_metrics(metrics) -> list[dict]:
    rows = []
    if hasattr(metrics, "summary"):
        for row in metrics.summary(decimals=6):
            name = str(row["Class"])
            class_id = COCO_NAMES.index(name) if name in COCO_NAMES else None
            rows.append(
                {
                    "class_id": class_id,
                    "name": name,
                    "images": int(row["Images"]) if row.get("Images") is not None else None,
                    "instances": int(row["Instances"]) if row.get("Instances") is not None else None,
                    "precision": num(row.get("Box-P")),
                    "recall": num(row.get("Box-R")),
                    "f1": num(row.get("Box-F1")),
                    "map50": num(row.get("mAP50")),
                    "map75": num(row.get("mAP75")),
                    "map50_95": num(row.get("mAP50-95")),
                }
            )
    else:
        box = metrics.box
        class_ids = [int(c) for c in list(box.ap_class_index)]
        for i, class_id in enumerate(class_ids):
            name = COCO_NAMES[class_id] if 0 <= class_id < len(COCO_NAMES) else str(class_id)
            rows.append(
                {
                    "class_id": class_id,
                    "name": name,
                    "images": int(metrics.nt_per_image[class_id]) if metrics.nt_per_image is not None else None,
                    "instances": int(metrics.nt_per_class[class_id]) if metrics.nt_per_class is not None else None,
                    "precision": num(box.p[i]),
                    "recall": num(box.r[i]),
                    "f1": num(box.f1[i]) if len(box.f1) > i else None,
                    "map50": num(box.ap50[i]),
                    "map75": None,
                    "map50_95": num(box.ap[i]),
                }
            )
    rows.sort(key=lambda r: r["class_id"] if r["class_id"] is not None else 10**9)
    return rows


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--name", required=True, help="run name, e.g. baseline_imgsz640 or tiled320")
    parser.add_argument("--weights", type=Path, default=WEIGHTS)
    parser.add_argument("--data", type=Path, default=OUT / "subset.yaml")
    parser.add_argument("--imgsz", type=int, default=640)
    parser.add_argument("--batch", type=int, default=2)
    parser.add_argument("--device", default="cpu")
    parser.add_argument("--workers", type=int, default=0)
    parser.add_argument("--tile", default="false", help="false, true, or tile size in source pixels (e.g. 320)")
    parser.add_argument("--tile-overlap", type=float, default=0.2)
    args = parser.parse_args()

    tile: bool | int
    raw = str(args.tile).strip().lower()
    if raw in {"false", "0", "no", "off"}:
        tile = False
    elif raw in {"true", "1", "yes", "on"}:
        tile = True
    else:
        tile = int(raw)

    import ultralytics
    from ultralytics import YOLO

    run_dir = OUT / "ultralytics" / args.name
    run_dir.mkdir(parents=True, exist_ok=True)
    pred_dir = OUT / "preds" / args.name
    pred_dir.mkdir(parents=True, exist_ok=True)

    print(f"weights: {args.weights}")
    print(f"ultralytics: {ultralytics.__version__}")
    print(f"tile={tile} overlap={args.tile_overlap} imgsz={args.imgsz} batch={args.batch} device={args.device}")
    t0 = time.time()
    model = YOLO(str(args.weights))
    val_kwargs = dict(
        data=str(args.data),
        imgsz=args.imgsz,
        device=args.device,
        batch=args.batch,
        workers=args.workers,
        plots=False,
        verbose=True,
        split="val",
        project=str(OUT / "ultralytics"),
        name=args.name,
        exist_ok=True,
        save_json=True,
        conf=0.001,
        iou=0.7,
        max_det=300,
    )
    # tile args are official in ultralytics>=8.4.x
    val_kwargs["tile"] = tile
    val_kwargs["tile_overlap"] = args.tile_overlap
    metrics = model.val(**val_kwargs)
    elapsed = time.time() - t0

    box = metrics.box
    rows = per_class_from_metrics(metrics)
    payload = {
        "name": args.name,
        "kind": "official_ultralytics_val",
        "trained": False,
        "test_time_only": bool(tile),
        "weights": str(args.weights),
        "ultralytics_version": ultralytics.__version__,
        "imgsz": args.imgsz,
        "device": args.device,
        "batch": args.batch,
        "workers": args.workers,
        "conf": 0.001,
        "nms_iou": 0.7,
        "max_det": 300,
        "tile": tile,
        "tile_overlap": args.tile_overlap,
        "elapsed_sec": round(elapsed, 1),
        "precision": num(box.mp),
        "recall": num(box.mr),
        "map50": num(box.map50),
        "map50_95": num(box.map),
        "results_dict": {k: num(v) for k, v in metrics.results_dict.items()},
        "speed_ms_per_image": {k: num(v) for k, v in dict(metrics.speed).items()},
        "per_class": rows,
        "cloud_baseline_reference": VERIFIED_CLOUD_BASELINE,
    }
    metrics_path = OUT / "metrics" / f"{args.name}_official_val.json"
    write_json(metrics_path, payload)
    print(f"official metrics: {metrics_path}")
    print(
        f"mAP50 {payload['map50']:.4f}  mAP50-95 {payload['map50_95']:.4f}  "
        f"P {payload['precision']:.4f}  R {payload['recall']:.4f}  time {elapsed:.1f}s"
    )

    # Copy predictions.json next to our dumps (Ultralytics writes it under save_dir)
    src_pred = Path(metrics.save_dir) / "predictions.json" if hasattr(metrics, "save_dir") else None
    if src_pred is None or not src_pred.is_file():
        # fallback: search the run directory
        candidates = list((OUT / "ultralytics" / args.name).rglob("predictions.json"))
        src_pred = candidates[0] if candidates else None
    if src_pred and src_pred.is_file():
        dest = pred_dir / "predictions.json"
        shutil.copy2(src_pred, dest)
        print(f"copied predictions: {dest} ({dest.stat().st_size} bytes)")
    else:
        print("WARNING: predictions.json was not found; protocol eval will need a predict dump")

    # Also dump a compact focus table for quick reading
    focus_names = ["person", "backpack", "handbag", "laptop", "book", "chair", "couch"]
    by_name = {r["name"]: r for r in rows}
    print("---- focus ----")
    for name in focus_names:
        r = by_name.get(name)
        if not r:
            print(f"{name:12} MISSING")
            continue
        print(
            f"{name:12} P {r['precision']:.3f} R {r['recall']:.3f} "
            f"mAP50 {r['map50']:.3f} mAP50-95 {r['map50_95']:.3f} "
            f"img {r['images']} inst {r['instances']}"
        )


if __name__ == "__main__":
    main()
