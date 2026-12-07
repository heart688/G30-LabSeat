"""Replay synthetic detection observations through the CV engine and demo API."""
from __future__ import annotations

import argparse
from datetime import datetime, timedelta, timezone
import json
import os
from pathlib import Path
import sys
from urllib.parse import urlencode, urlsplit
from zoneinfo import ZoneInfo

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from src.api.booking_bridge import ApiError, ObservationGate, origin_url, post_event, request_json, sensor_event
from src.detection.yolo_detector import Detection
from src.occupancy.seat_state import DEMO_CONFIG, OccupancyEngine, SeatROI, observe


def replay(fixture: dict, base_time: datetime, heartbeat: int = 10):
    box = fixture["seat"]
    roi = SeatROI(box["id"], tuple(box["chair_box"]), tuple(box["desk_box"]))
    engine = OccupancyEngine([roi], DEMO_CONFIG)
    gate = ObservationGate(config=DEMO_CONFIG)
    phases = iter(fixture["observations"])
    phase = next(phases)
    next_phase = next(phases, None)
    previous = None
    last_report = -heartbeat

    for t in range(fixture["duration_s"] + 1):
        if next_phase and next_phase["at_s"] == t:
            phase = next_phase
            next_phase = next(phases, None)

        if phase.get("quality") == "unknown":
            engine = OccupancyEngine([roi], DEMO_CONFIG)
            result = None
            cv_state = None
        else:
            detections = []
            if phase.get("person"):
                detections.append(Detection("person", 0.93, (111, 145, 224, 371)))
            if phase.get("belongings"):
                detections.append(Detection("backpack", 0.88, (342, 265, 410, 327)))
            snapshot = engine.update(t, detections)[roi.name]
            observation = observe(detections, roi, DEMO_CONFIG)
            cv_state = snapshot.state.value.upper()
            result = {
                "timestamp": t,
                "image_size": fixture["image_size"],
                "seats": [{
                    "seat_id": roi.name,
                    "state": cv_state,
                    "person": {"present": snapshot.person, "conf": observation.person_conf},
                    "items": {"static": int(snapshot.item), "seen": int(snapshot.raw_item)},
                }],
                "detections": [{"label": d.label, "confidence": d.conf, "xyxy": d.xyxy} for d in detections],
            }
        observed = gate.observe(result, [roi])[0]
        current = (cv_state, observed.state)
        if current != previous or t - last_report >= heartbeat or t == fixture["duration_s"] or t in fixture.get("report_offsets_s", []):
            event = sensor_event(fixture["source_id"], observed, base_time + timedelta(seconds=t))
            yield {"mode": "synthetic-replay", "offset_s": t, "cv_state": cv_state, "event": event}
            last_report = t
        previous = current


