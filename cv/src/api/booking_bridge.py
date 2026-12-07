"""Convert processed CV frames into LabSeat sensor events."""
from __future__ import annotations

import hashlib
import json
from dataclasses import dataclass, replace
from datetime import datetime, timezone
from typing import Any
from urllib.error import HTTPError
from urllib.parse import urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener

from src.detection.yolo_detector import Detection
from src.occupancy.seat_state import PRODUCTION_CONFIG, SeatROI, StateConfig, observe


@dataclass(frozen=True)
class SeatObservation:
    seat_id: str
    state: str


class ObservationGate:
    """Require an observed, stable view before reporting confirmed absence."""

    def __init__(
        self,
        *,
        max_frame_gap: float = 5.0,
        config: StateConfig = PRODUCTION_CONFIG,
    ):
        self.max_frame_gap = max_frame_gap
        self.absence_seconds = max(config.person_off_s, config.item_static_s)
        self.person_confidence = config.person_min_conf
        self.candidate_config = replace(config, person_min_conf=0.05)
        self.reset()

    def reset(self) -> None:
        self.previous: tuple[float, tuple[int, int]] | None = None
        self.quiet_since: dict[str, float] = {}

    def observe(
        self,
        result: dict[str, Any] | None,
        rois: list[SeatROI],
        obscured: set[str] | None = None,
    ) -> list[SeatObservation]:
        if result is None or result.get("timestamp") is None or not result.get("image_size"):
            self.reset()
            return [SeatObservation(roi.name, "unknown") for roi in rois]

        seconds = float(result["timestamp"])
        size = tuple(result["image_size"])
        previous = self.previous
        continuous = previous is not None and 0 < seconds - previous[0] <= self.max_frame_gap and size == previous[1]
        if not continuous:
            self.quiet_since.clear()
        self.previous = (seconds, size)

        snapshots = {seat["seat_id"]: seat for seat in result["seats"]}
        candidates = [
            Detection(det["label"], det["confidence"], tuple(det["xyxy"]))
            for det in result.get("detections", []) if det["label"] == "person"
        ]
        observations = []
        for roi in rois:
            seat = snapshots.get(roi.name)
            if seat is None or (obscured and roi.name in obscured):
                self.quiet_since.pop(roi.name, None)
                observations.append(SeatObservation(roi.name, "unknown"))
                continue
            probable_person = observe(candidates, roi, self.candidate_config).person
            confirmed_person = seat["person"]["present"] and seat["person"]["conf"] >= self.person_confidence
            if probable_person or confirmed_person:
                self.quiet_since.pop(roi.name, None)
            else:
                self.quiet_since.setdefault(roi.name, seconds)

            if not continuous:
                state = "unknown"
            elif confirmed_person:
                state = "person_present"
            elif probable_person or seat["state"] == "OCCUPIED":
                state = "unknown"
            elif seat["state"] in ("AWAY", "SEAT_HOGGING") and seat["items"]["static"] > 0:
                state = "items_only"
            elif (
                seat["state"] == "VACANT"
                and seat["items"]["seen"] == 0
                and seconds - self.quiet_since.get(roi.name, seconds) >= self.absence_seconds
            ):
                state = "vacant"
            else:
                state = "unknown"
            observations.append(SeatObservation(roi.name, state))
        return observations


def sensor_event(source_id: str, observation: SeatObservation, captured_at: datetime) -> dict[str, str]:
    """Use one reproducible ID for one source, seat and capture timestamp."""
    if captured_at.utcoffset() is None:
        raise ValueError("Capture time must be timezone-aware")
    timestamp = captured_at.astimezone(timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z")
    identity = json.dumps([source_id, observation.seat_id, timestamp], separators=(",", ":"))
    return {
        "eventId": "cv-" + hashlib.sha256(identity.encode()).hexdigest()[:32],
        "sourceId": source_id,
        "seatId": observation.seat_id,
        "state": observation.state,
        "timestamp": timestamp,
    }


class _NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, request, fp, code, msg, headers, newurl):
        return None


def origin_url(base_url: str) -> str:
    """Accept a bare API origin without credentials, redirects or path prefixes."""
    parsed = urlsplit(base_url)
    if (
        parsed.scheme not in {"http", "https"}
        or not parsed.hostname
        or parsed.username is not None
        or parsed.password is not None
        or parsed.path not in {"", "/"}
        or parsed.query
        or parsed.fragment
    ):
        raise ValueError("API URL must be an HTTP(S) origin")
    if parsed.scheme == "http" and parsed.hostname not in {"localhost", "127.0.0.1", "::1", "api"}:
        raise ValueError("Use HTTPS for a non-local API")
    return f"{parsed.scheme}://{parsed.netloc}"


class ApiError(RuntimeError):
    def __init__(self, status: int, code: str | None):
        self.status = status
        self.code = code
        super().__init__(f"API rejected the request (HTTP {status}{f', {code}' if code else ''})")


def request_json(url: str, headers: dict[str, str], payload: dict[str, Any] | None = None) -> dict[str, Any]:
    request = Request(
        url,
        data=json.dumps(payload).encode() if payload is not None else None,
        headers={"Content-Type": "application/json", **headers},
        method="POST" if payload is not None else "GET",
    )
    try:
        with build_opener(_NoRedirect()).open(request, timeout=5) as response:
            return json.load(response)
    except HTTPError as error:
        try:
            body = json.load(error)
            code = body.get("code") if isinstance(body, dict) else None
        except ValueError:
            code = None
        raise ApiError(error.code, code) from None


def post_event(url: str, payload: dict[str, Any], headers: dict[str, str]) -> dict[str, Any]:
    return request_json(url, headers, payload)
