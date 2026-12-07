"""Load seat ROI configuration (JSON or YAML) and build an OccupancyEngine.

File format (see configs/seats.example.json / .yaml)::

    camera_id: lab-cam-1
    normalized: false          # true -> coordinates are 0..1 fractions of the frame
    profile: demo              # "demo" (15 s hogging) or "production" (15 min)
    config:                    # optional overrides of StateConfig fields
      hog_after_s: 600
    seats:
      - id: A1
        seat: [x1, y1, x2, y2]   # person zone (a person's box CENTRE inside it = someone is seated)
        desk: [x1, y1, x2, y2]   # item zone (belongings placed here)
"""
from __future__ import annotations

import json
from dataclasses import dataclass, fields, replace
from pathlib import Path
from typing import Any, Dict, List

from .seat_state import DEMO_CONFIG, PRODUCTION_CONFIG, OccupancyEngine, SeatROI, StateConfig

PROFILES = {"demo": DEMO_CONFIG, "production": PRODUCTION_CONFIG}
_STR_FIELDS = {"person_anchor"}


@dataclass
class SeatsConfig:
    camera_id: str
    rois: List[SeatROI]
    state_config: StateConfig
    normalized: bool = False
    profile: str = "demo"

    def to_engine(self) -> OccupancyEngine:
        return OccupancyEngine(self.rois, self.state_config)

    def scaled_rois(self, width: int, height: int) -> List[SeatROI]:
        """ROIs in pixels for a frame of the given size (only changes normalized configs)."""
        if not self.normalized:
            return list(self.rois)

        def s(b):
            return (b[0] * width, b[1] * height, b[2] * width, b[3] * height)
        return [SeatROI(r.name, s(r.seat), s(r.desk)) for r in self.rois]


def _box(v, what):
    if not isinstance(v, (list, tuple)) or len(v) != 4:
        raise ValueError(f"{what} must be [x1, y1, x2, y2]")
    b = tuple(float(x) for x in v)
    if b[2] <= b[0] or b[3] <= b[1]:
        raise ValueError(f"{what} must have x2>x1 and y2>y1")
    return b


def parse_seats_config(data: Dict[str, Any]) -> SeatsConfig:
    profile = str(data.get("profile", "demo")).lower()
    if profile not in PROFILES:
        raise ValueError(f"profile must be one of {sorted(PROFILES)}")
    overrides = data.get("config") or {}
    valid = {f.name for f in fields(StateConfig)}
    unknown = set(overrides) - valid
    if unknown:
        raise ValueError(f"unknown config keys: {sorted(unknown)}; valid: {sorted(valid)}")
    cfg = replace(PROFILES[profile], **{k: (str(v) if k in _STR_FIELDS else float(v)) for k, v in overrides.items()})
    if cfg.person_anchor not in ("center", "foot", "overlap"):
        raise ValueError("person_anchor must be center, foot or overlap")
    seats = data.get("seats")
    if not seats:
        raise ValueError("config needs a non-empty 'seats' list")
    rois = []
    for s in seats:
        try:
            sid = str(s["id"])
            rois.append(SeatROI(sid, _box(s["seat"], f"seat {sid} 'seat'"), _box(s["desk"], f"seat {sid} 'desk'")))
        except KeyError as e:
            raise ValueError(f"seat entry missing key {e}: {s}") from None
    if len({r.name for r in rois}) != len(rois):
        raise ValueError("seat ids must be unique")
    return SeatsConfig(str(data.get("camera_id", "cam-1")), rois, cfg, bool(data.get("normalized", False)), profile)


def load_seats_config(path: str | Path) -> SeatsConfig:
    p = Path(path)
    text = p.read_text(encoding="utf-8")
    if p.suffix.lower() in (".yaml", ".yml"):
        import yaml
        data = yaml.safe_load(text)
    else:
        data = json.loads(text)
    return parse_seats_config(data)