def utc_stamp(moment: datetime) -> str:
    return moment.astimezone(timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z")


def walkthrough(url: str, web_url: str, headers: dict, fixture: dict, base_time: datetime) -> None:
    def require(condition: bool, detail: str) -> None:
        if not condition:
            raise RuntimeError(detail)

    require(request_json(url + "/api/operations", {}).get("replayEnabled") is True, "Use an isolated replay-enabled LabSeat API")
    seat = fixture["seat"]
    campus = ZoneInfo("Asia/Shanghai")
    local_start = base_time.astimezone(campus)
    local_end = local_start + timedelta(hours=1)
    require(local_start.second == 0 and local_start.microsecond == 0 and local_start.date() == local_end.date(),
            "Start the replay at an exact minute with at least one hour left on the campus date")
    date = local_start.date().isoformat()
    end = local_end.strftime("%H:%M")

    def login(label: str) -> dict:
        student_id = f"G30-CV-DEMO-{label}"
        name = f"G30 演示 {label}"
        response = post_event(url + "/api/auth/login", {"studentId": student_id, "name": name}, {})
        return {"Authorization": "Bearer " + response["token"]}

    def book(actor: dict, moment: datetime, start: str) -> dict:
        data = {"seatId": seat["id"], "date": date, "startTime": start, "endTime": end, "now": utc_stamp(moment)}
        return post_event(url + "/api/demo/bookings", data, actor)["booking"]

    def read_seat(moment: datetime) -> dict:
        query = urlencode({
            "floor": seat["floor"], "area": seat["area"], "date": date,
            "startTime": moment.astimezone(campus).strftime("%H:%M"), "endTime": end,
        })
        data = request_json(url + "/api/seats?" + query, {})
        return next(entry for entry in data["seats"] if entry["id"] == seat["id"])

    a, b = login("A"), login("B")
    first_booking = book(a, base_time - timedelta(seconds=5), local_start.strftime("%H:%M"))
    first_path = "/api/bookings/" + first_booking["id"]
    post_event(url + "/api/demo/bookings/" + first_booking["id"] + "/check-in", {
        "seatCode": seat["code"], "now": utc_stamp(base_time),
    }, a)
    print(f"A 预约 {fixture['display_seat']} 并申报签到。", flush=True)

    released = None
    second_booking = None
    attendance_checks = {
        1: ("present", "传感确认 A 到场。"),
        8: ("away", "A 短暂离开，包留在座位，预约保留。"),
        30: ("present", "A 回到座位，连续离席计时清除。"),
        36: ("unverified", "画面中断，状态未知，预约保留。"),
    }
    for record in replay(fixture, base_time):
        event = record["event"]
        reply = post_event(url + "/api/demo/detections", {**event, "evaluatedAt": event["timestamp"]}, headers)
        require(reply.get("demonstration") is True, "The replay endpoint did not identify itself as a demonstration")
        moment = base_time + timedelta(seconds=record["offset_s"])
        if check := attendance_checks.get(record["offset_s"]):
            evidence = request_json(url + first_path, a)["booking"]
            require(evidence["status"] == "active" and evidence["attendanceStatus"] == check[0], f"Unexpected attendance at +{record['offset_s']}s")
            print(check[1], flush=True)
        if released is None and reply.get("releasedBooking"):
            released = reply["releasedBooking"]
            require(released["id"] == first_booking["id"] and released["releaseReason"] == "empty", "A must be released for continuous absence")
            require(not released["penaltyApplied"], "The replay must not apply a penalty")
            state = read_seat(moment)
            require(state["status"] == "blocked" and state.get("holdReason") == "items_only", "Belongings must still block the released seat")
            try:
                book(b, moment, moment.astimezone(campus).strftime("%H:%M"))
            except ApiError as error:
                require(error.code == "SEAT_NEEDS_CLEARANCE", "B must be refused due to belongings, rather than a booking conflict")
            else:
                raise RuntimeError("B should not be able to book a seat while belongings remain")
            print(f"+{record['offset_s']}s：连续离席满 15 分钟，A 的预约释放。物品仍在，B 不能立即预约。", flush=True)
        if released and not second_booking and event["state"] == "vacant":
            require(read_seat(moment)["status"] == "free", "Verified vacancy must clear the physical hold")
            second_booking = book(b, moment, moment.astimezone(campus).strftime("%H:%M"))
            print(f"+{record['offset_s']}s：移走物品后确认空位，B 预约成功。", flush=True)
    require(bool(released and second_booking), "The replay did not complete the release and rebooking sequence")
    for label, booking in (("A", released), ("B", second_booking)):
        path = "/bookings/" + booking["id"]
        print(f"{label} · {booking['status']} · {booking['id']} · 演示学号 G30-CV-DEMO-{label} · {web_url}{path}")


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--fixture", type=Path, default=Path(__file__).resolve().parents[1] / "examples/occupancy_replay.json")
    parser.add_argument("--base-time", help="virtual capture start in RFC3339")
    parser.add_argument("--demo-api", help="isolated local API origin; omit for offline JSONL output")
    parser.add_argument("--walkthrough", action="store_true", help="create demo bookings and verify the A → B handover")
    parser.add_argument("--web-base", default="", help="optional local booking app origin for result links")
    args = parser.parse_args()
    try:
        if args.walkthrough and not args.demo_api:
            raise ValueError("--walkthrough requires --demo-api")
        if args.walkthrough and not args.base_time:
            tomorrow = datetime.now(ZoneInfo("Asia/Shanghai")) + timedelta(days=1)
            base_time = tomorrow.replace(hour=9, minute=0, second=0, microsecond=0)
        else:
            base_time = datetime.fromisoformat((args.base_time or "2026-12-07T01:00:00Z").replace("Z", "+00:00"))
        if base_time.utcoffset() is None:
            raise ValueError("Specify the virtual start as a timezone-aware time")
        endpoint = None
        headers = {}
        if args.demo_api:
            url = origin_url(args.demo_api)
            if urlsplit(url).hostname not in {"localhost", "127.0.0.1", "::1"}:
                raise ValueError("Synthetic replays can be sent only to a local demo API")
            key = os.environ.get("LABSEAT_SENSOR_KEY")
            if not key:
                raise ValueError("Set LABSEAT_SENSOR_KEY for the isolated demo API")
            headers["x-labseat-sensor-key"] = key
            endpoint = url + "/api/demo/detections"
        fixture = json.loads(args.fixture.read_text())
        if args.walkthrough:
            walkthrough(url, origin_url(args.web_base) if args.web_base else "", headers, fixture, base_time)
            return
        for record in replay(fixture, base_time):
            if endpoint:
                event = record["event"]
                record["reply"] = post_event(endpoint, {**event, "evaluatedAt": event["timestamp"]}, headers)
            print(json.dumps(record, separators=(",", ":")), flush=True)
    except (OSError, RuntimeError, ValueError) as error:
        parser.exit(1, f"{error}\n")


if __name__ == "__main__":
    main()
