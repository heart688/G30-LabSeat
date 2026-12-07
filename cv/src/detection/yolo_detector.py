"""Person / bag detector wrapper around Ultralytics YOLO (pretrained COCO weights)."""

from __future__ import annotations

from dataclasses import dataclass
from typing import List, Tuple

BBox = Tuple[float, float, float, float]


@dataclass
class Detection:
    label: str
    conf: float
    xyxy: BBox


class YOLODetector:
    def __init__(self, weights: str | None = None, device: str = "cpu") -> None:
        self.weights = weights
        self.device = device

        self._model = None

    # COCO ids we care about: person, backpack, handbag, suitcase, laptop, book
    CLASSES = {0: "person", 24: "backpack", 26: "handbag", 28: "suitcase", 63: "laptop", 73: "book"}

    def predict(self, image, imgsz: int = 640, conf: float = 0.10) -> List[Detection]:
        if self._model is None:
            from ultralytics import YOLO  # lazy: keep import cost out of unit tests

            self._model = YOLO(self.weights or "yolo11s.pt")
        r = self._model.predict(image, imgsz=imgsz, conf=conf, classes=list(self.CLASSES),
                                device=self.device, verbose=False)[0]
        return [Detection(self.CLASSES[int(c)], float(s), tuple(float(v) for v in b))
                for c, s, b in zip(r.boxes.cls, r.boxes.conf, r.boxes.xyxy)]
