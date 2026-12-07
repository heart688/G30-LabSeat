"""Inspect a recorded image or send observations from a fixed local camera."""
from __future__ import annotations

import argparse
from contextlib import redirect_stdout
from datetime import datetime, timezone
import json
import os
from pathlib import Path
import re
import sys
import time

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from src.api.booking_bridge import ObservationGate, origin_url, post_event, sensor_event


def inspect_image(args: argparse.Namespace) -> None:
    from src.api.service import LabSeatCV
    from src.detection.fused_detector import FusedDetector

    service = LabSeatCV.from_config(args.config, FusedDetector(device=args.device))
    with redirect_stdout(sys.stderr):
        result = service.detect(args.image, fast=args.mode == "fast")
    print(json.dumps({"source": "recorded-image", **result}, indent=2))


def obscured_seats(gray, rois) -> set[str]:
    """Identify dark or flat chair/desk regions while leaving other seats observable."""
    from math import ceil, floor

    obscured = set()
    for roi in rois:
        for x1, y1, x2, y2 in (roi.seat, roi.desk):
            crop = gray[floor(y1):ceil(y2), floor(x1):ceil(x2)]
            if crop.size == 0 or crop.mean() < 15 or crop.std() < 5:
                obscured.add(roi.name)
                break
    return obscured


def run_camera(args: argparse.Namespace) -> None:
    import cv2

    from src.api.service import LabSeatCV
    from src.detection.fused_detector import FusedDetector
    from src.occupancy.seat_state import SeatStateMachine

    detector = FusedDetector(device=args.device)
    service = LabSeatCV.from_config(args.config, detector)
    config = service.seats_config
    source = config.camera_id
    if not re.fullmatch(r"[A-Za-z0-9._-]{1,80}", source):
        raise ValueError("camera_id must use only letters, digits, underscores, dots or hyphens")
    endpoint = origin_url(args.api_base) + "/api/detections" if args.api_base else None
    key = os.environ.get("LABSEAT_SENSOR_KEY")
    if endpoint and not key:
        raise ValueError("Set LABSEAT_SENSOR_KEY before enabling the webhook")
    if endpoint and (
        config.profile != "production" or
        any(not re.fullmatch(r"seat-\d+", roi.name) for roi in config.rois)
    ):
        raise ValueError("Publishing requires a production config with verified LabSeat seat-N IDs")

    gate = ObservationGate(
        max_frame_gap=args.max_frame_gap,
        config=config.state_config,
    )
    capture = cv2.VideoCapture(args.camera)
    if not capture.isOpened():
        raise RuntimeError("Could not open the selected local camera")
    last_sent: dict[str, tuple[str, datetime]] = {}
    previous: tuple[float, datetime, tuple[int, int]] | None = None
    start = time.monotonic()
    try:
        while True:
            ok, frame = capture.read()
            captured_at = datetime.now(timezone.utc)
            elapsed = time.monotonic() - start
            result = None
            rois = config.rois
            obscured = set()
            if ok and frame is not None:
                height, width = frame.shape[:2]
                size = (width, height)
                rois = config.scaled_rois(width, height)
                if any(
                    box[0] < 0 or box[1] < 0 or box[2] > width or box[3] > height
                    for roi in rois for box in (roi.seat, roi.desk)
                ):
                    raise ValueError("A configured seat or desk box falls outside the camera frame")
                if previous is not None:
                    delta = elapsed - previous[0]
                    wall_delta = (captured_at - previous[1]).total_seconds()
                    if size != previous[2] or delta > args.max_frame_gap or abs(wall_delta - delta) > 2:
                        service.reset()
                        gate.reset()
                previous = (elapsed, captured_at, size)
                obscured = obscured_seats(cv2.cvtColor(frame, cv2.COLOR_BGR2GRAY), rois)
                if len(obscured) < len(rois):
                    try:
                        with redirect_stdout(sys.stderr):
                            detections = (detector.small.predict(frame, imgsz=640, conf=0.05) if args.mode == "fast"
                                          else detector.detect(frame, [roi.desk for roi in rois], 0.05))
                            result = service.update_from_detections(detections, elapsed, width, height, include_detections=False)
                        result["detections"] = [
                            {"label": d.label, "confidence": d.conf, "xyxy": d.xyxy}
                            for d in detections if d.label == "person"
                        ]
                    except Exception as error:
                        print(f"Inference failed: {type(error).__name__}", file=sys.stderr)
                    else:
                        for roi in rois:
                            if roi.name in obscured:
                                service.engine.machines[roi.name] = SeatStateMachine(roi, config.state_config)
                            else:
                                service.engine.machines[roi.name].history.clear()
            if result is None:
                service.reset()
                previous = None

            for observation in gate.observe(result, rois, obscured):
                sent = last_sent.get(observation.seat_id)
                if sent:
                    age = (captured_at - sent[1]).total_seconds()
                    if age <= 0 or (observation.state == sent[0] and age < args.heartbeat):
                        continue
                event = sensor_event(source, observation, captured_at)
                try:
                    reply = post_event(endpoint, event, {"x-labseat-sensor-key": key}) if endpoint else None
                except (OSError, RuntimeError) as error:
                    print(f"Sensor event delivery failed: {error}", file=sys.stderr)
                    continue
                last_sent[observation.seat_id] = (observation.state, captured_at)
                print(json.dumps({"mode": "local-camera", "event": event, "reply": reply}), flush=True)

            if not ok:
                raise RuntimeError("Camera read failed. Restart capture after checking the view")
            time.sleep(max(0, 1 / args.fps - (time.monotonic() - start - elapsed)))
    finally:
        capture.release()


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    subcommands = parser.add_subparsers(dest="command", required=True)
    image = subcommands.add_parser("image", help="run the detector on a saved image without reporting it")
    image.add_argument("--image", type=Path, required=True)
    image.add_argument("--config", type=Path, default=Path(__file__).resolve().parents[1] / "configs/seats.normalized.example.json")
    image.add_argument("--mode", choices=["fast", "full"], default="full")
    image.add_argument("--device", default="cpu")

    camera = subcommands.add_parser("camera", help="process a local fixed camera, optionally reporting states")
    camera.add_argument("--camera", type=int, default=0, help="OpenCV local camera index")
    camera.add_argument("--config", type=Path, required=True)
    camera.add_argument("--mode", choices=["fast", "full"], default="fast")
    camera.add_argument("--device", default="cpu")
    camera.add_argument("--fps", type=float, default=2.0)
    camera.add_argument("--heartbeat", type=float, default=10.0)
    camera.add_argument("--max-frame-gap", type=float, default=5.0)
    camera.add_argument("--api-base", help="API origin; omit to inspect events without posting")
    args = parser.parse_args()

    try:
        if args.command == "image":
            inspect_image(args)
        else:
            if not (0 < args.fps <= 30 and 1 <= args.heartbeat <= 20 and 1 <= args.max_frame_gap <= 10):
                parser.error("Set fps to 0–30, heartbeat to 1–20 s and max-frame-gap to 1–10 s")
            run_camera(args)
    except KeyboardInterrupt:
        pass
    except (OSError, RuntimeError, ValueError) as error:
        parser.exit(1, f"{error}\n")


if __name__ == "__main__":
    main()
