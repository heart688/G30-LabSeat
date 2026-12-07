import json
from datetime import datetime, timedelta, timezone
from pathlib import Path

import numpy as np
import pytest

from scripts.replay_labseat import replay
from scripts.run_labseat_sensor import obscured_seats
from src.api.booking_bridge import ObservationGate, SeatObservation, origin_url, sensor_event
from src.occupancy.seat_state import SeatROI


ROIS = [
    SeatROI("seat-422", (0, 0, 20, 20), (0, 20, 20, 40)),
    SeatROI("seat-423", (20, 0, 40, 20), (20, 20, 40, 40)),
]


def frame(at, *, size=(40, 40), detections=()):
    return {
        "timestamp": at,
        "image_size": list(size),
        "seats": [
            {"seat_id": roi.name, "state": "VACANT", "person": {"present": False, "conf": 0.0},
             "items": {"seen": 0, "static": 0}}
            for roi in ROIS
        ],
        "detections": list(detections),
    }


def states(observations):
    return {observation.seat_id: observation.state for observation in observations}


def test_placeholders_and_interrupted_frames_need_new_evidence():
    gate = ObservationGate()
    for placeholder in (None, {"timestamp": None, "image_size": None}):
        assert set(states(gate.observe(placeholder, ROIS)).values()) == {"unknown"}
    assert set(states(gate.observe(frame(0), ROIS)).values()) == {"unknown"}
    assert set(states(gate.observe(frame(3), ROIS)).values()) == {"vacant"}
    assert set(states(gate.observe(frame(20), ROIS)).values()) == {"unknown"}
    assert set(states(gate.observe(frame(23), ROIS)).values()) == {"vacant"}
    assert set(states(gate.observe(frame(24, size=(80, 80)), ROIS)).values()) == {"unknown"}
    assert set(states(gate.observe(frame(22, size=(80, 80)), ROIS)).values()) == {"unknown"}


def test_dark_or_flat_roi_affects_only_its_own_seat():
    gray = np.tile(np.arange(40, dtype=np.uint8) * 5, (40, 1))
    gray[:20, :20] = 0
    obscured = obscured_seats(gray, ROIS)
    assert obscured == {"seat-422"}
    gate = ObservationGate()
    gate.observe(frame(0), ROIS, obscured)
    assert states(gate.observe(frame(3), ROIS, obscured)) == {"seat-422": "unknown", "seat-423": "vacant"}
    assert states(gate.observe(frame(4), ROIS))["seat-422"] == "unknown"
    assert states(gate.observe(frame(7), ROIS))["seat-422"] == "vacant"
    gray[:20, :20] = 200
    assert obscured_seats(gray, ROIS) == {"seat-422"}


def test_weak_person_candidate_interrupts_vacancy_for_that_seat():
    gate = ObservationGate()
    gate.observe(frame(0), ROIS)
    possible_person = {"label": "person", "confidence": .18, "xyxy": [1, 1, 18, 18]}
    assert states(gate.observe(frame(3, detections=[possible_person]), ROIS)) == {
        "seat-422": "unknown", "seat-423": "vacant",
    }
    assert states(gate.observe(frame(4), ROIS))["seat-422"] == "unknown"


def test_event_id_is_stable_across_retry_and_timezone_representation():
    now = datetime(2026, 12, 1, 3, 4, 5, tzinfo=timezone.utc)
    observed = SeatObservation("seat-422", "vacant")
    event = sensor_event("source-a", observed, now)
    same = sensor_event("source-a", observed, now.astimezone(timezone(timedelta(hours=8))))
    assert event == same
    assert event["timestamp"] == "2026-12-01T03:04:05.000Z"
    assert sensor_event("source-b", observed, now)["eventId"] != event["eventId"]
    with pytest.raises(ValueError):
        sensor_event("source-a", observed, now.replace(tzinfo=None))


def test_replay_is_deterministic_and_keeps_the_bag_through_release():
    fixture = json.loads((Path(__file__).resolve().parents[1] / "examples/occupancy_replay.json").read_text())
    base = datetime(2026, 12, 7, 1, tzinfo=timezone.utc)
    timeline = list(replay(fixture, base))
    assert timeline == list(replay(fixture, base))
    assert len({record["event"]["eventId"] for record in timeline}) == len(timeline)
    milestones = {record["offset_s"]: record for record in timeline}
    assert milestones[0]["event"]["state"] == "unknown"
    assert milestones[1]["event"]["state"] == "person_present"
    assert milestones[8]["cv_state"] == "AWAY"
    assert milestones[19]["cv_state"] == "SEAT_HOGGING"
    assert milestones[30]["event"]["state"] == "person_present"
    assert milestones[36]["event"]["state"] == "unknown"
    assert milestones[49]["event"]["state"] == milestones[949]["event"]["state"] == "items_only"
    assert milestones[955]["event"]["state"] == "vacant"


def test_api_origins_do_not_accept_plaintext_remote_or_credentials():
    assert origin_url("http://127.0.0.1:18787/") == "http://127.0.0.1:18787"
    assert origin_url("https://example.test") == "https://example.test"
    for url in ("http://example.test", "https://user@example.test", "https://example.test/detections"):
        with pytest.raises(ValueError):
            origin_url(url)
