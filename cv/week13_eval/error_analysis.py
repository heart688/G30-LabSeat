#!/usr/bin/env python3
"""Small-object, occlusion-proxy, and bag-class confusion analysis on the 400-set."""
from __future__ import annotations

import json
import sys
from collections import defaultdict
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent))
from common import (
    AREA_MEDIUM,
    AREA_SMALL,
    BACKPACK_ID,
    BELONGING_SOURCE_IDS,
    BOOK_ID,
    CONF_VIS,
    HANDBAG_ID,
    IOU_MATCH,
    OCCLUDE_FRAC,
    OUT,
    PERSON_ID,
    write_json,
)
from eval_core import (
    evaluate,
    load_ground_truth,
    load_predictions,
    overlap_fraction,
    _iou_matrix,
    class_name,
)


BAG_IDS = list(BELONGING_SOURCE_IDS)
BAG_NAMES = [class_name(i) for i in BAG_IDS]


def size_bin(area: float) -> str:
    if area < AREA_SMALL:
        return "small"
    if area < AREA_MEDIUM:
        return "medium"
    return "large"


def occlusion_flags(labels: list[dict]) -> list[dict]:
    flags = []
    for i, lab in enumerate(labels):
        max_any = 0.0
        max_person = 0.0
        for j, other in enumerate(labels):
            if i == j:
                continue
            frac = overlap_fraction(lab["xyxy"], other["xyxy"])
            max_any = max(max_any, frac)
            if other["cls"] == PERSON_ID:
                max_person = max(max_person, frac)
        flags.append(
            {
                "occluded_any": max_any >= OCCLUDE_FRAC,
                "occluded_by_person": max_person >= OCCLUDE_FRAC,
                "max_overlap_any": max_any,
                "max_overlap_person": max_person,
            }
        )
    return flags


def recall_at(gt, preds, class_ids, keep_fn, conf_thr=CONF_VIS, iou_thr=IOU_MATCH) -> dict:
    """Instance recall at a fixed conf/IoU, restricted by keep_fn(stem, gt_index, lab)."""
    tp = 0
    n = 0
    missed = []
    for stem, rec in gt.items():
        idx = [i for i, lab in enumerate(rec["labels"]) if keep_fn(stem, i, lab)]
        n += len(idx)
        if not idx:
            continue
        gt_boxes = np.asarray([rec["labels"][i]["xyxy"] for i in idx], dtype=np.float32).reshape(-1, 4)
        gt_cls = np.asarray([rec["labels"][i]["cls"] for i in idx], dtype=np.int32)
        dets = [d for d in preds.get(stem, []) if d["conf"] >= conf_thr and d["cls"] in set(class_ids)]
        if not dets:
            for i in idx:
                missed.append(_miss_rec(stem, rec, i))
            continue
        pred_boxes = np.asarray([d["xyxy"] for d in dets], dtype=np.float32)
        pred_cls = np.asarray([d["cls"] for d in dets], dtype=np.int32)
        iou = _iou_matrix(gt_boxes, pred_boxes)
        used = np.zeros(len(dets), dtype=bool)
        hit = np.zeros(len(idx), dtype=bool)
        # greedy by IoU, class-aware
        for gi in range(len(idx)):
            best_j, best = -1, iou_thr
            for j in range(len(dets)):
                if used[j] or pred_cls[j] != gt_cls[gi]:
                    continue
                if iou[gi, j] >= best:
                    best = iou[gi, j]
                    best_j = j
            if best_j >= 0:
                used[best_j] = True
                hit[gi] = True
        tp += int(hit.sum())
        for k, i in enumerate(idx):
            if not hit[k]:
                missed.append(_miss_rec(stem, rec, i))
    return {
        "instances": n,
        "tp": tp,
        "fn": n - tp,
        "recall": (tp / n) if n else None,
        "conf": conf_thr,
        "iou": iou_thr,
        "missed": missed,
    }


def _miss_rec(stem, rec, i):
    lab = rec["labels"][i]
    return {
        "stem": stem,
        "file_name": rec["file_name"],
        "cls": lab["cls"],
        "name": class_name(lab["cls"]),
        "area": lab["area"],
        "size_bin": size_bin(lab["area"]),
        "xyxy": lab["xyxy"],
    }


