#!/usr/bin/env python3
"""Download the official Ultralytics YOLO11 weights into ./weights (skips existing files)."""
import shutil
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
WEIGHTS = ROOT / "weights"
NAMES = sys.argv[1:] or ["yolo11s.pt", "yolo11l.pt"]


def main() -> None:
    from ultralytics.utils.downloads import attempt_download_asset
    WEIGHTS.mkdir(exist_ok=True)
    for name in NAMES:
        dest = WEIGHTS / name
        if dest.is_file():
            print("exists:", dest)
            continue
        got = Path(attempt_download_asset(name))  # downloads to cwd or settings dir
        if got.resolve() != dest.resolve():
            shutil.move(str(got), dest)
        print("downloaded:", dest, dest.stat().st_size, "bytes")


if __name__ == "__main__":
    main()
