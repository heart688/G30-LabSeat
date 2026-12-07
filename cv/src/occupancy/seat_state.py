"""Map detections to seat states: vacant / occupied / away / seat-hogging.

Per seat (a person zone + a desk zone), a frame gives two raw signals (person present, item present).
Each signal is debounced in seconds, then a small state machine turns them
into a state:

    person in the seat zone                -> OCCUPIED
    no person, item on the desk zone, < hog_after_s  -> AWAY          (stepped out)
    no person, item on the desk zone, >= hog_after_s -> SEAT_HOGGING  (item holds the seat)
    no person, no item                     -> VACANT

Thresholds live in ``StateConfig``. ``PRODUCTION_CONFIG`` follows the project
brief (grace timer 15-20 min); ``DEMO_CONFIG`` is a shortened clock for short
demo clips and must be reported as such wherever its output is shown.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from enum import Enum
from typing import Dict, Iterable, List, Optional, Tuple

from src.detection.yolo_detector import Detection

BBox = Tuple[float, float, float, float]

PERSON_LABELS = frozenset({"person"})
ITEM_LABELS = frozenset({"backpack", "handbag", "suitcase", "laptop", "book"})


class SeatState(str, Enum):
    VACANT = "vacant"
    OCCUPIED = "occupied"
    AWAY = "away"
    SEAT_HOGGING = "seat_hogging"


@dataclass(frozen=True)
class SeatROI:
    """One seat = a person zone (where the chair is) + a desk zone (where belongings sit).

    ``seat`` decides whether somebody is in the seat; ``desk`` decides whether an item
    is left on the desk. Both are axis-aligned boxes in image pixels.
    """

    name: str
    seat: BBox
    desk: BBox

    @staticmethod
    def _area(b: BBox) -> float:
        return max(0.0, b[2] - b[0]) * max(0.0, b[3] - b[1])

    @property
    def seat_area(self) -> float:
        return self._area(self.seat)


@dataclass(frozen=True)
class StateConfig:
    # raw-signal rules
    person_min_conf: float = 0.30
    item_min_conf: float = 0.15
    person_anchor: str = "center"      # "center": person-box centre inside seat zone; "foot": bottom-centre; "overlap": box/seat overlap
    person_seat_overlap: float = 0.10  # used by anchor="overlap": intersection / seat-zone area
    item_box_overlap: float = 0.50     # intersection / item-box area for an item to count
    # debounce, in seconds of video time
    person_on_s: float = 0.4
    person_off_s: float = 3.0          # bridges short detector misses and brief step-outs of the ROI
    item_on_s: float = 1.0
    item_off_s: float = 4.0            # items get hidden by the person
    item_static_s: float = 2.0         # an item only counts once it has not moved for this long (0 = off);
    item_static_px: float = 20.0       # a bag still being carried past the desk is not "left behind"
    # timers
    hog_after_s: float = 15 * 60.0


PRODUCTION_CONFIG = StateConfig()
# Demo clips last ~1-2 min: the grace timer is shortened, not a deployment value.
DEMO_CONFIG = StateConfig(item_min_conf=0.10, hog_after_s=15.0)


@dataclass
class Observation:
    person: bool
    item: bool
    person_conf: float = 0.0
    item_conf: float = 0.0
    item_centre: Optional[Tuple[float, float]] = None


def _inter(a: BBox, b: BBox) -> float:
    w = min(a[2], b[2]) - max(a[0], b[0])
    h = min(a[3], b[3]) - max(a[1], b[1])
    return max(0.0, w) * max(0.0, h)


def _person_in_seat(box: BBox, seat: BBox, cfg: StateConfig) -> bool:
    if cfg.person_anchor == "overlap":
        area = max(1e-6, (seat[2] - seat[0]) * (seat[3] - seat[1]))
        return _inter(box, seat) / area >= cfg.person_seat_overlap
    px = (box[0] + box[2]) / 2
    py = (box[1] + box[3]) / 2 if cfg.person_anchor == "center" else box[3]
    return seat[0] <= px <= seat[2] and seat[1] <= py <= seat[3]


def observe(dets: Iterable[Detection], roi: SeatROI, cfg: StateConfig = DEMO_CONFIG) -> Observation:
    """Raw per-frame signals for one seat (no temporal logic): person in seat zone, item on desk zone."""
    obs = Observation(False, False)
    for d in dets:
        if d.label in PERSON_LABELS and d.conf >= cfg.person_min_conf:
            if _person_in_seat(d.xyxy, roi.seat, cfg):
                obs.person, obs.person_conf = True, max(obs.person_conf, d.conf)
        elif d.label in ITEM_LABELS and d.conf >= cfg.item_min_conf:
            inter = _inter(d.xyxy, roi.desk)
            box_area = max(1e-6, (d.xyxy[2] - d.xyxy[0]) * (d.xyxy[3] - d.xyxy[1]))
            if inter / box_area >= cfg.item_box_overlap and d.conf >= obs.item_conf:
                obs.item, obs.item_conf = True, d.conf
                obs.item_centre = ((d.xyxy[0] + d.xyxy[2]) / 2, (d.xyxy[1] + d.xyxy[3]) / 2)
    return obs


class Debouncer:
    """Boolean signal that flips only after holding the new value long enough."""

    def __init__(self, on_s: float, off_s: float) -> None:
        self.on_s, self.off_s = on_s, off_s
        self.value = False
        self._since: Optional[float] = None  # when the raw value first differed

    def update(self, raw: bool, t: float) -> bool:
        if raw == self.value:
            self._since = None
            return self.value
        if self._since is None:
            self._since = t
        if t - self._since >= (self.on_s if raw else self.off_s):
            self.value, self._since = raw, None
        return self.value


@dataclass
class SeatSnapshot:
    t: float
    state: SeatState
    person: bool           # debounced
    item: bool             # debounced
    raw_person: bool
    raw_item: bool
    state_since: float
    away_elapsed: float    # seconds since the person left; 0 unless AWAY / SEAT_HOGGING


class SeatStateMachine:
    """Temporal state machine for one seat. Feed frames in time order."""

    def __init__(self, roi: SeatROI, cfg: StateConfig = DEMO_CONFIG) -> None:
        self.roi, self.cfg = roi, cfg
        self.state = SeatState.VACANT
        self._person = Debouncer(cfg.person_on_s, cfg.person_off_s)
        self._item = Debouncer(cfg.item_on_s, cfg.item_off_s)
        self._state_since: Optional[float] = None
        self._last_person_t: Optional[float] = None
        self._left_t: Optional[float] = None
        self._item_track: List[Tuple[float, Tuple[float, float]]] = []
        self.history: List[SeatSnapshot] = []

    def update(self, t: float, dets: Iterable[Detection]) -> SeatSnapshot:
        obs = observe(dets, self.roi, self.cfg)
        obs.item = obs.item and self._item_is_static(t, obs.item_centre)
        person = self._person.update(obs.person, t)
        item = self._item.update(obs.item, t)
        if obs.person:
            self._last_person_t = t
        if self._state_since is None:
            self._state_since = t

        if person:
            new, self._left_t = SeatState.OCCUPIED, None
        elif not item:
            new, self._left_t = SeatState.VACANT, None
        else:
            if self._left_t is None:
                # the person just left: count from the last frame we still saw them
                self._left_t = self._last_person_t if self._last_person_t is not None else t
            new = (SeatState.SEAT_HOGGING if t - self._left_t >= self.cfg.hog_after_s
                   else SeatState.AWAY)

        if new != self.state:
            self.state, self._state_since = new, t
        away = (t - self._left_t) if (self._left_t is not None and new in (SeatState.AWAY, SeatState.SEAT_HOGGING)) else 0.0
        snap = SeatSnapshot(t, self.state, person, item, obs.person, obs.item, self._state_since, away)
        self.history.append(snap)
        return snap

    def _item_is_static(self, t: float, centre: Optional[Tuple[float, float]]) -> bool:
        """True once the item seen on the desk has stayed within item_static_px for item_static_s."""
        w = self.cfg.item_static_s
        if w <= 0:
            return centre is not None
        if centre is not None:
            self._item_track.append((t, centre))
        self._item_track = [(tt, c) for tt, c in self._item_track if t - tt <= w]
        if centre is None or len(self._item_track) < 2:
            return False
        if self._item_track[-1][0] - self._item_track[0][0] < 0.6 * w:
            return False
        xs, ys = [c[0] for _, c in self._item_track], [c[1] for _, c in self._item_track]
        return max(max(xs) - min(xs), max(ys) - min(ys)) <= self.cfg.item_static_px

    def transitions(self) -> List[Tuple[float, SeatState, SeatState]]:
        out, prev = [], None
        for s in self.history:
            if prev is not None and s.state != prev:
                out.append((s.t, prev, s.state))
            prev = s.state
        return out


class OccupancyEngine:
    """One state machine per seat ROI."""

    def __init__(self, rois: Iterable[SeatROI], cfg: StateConfig = DEMO_CONFIG) -> None:
        self.machines: Dict[str, SeatStateMachine] = {r.name: SeatStateMachine(r, cfg) for r in rois}

    def update(self, t: float, dets: List[Detection]) -> Dict[str, SeatSnapshot]:
        return {name: m.update(t, dets) for name, m in self.machines.items()}


def classify_seat(dets: Iterable[Detection], roi: SeatROI, cfg: StateConfig = DEMO_CONFIG) -> SeatState:
    """Single-frame state with no timing: VACANT / OCCUPIED / AWAY (never SEAT_HOGGING)."""
    obs = observe(dets, roi, cfg)
    if obs.person:
        return SeatState.OCCUPIED
    return SeatState.AWAY if obs.item else SeatState.VACANT
