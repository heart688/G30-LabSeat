"""Three-path fused detection (same logic as the original ``detect_fused.py``).

Per frame:
  s960  yolo11s, full frame   -> persons + items
  l640  yolo11l, full frame   -> items only
  s960  yolo11s, crop around each desk zone (+40 px pad) -> items only
Items = backpack / handbag / suitcase / laptop / book. Everything is kept at conf >= 0.05; the
occupancy engine applies its own thresholds and merges all item classes and sources (it takes the best
item confidence inside the desk zone), so the three lists are simply concatenated here.
"""
from __future__ import annotations

import os
from pathlib import Path
from typing import List, Optional, Sequence, Tuple

from .yolo_detector import Detection, YOLODetector

WEIGHTS_DIR = Path(os.environ.get("LABSEAT_WEIGHTS", Path(__file__).resolve().parents[2] / "weights"))
ITEM_NAMES = frozenset({"backpack", "handbag", "suitcase", "laptop", "book"})
CROP_PAD = 40
MIN_CONF = 0.05


def _path(weights_dir: Path, name: str) -> str:
    p = weights_dir / name
    return str(p if p.is_file() else name)  # fall back to the Ultralytics auto-download


class FusedDetector:
    def __init__(self, weights_dir: Path | str = WEIGHTS_DIR, small: str = "yolo11s.pt", large: str = "yolo11l.pt",
                 device: Optional[str] = None) -> None:
        wd = Path(weights_dir)
        dev = device or "cpu"
        self.small = YOLODetector(_path(wd, small), dev)
        self.large = YOLODetector(_path(wd, large), dev)

    def detect(self, image, desk_boxes: Sequence[Tuple[float, float, float, float]] = (),
               conf: float = MIN_CONF) -> List[Detection]:
        out = list(self.small.predict(image, 960, conf))
        out += [d for d in self.large.predict(image, 640, conf) if d.label in ITEM_NAMES]
        h, w = image.shape[:2]
        for desk in desk_boxes:
            x1, y1 = max(0, int(desk[0]) - CROP_PAD), max(0, int(desk[1]) - CROP_PAD)
            x2, y2 = min(w, int(desk[2]) + CROP_PAD), min(h, int(desk[3]) + CROP_PAD)
            if x2 - x1 < 16 or y2 - y1 < 16:
                continue
            for d in self.small.predict(image[y1:y2, x1:x2], 960, conf):
                if d.label in ITEM_NAMES:
                    b = d.xyxy
                    out.append(Detection(d.label, d.conf, (b[0] + x1, b[1] + y1, b[2] + x1, b[3] + y1)))
        return out

    def detect_raw(self, image, imgsz: int = 640, conf: float = 0.25):
        """One yolo11s pass with ALL 80 COCO classes -> [(class_id, name, conf, xyxy)] (for the demo page)."""
        if self.small._model is None:
            from ultralytics import YOLO
            self.small._model = YOLO(self.small.weights)
        r = self.small._model.predict(image, imgsz=imgsz, conf=conf, device=self.small.device, verbose=False)[0]
        return [(int(c), str(r.names[int(c)]), float(s), tuple(float(v) for v in b))
                for c, s, b in zip(r.boxes.cls, r.boxes.conf, r.boxes.xyxy)]