def confusion(gt, preds, class_ids, conf_thr=CONF_VIS, iou_thr=IOU_MATCH) -> dict:
    """Match at IoU>=thr, conf>=thr. Extra pred classes collapse to 'other'; unmatched GT is 'background'."""
    names = [class_name(i) for i in class_ids] + ["other", "background"]
    name_index = {n: i for i, n in enumerate(names)}
    mat = np.zeros((len(class_ids) + 1, len(names)), dtype=int)  # rows: gt bags + 'none'(FP), cols: pred
    # We'll report a square-ish matrix: rows = backpack,handbag,book, (FP row)
    # cols = backpack,handbag,book,other,background(FN)
    fn = defaultdict(int)
    fp = defaultdict(int)
    pairs = []
    for stem, rec in gt.items():
        g_idx = [i for i, lab in enumerate(rec["labels"]) if lab["cls"] in class_ids]
        g_boxes = np.asarray([rec["labels"][i]["xyxy"] for i in g_idx], dtype=np.float32).reshape(-1, 4) if g_idx else np.zeros((0, 4), np.float32)
        g_cls = [rec["labels"][i]["cls"] for i in g_idx]
        dets = [d for d in preds.get(stem, []) if d["conf"] >= conf_thr]
        if not dets:
            for cid in g_cls:
                mat[class_ids.index(cid), name_index["background"]] += 1
                fn[class_name(cid)] += 1
            continue
        p_boxes = np.asarray([d["xyxy"] for d in dets], dtype=np.float32)
        p_cls = [d["cls"] for d in dets]
        iou = _iou_matrix(g_boxes, p_boxes) if len(g_boxes) else np.zeros((0, len(dets)))
        used_p = np.zeros(len(dets), dtype=bool)
        used_g = np.zeros(len(g_idx), dtype=bool)
        # greedy global by IoU
        candidates = []
        for gi in range(len(g_idx)):
            for pj in range(len(dets)):
                if iou[gi, pj] >= iou_thr:
                    candidates.append((iou[gi, pj], gi, pj))
        candidates.sort(reverse=True)
        for _, gi, pj in candidates:
            if used_g[gi] or used_p[pj]:
                continue
            used_g[gi] = True
            used_p[pj] = True
            gc, pc = g_cls[gi], p_cls[pj]
            gname, pname = class_name(gc), class_name(pc) if pc in class_ids else "other"
            mat[class_ids.index(gc), name_index[pname]] += 1
            if gc != pc:
                pairs.append(
                    {
                        "stem": stem,
                        "file_name": rec["file_name"],
                        "gt": gname,
                        "pred": pname,
                        "pred_cls": int(pc),
                        "conf": float(dets[pj]["conf"]),
                        "iou": float(iou[gi, pj]),
                        "gt_xyxy": rec["labels"][g_idx[gi]]["xyxy"],
                        "pred_xyxy": dets[pj]["xyxy"],
                        "gt_area": rec["labels"][g_idx[gi]]["area"],
                    }
                )
        for gi, cid in enumerate(g_cls):
            if not used_g[gi]:
                mat[class_ids.index(cid), name_index["background"]] += 1
                fn[class_name(cid)] += 1
        for pj, cid in enumerate(p_cls):
            if used_p[pj]:
                continue
            if cid in class_ids:
                # false positive of a bag class: row 'none' is not in mat rows; count in fp
                fp[class_name(cid)] += 1
            # ignore FPs of non-bag classes for this bag confusion table
    # encode matrix with labels
    rows = BAG_NAMES
    cols = names
    return {
        "rows": rows,
        "cols": cols,
        "matrix": mat.tolist(),
        "fn": dict(fn),
        "fp_bag": dict(fp),
        "confusions": pairs,
        "conf": conf_thr,
        "iou": iou_thr,
        "n_confused": len(pairs),
    }


def ap_for_subset(gt, preds, class_ids, keep_fn) -> dict:
    keep = {}
    for stem, rec in gt.items():
        keep[stem] = [keep_fn(stem, i, lab) for i, lab in enumerate(rec["labels"])]
    ev = evaluate(gt, preds, gt_keep=keep)
    focus = [r for r in ev["per_class"] if r["class_id"] in class_ids]
    return {
        "n_classes_eval": ev["n_classes"],
        "focus": {r["name"]: r for r in focus},
        "instances_by_class": {r["name"]: r["instances"] for r in focus},
    }


