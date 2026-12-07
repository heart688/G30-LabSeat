#!/usr/bin/env python3
"""Smoke test of the Python API with a real image: python scripts/smoke_test.py [image.jpg]"""
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

import numpy as np  # noqa: E402

from src.api.service import LabSeatCV  # noqa: E402


def main() -> None:
    img = sys.argv[1] if len(sys.argv) > 1 else None
    cv = LabSeatCV.from_config(ROOT / "configs" / "seats.example.json")
    if img is None:  # blank frame: nothing to detect, all seats VACANT
        img = np.zeros((720, 1280, 3), np.uint8)
    print("detect(fast):", json.dumps(cv.detect(img)["detections"][:3]))
    for i in range(3):
        res = cv.update(img, t=i * 0.5)
    print(json.dumps(res, indent=1)[:1500])


if __name__ == "__main__":
    main()
