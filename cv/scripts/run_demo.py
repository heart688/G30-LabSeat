#!/usr/bin/env python3
"""Run the occupancy engine over a video: per-frame detection -> state log CSV -> overlay video.

    python scripts/run_demo.py --video clip.avi --config configs/seats.example.json \
        --out-dir demo_out --fps 10 [--profile demo|production]

Outputs in --out-dir:  states.csv (one row per processed frame and seat),
events.csv (state changes only), overlay.mp4 (boxes, ROIs and the state banner).
Video files are NOT included in this repo; any fixed-camera clip works (for example the
public ABODA abandoned-object videos, see README).
"""
from __future__ import annotations

import argparse
import csv
import sys
from dataclasses import replace
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

import cv2  # noqa: E402

from src.api.service import LabSeatCV  # noqa: E402
from src.occupancy.config import PROFILES, load_seats_config  # noqa: E402

COLORS = {"VACANT": (160, 160, 160), "OCCUPIED": (60, 180, 75), "AWAY": (0, 165, 255),
          "SEAT_HOGGING": (50, 50, 230)}


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--video", required=True)
    ap.add_argument("--config", default=str(ROOT / "configs" / "seats.example.json"))
    ap.add_argument("--out-dir", default=str(ROOT / "demo_out"))
    ap.add_argument("--fps", type=float, default=10.0, help="processing rate (frames per second of video time); 10 = every 3rd frame of a 30 fps clip")
    ap.add_argument("--profile", choices=sorted(PROFILES), help="override the config profile")
    ap.add_argument("--max-seconds", type=float, default=0)
    ap.add_argument("--no-overlay", action="store_true")
    args = ap.parse_args()

    sc = load_seats_config(args.config)
    if args.profile:
        sc.profile, sc.state_config = args.profile, replace(PROFILES[args.profile])
    cv = LabSeatCV(sc)
    cap = cv2.VideoCapture(args.video)
    if not cap.isOpened():
        sys.exit(f"cannot open video: {args.video}")
    src_fps = cap.get(cv2.CAP_PROP_FPS) or 25.0
    step = max(1, round(src_fps / args.fps))
    out = Path(args.out_dir)
    out.mkdir(parents=True, exist_ok=True)
    f_states = open(out / "states.csv", "w", newline="")
    f_events = open(out / "events.csv", "w", newline="")
    w_states, w_events = csv.writer(f_states), csv.writer(f_events)
    w_states.writerow(["t_s", "seat_id", "state", "person_present", "person_conf", "items_static", "items_seen", "away_s"])
    w_events.writerow(["t_s", "seat_id", "state"])
    writer = None
    idx = 0
    while True:
        ok, frame = cap.read()
        if not ok:
            break
        if idx % step == 0:
            t = idx / src_fps
            if args.max_seconds and t > args.max_seconds:
                break
            res = cv.update(frame, t=t)
            for s in res["seats"]:
                w_states.writerow([f"{t:.2f}", s["seat_id"], s["state"], int(s["person"]["present"]),
                                   s["person"]["conf"], s["items"]["static"], s["items"]["seen"], s["away_s"]])
                if s["changed"]:
                    w_events.writerow([f"{t:.2f}", s["seat_id"], s["state"]])
                    print(f"[{t:7.2f}s] {s['seat_id']} -> {s['state']}")
            if not args.no_overlay:
                vis = frame.copy()
                h, w = vis.shape[:2]
                for roi, s in zip(sc.scaled_rois(w, h), res["seats"]):
                    col = COLORS[s["state"]]
                    cv2.rectangle(vis, tuple(map(int, roi.seat[:2])), tuple(map(int, roi.seat[2:])), col, 2)
                    cv2.rectangle(vis, tuple(map(int, roi.desk[:2])), tuple(map(int, roi.desk[2:])), col, 1)
                    cv2.putText(vis, f"{s['seat_id']}: {s['state']}", (int(roi.seat[0]), max(20, int(roi.seat[1]) - 8)),
                                cv2.FONT_HERSHEY_SIMPLEX, 0.7, col, 2, cv2.LINE_AA)
                for d in res.get("detections", []):
                    if d["label"] == "person" and d["confidence"] < sc.state_config.person_min_conf:
                        continue
                    if d["label"] != "person" and d["confidence"] < sc.state_config.item_min_conf:
                        continue
                    x1, y1, x2, y2 = map(int, d["xyxy"])
                    cv2.rectangle(vis, (x1, y1), (x2, y2), (255, 200, 0) if d["label"] == "person" else (255, 0, 200), 1)
                    cv2.putText(vis, f"{d['label']} {d['confidence']:.2f}", (x1, max(12, y1 - 3)),
                                cv2.FONT_HERSHEY_SIMPLEX, 0.45, (255, 255, 255), 1, cv2.LINE_AA)
                cv2.putText(vis, f"t={t:6.1f}s  profile={res['profile']} (hogging after {res['hogging_after_s']:.0f}s)",
                            (10, h - 12), cv2.FONT_HERSHEY_SIMPLEX, 0.55, (255, 255, 255), 1, cv2.LINE_AA)
                if writer is None:
                    writer = cv2.VideoWriter(str(out / "overlay.mp4"), cv2.VideoWriter_fourcc(*"mp4v"),
                                             args.fps, (w, h))
                writer.write(vis)
        idx += 1
    cap.release()
    if writer:
        writer.release()
    f_states.close()
    f_events.close()
    print("done ->", out)


if __name__ == "__main__":
    main()
