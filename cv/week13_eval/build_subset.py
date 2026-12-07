#!/usr/bin/env python3
"""Build the same 400-image indoor COCO-val subset used in the weekly experiments.

Rule: keep images with (>=1 of chair / dining table / couch) AND
(>=1 of person / backpack / handbag / laptop / book); sort by filename; first 400.

This is a self-contained copy of that rule for the week-13 folder. It does not
modify the original yolo_eval sources.
"""
from __future__ import annotations

import argparse
import sys
from pathlib import Path

import yaml

sys.path.insert(0, str(Path(__file__).resolve().parent))
from common import (
    COCO_NAMES,
    DATA_ROOT,
    OUT,
    write_json,
)

FURNITURE_IDS = {56, 57, 60}
COMPANION_IDS = {0, 24, 26, 63, 73}
FILTER_NAMES = ["person", "backpack", "handbag", "laptop", "book", "chair", "couch", "dining table"]
IMAGE_EXTS = (".jpg", ".jpeg", ".png", ".JPG", ".JPEG", ".PNG")


def find_label_dir(data_root: Path) -> Path:
    for path in (data_root / "labels" / "val2017", data_root / "coco" / "labels" / "val2017"):
        if path.is_dir():
            return path
    raise SystemExit(f"missing YOLO labels under {data_root}")


def find_image_dir(data_root: Path) -> Path:
    for path in (data_root / "coco" / "images" / "val2017", data_root / "images" / "val2017"):
        if path.is_dir():
            return path
    raise SystemExit(f"missing val2017 images under {data_root}")


def parse_class_ids(label_path: Path) -> set[int]:
    ids: set[int] = set()
    text = label_path.read_text(encoding="utf-8").strip()
    if not text:
        return ids
    for line in text.splitlines():
        parts = line.split()
        if parts and parts[0].replace(".", "", 1).isdigit():
            ids.add(int(float(parts[0])))
    return ids


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--data-root", type=Path, default=DATA_ROOT)
    parser.add_argument("--out", type=Path, default=OUT)
    parser.add_argument("--limit", type=int, default=400)
    args = parser.parse_args()
    data_root = args.data_root.resolve()
    out_dir = args.out.resolve()
    label_dir = find_label_dir(data_root)
    image_dir = find_image_dir(data_root)
    subset_root = out_dir / "subset"
    image_out = subset_root / "images"
    label_out = subset_root / "labels"
    image_out.mkdir(parents=True, exist_ok=True)
    label_out.mkdir(parents=True, exist_ok=True)

    selected = []
    for label_path in sorted(label_dir.glob("*.txt"), key=lambda p: p.name):
        class_ids = parse_class_ids(label_path)
        if not (class_ids & FURNITURE_IDS) or not (class_ids & COMPANION_IDS):
            continue
        image_path = next((image_dir / f"{label_path.stem}{ext}" for ext in IMAGE_EXTS if (image_dir / f"{label_path.stem}{ext}").is_file()), None)
        if image_path is None:
            continue
        dst_im = image_out / image_path.name
        dst_lb = label_out / label_path.name
        if dst_im.exists() or dst_im.is_symlink():
            dst_im.unlink()
        if dst_lb.exists() or dst_lb.is_symlink():
            dst_lb.unlink()
        try:
            dst_im.symlink_to(image_path.resolve())
            dst_lb.symlink_to(label_path.resolve())
        except OSError:
            # Windows without symlink privilege: copy instead
            import shutil

            shutil.copy2(image_path, dst_im)
            shutil.copy2(label_path, dst_lb)
        focus = [COCO_NAMES[c] for c in sorted(class_ids) if 0 <= c < len(COCO_NAMES) and COCO_NAMES[c] in FILTER_NAMES]
        selected.append({"id": label_path.stem, "image": image_path.name, "focus_classes": focus, "class_ids": sorted(class_ids)})
        if len(selected) >= args.limit:
            break
    if not selected:
        raise SystemExit(f"filter matched 0 images under {image_dir}")

    manifest = {
        "data_root": str(data_root),
        "image_dir": str(image_dir),
        "label_dir": str(label_dir),
        "limit": args.limit,
        "count": len(selected),
        "filter": {
            "furniture_any": ["chair", "couch", "dining table"],
            "companion_any": ["person", "backpack", "handbag", "laptop", "book"],
            "rule": "keep an image when it has at least one furniture class and at least one companion class",
            "order": "filename ascending, then the first `limit` matches",
        },
        "images": selected,
    }
    write_json(out_dir / "subset_manifest.json", manifest)
    (out_dir / "subset_ids.txt").write_text("\n".join(r["id"] for r in selected) + "\n", encoding="utf-8")
    yaml_path = out_dir / "subset.yaml"
    yaml_path.write_text(
        yaml.safe_dump({"path": str(subset_root), "train": "images", "val": "images", "names": list(COCO_NAMES)}, sort_keys=False),
        encoding="utf-8",
    )
    print(f"subset images: {len(selected)}")
    print(f"yaml: {yaml_path}")
    print(f"ids: {out_dir / 'subset_ids.txt'}")


if __name__ == "__main__":
    main()