def main() -> None:
    pred_path = OUT / "preds" / "baseline_imgsz640" / "predictions.json"
    gt = load_ground_truth()
    preds = load_predictions(pred_path)

    # attach occlusion + size to every belonging GT
    occ_index = {}
    size_counts = defaultdict(lambda: defaultdict(int))
    occ_counts = defaultdict(lambda: defaultdict(int))
    total_bags = 0
    for stem, rec in gt.items():
        flags = occlusion_flags(rec["labels"])
        occ_index[stem] = flags
        rec["occ"] = flags
        for i, lab in enumerate(rec["labels"]):
            if lab["cls"] not in BELONGING_SOURCE_IDS:
                continue
            total_bags += 1
            sb = size_bin(lab["area"])
            size_counts[class_name(lab["cls"])][sb] += 1
            size_counts["belongings"][sb] += 1
            occ_counts[class_name(lab["cls"])]["occluded_any" if flags[i]["occluded_any"] else "visible"] += 1
            occ_counts[class_name(lab["cls"])]["occluded_by_person" if flags[i]["occluded_by_person"] else "not_by_person"] += 1
            occ_counts["belongings"]["occluded_any" if flags[i]["occluded_any"] else "visible"] += 1
            occ_counts["belongings"]["occluded_by_person" if flags[i]["occluded_by_person"] else "not_by_person"] += 1

    # recall and AP by size / occlusion, per bag class and pooled belongings (class-exact match)
    size_recall = {}
    size_ap = {}
    for sb in ("small", "medium", "large"):
        size_recall[sb] = {}
        size_ap[sb] = {}
        for cid in BAG_IDS:
            name = class_name(cid)
            size_recall[sb][name] = recall_at(
                gt, preds, [cid], lambda stem, i, lab, sb=sb, cid=cid: lab["cls"] == cid and size_bin(lab["area"]) == sb
            )
            # drop missed lists from the AP-adjacent compact table? keep short later
        size_recall[sb]["belongings_exact_class"] = {
            "note": "pooled instances, still requiring the exact bag subclass",
            **{k: v for k, v in recall_at(
                gt, preds, BAG_IDS, lambda stem, i, lab, sb=sb: lab["cls"] in BELONGING_SOURCE_IDS and size_bin(lab["area"]) == sb
            ).items() if k != "missed"},
        }
        size_ap[sb] = ap_for_subset(
            gt, preds, BAG_IDS, lambda stem, i, lab, sb=sb: lab["cls"] in BELONGING_SOURCE_IDS and size_bin(lab["area"]) == sb
        )

    occ_recall = {}
    occ_ap = {}
    for key, pred in (
        ("occluded_any", lambda flags, i: flags[i]["occluded_any"]),
        ("visible", lambda flags, i: not flags[i]["occluded_any"]),
        ("occluded_by_person", lambda flags, i: flags[i]["occluded_by_person"]),
        ("not_occluded_by_person", lambda flags, i: not flags[i]["occluded_by_person"]),
    ):
        occ_recall[key] = {}
        for cid in BAG_IDS:
            name = class_name(cid)
            compact = recall_at(
                gt,
                preds,
                [cid],
                lambda stem, i, lab, cid=cid, pred=pred: lab["cls"] == cid and pred(occ_index[stem], i),
            )
            occ_recall[key][name] = {k: v for k, v in compact.items() if k != "missed"}
        pooled = recall_at(
            gt,
            preds,
            BAG_IDS,
            lambda stem, i, lab, pred=pred: lab["cls"] in BELONGING_SOURCE_IDS and pred(occ_index[stem], i),
        )
        occ_recall[key]["belongings_exact_class"] = {k: v for k, v in pooled.items() if k != "missed"}
        occ_ap[key] = ap_for_subset(
            gt,
            preds,
            BAG_IDS,
            lambda stem, i, lab, pred=pred: lab["cls"] in BELONGING_SOURCE_IDS and pred(occ_index[stem], i),
        )

    confmat = confusion(gt, preds, BAG_IDS)

    # Collect qualitative candidates (diverse stems)
    small_misses = []
    for sb in ("small", "medium"):
        for cid in BAG_IDS:
            small_misses.extend(size_recall[sb][class_name(cid)]["missed"])
    # unique stems, prefer small, diverse classes
    small_misses.sort(key=lambda r: r["area"])

    occ_misses = recall_at(
        gt,
        preds,
        BAG_IDS,
        lambda stem, i, lab: lab["cls"] in BELONGING_SOURCE_IDS and occ_index[stem][i]["occluded_any"],
    )["missed"]

    # strip bulky missed lists from size_recall before saving full tables
    size_recall_compact = {}
    size_missed_index = []
    for sb, block in size_recall.items():
        size_recall_compact[sb] = {}
        for name, rec in block.items():
            if name == "belongings_exact_class":
                size_recall_compact[sb][name] = rec
                continue
            size_missed_index.extend(rec["missed"])
            size_recall_compact[sb][name] = {k: v for k, v in rec.items() if k != "missed"}

    out = {
        "definitions": {
            "size_bins_px2": {"small": f"area < {AREA_SMALL}", "medium": f"{AREA_SMALL} <= area < {AREA_MEDIUM}", "large": f"area >= {AREA_MEDIUM}"},
            "occlusion_proxy": (
                f"A GT box is occluded if another GT box overlaps it by >= {OCCLUDE_FRAC} of its own area. "
                "COCO instances_val2017 has no occlusion attribute, so this is a box-overlap proxy, not a labeled occlusion flag."
            ),
            "occlusion_by_person": "Same proxy, but the overlapping box must be class person.",
            "recall_operating_point": {"conf": CONF_VIS, "iou": IOU_MATCH},
            "confusion_operating_point": {"conf": CONF_VIS, "iou": IOU_MATCH},
            "ap_note": "Stratum AP uses the same Ultralytics-style evaluator, counting only GT boxes in the stratum (other GTs ignored).",
        },
        "counts": {
            "belongings_instances": total_bags,
            "size": {k: dict(v) for k, v in size_counts.items()},
            "occlusion": {k: dict(v) for k, v in occ_counts.items()},
        },
        "recall_by_size": size_recall_compact,
        "ap_by_size": size_ap,
        "recall_by_occlusion": occ_recall,
        "ap_by_occlusion": occ_ap,
        "confusion": {
            "rows": confmat["rows"],
            "cols": confmat["cols"],
            "matrix": confmat["matrix"],
            "fn": confmat["fn"],
            "fp_bag": confmat["fp_bag"],
            "n_confused": confmat["n_confused"],
            "conf": confmat["conf"],
            "iou": confmat["iou"],
        },
        "qualitative_candidates": {
            "small_or_medium_misses": small_misses[:80],
            "occlusion_misses": occ_misses[:80],
            "bag_confusions": confmat["confusions"][:80],
        },
    }
    dest = OUT / "metrics" / "error_analysis.json"
    write_json(dest, out)
    print(f"wrote {dest}")
    print("==== size counts (belongings) ====")
    print(out["counts"]["size"])
    print("==== occlusion counts (belongings) ====")
    print(out["counts"]["occlusion"]["belongings"])
    print("==== recall by size (exact class, conf=0.25 IoU=0.5) ====")
    for sb, block in size_recall_compact.items():
        print(f"  {sb}:")
        for name, rec in block.items():
            print(f"    {name:24} n={rec['instances'] if 'instances' in rec else rec.get('instances')}  rec={rec.get('recall')}")
    print("==== recall by occlusion (pooled bags) ====")
    for key, block in occ_recall.items():
        rec = block["belongings_exact_class"]
        print(f"  {key:24} n={rec['instances']} tp={rec['tp']} rec={rec['recall']}")
    print("==== confusion ====")
    print("cols", confmat["cols"])
    for rname, row in zip(confmat["rows"], confmat["matrix"]):
        print(f"  gt {rname:10} {row}")
    print("fn", confmat["fn"], "fp_bag", confmat["fp_bag"], "confused", confmat["n_confused"])


if __name__ == "__main__":
    main()
