from src.detection.yolo_detector import Detection
from src.occupancy import (SeatROI, SeatState, SeatStateMachine, StateConfig, classify_seat, observe)

ROI = SeatROI("desk", seat=(100, 100, 200, 200), desk=(100, 180, 300, 300))
PERSON = Detection("person", 0.9, (110, 60, 190, 260))          # centre (150, 160) is in the seat zone
BAG = Detection("handbag", 0.6, (220, 220, 260, 260))            # on the desk, outside the seat zone
FAR_BAG = Detection("handbag", 0.9, (500, 500, 540, 540))
CFG = StateConfig(person_on_s=0.5, person_off_s=1.0, item_on_s=0.5, item_off_s=2.0, item_static_s=0.0, hog_after_s=10.0)


def run(frames, cfg=CFG, dt=0.5):
    m = SeatStateMachine(ROI, cfg)
    for i, dets in enumerate(frames):
        m.update(i * dt, dets)
    return m


def test_single_frame_rules():
    assert classify_seat([], ROI) == SeatState.VACANT
    assert classify_seat([PERSON], ROI) == SeatState.OCCUPIED
    assert classify_seat([BAG], ROI) == SeatState.AWAY
    assert classify_seat([FAR_BAG], ROI) == SeatState.VACANT      # item outside ROI
    assert classify_seat([Detection("handbag", 0.05, BAG.xyxy)], ROI) == SeatState.VACANT  # below conf


def test_person_far_away_does_not_occupy():
    far = Detection("person", 0.9, (400, 400, 480, 560))
    assert not observe([far], ROI).person


def test_person_at_desk_but_not_in_seat_does_not_occupy():
    at_desk = Detection("person", 0.9, (230, 200, 290, 330))     # centre (260, 265): desk zone only
    assert not observe([at_desk], ROI).person


def test_item_in_seat_zone_but_off_desk_does_not_count():
    on_chair = Detection("handbag", 0.9, (110, 110, 150, 150))   # inside seat zone, above the desk zone
    assert not observe([on_chair], ROI).item


def test_person_anchor_options():
    seated = Detection("person", 0.9, (120, 20, 180, 190))       # centre y=105 (in seat), feet y=190 (in seat)
    tall = Detection("person", 0.9, (120, 170, 180, 330))        # centre y=250 (out), feet y=330 (out), overlap 18%
    foot = StateConfig(person_anchor="foot")
    ovl = StateConfig(person_anchor="overlap", person_seat_overlap=0.5)
    assert observe([seated], ROI, foot).person
    assert not observe([tall], ROI, foot).person
    assert observe([seated], ROI, ovl).person
    assert not observe([tall], ROI, ovl).person


def test_vacant_until_debounced_person():
    m = run([[PERSON]] + [[]] * 3)
    assert m.history[0].state == SeatState.VACANT       # one frame is not enough
    m = run([[PERSON]] * 4)
    assert m.history[-1].state == SeatState.OCCUPIED


def test_full_cycle_vacant_occupied_away_hogging_vacant():
    frames = [[]] * 4 + [[PERSON, BAG]] * 8 + [[BAG]] * 40 + [[]] * 10
    m = run(frames)
    seq = [t[2] for t in m.transitions()]
    assert seq == [SeatState.OCCUPIED, SeatState.AWAY, SeatState.SEAT_HOGGING, SeatState.VACANT]


def test_hog_timer_counts_from_last_person_sighting():
    frames = [[PERSON, BAG]] * 4 + [[BAG]] * 40
    m = run(frames)
    last_person_t = 3 * 0.5
    hog_t = next(t for t, _, new in m.transitions() if new == SeatState.SEAT_HOGGING)
    assert abs(hog_t - (last_person_t + CFG.hog_after_s)) <= 0.5


def test_short_detector_dropout_does_not_flip_state():
    frames = [[PERSON, BAG]] * 6 + [[BAG]] * 1 + [[PERSON, BAG]] * 6   # 0.5 s miss < person_off_s
    m = run(frames)
    assert {s.state for s in m.history[3:]} == {SeatState.OCCUPIED}


def test_person_returns_during_away_and_hogging():
    away = [[PERSON, BAG]] * 4 + [[BAG]] * 8 + [[PERSON, BAG]] * 4
    assert run(away).history[-1].state == SeatState.OCCUPIED
    hog = [[PERSON, BAG]] * 4 + [[BAG]] * 40 + [[PERSON, BAG]] * 4
    m = run(hog)
    assert SeatState.SEAT_HOGGING in {s.state for s in m.history}
    assert m.history[-1].state == SeatState.OCCUPIED


def test_item_flicker_while_away_does_not_release_seat():
    frames = [[PERSON, BAG]] * 4 + [[BAG]] * 4 + [[]] * 2 + [[BAG]] * 4   # 1 s item miss < item_off_s
    m = run(frames)
    assert SeatState.VACANT not in {s.state for s in m.history[3:]}


def test_configurable_hog_threshold():
    frames = [[PERSON, BAG]] * 4 + [[BAG]] * 16
    fast = run(frames, StateConfig(person_on_s=0.5, person_off_s=1.0, item_on_s=0.5, item_off_s=2.0, item_static_s=0.0, hog_after_s=3.0))
    slow = run(frames, StateConfig(person_on_s=0.5, person_off_s=1.0, item_on_s=0.5, item_off_s=2.0, item_static_s=0.0, hog_after_s=60.0))
    assert SeatState.SEAT_HOGGING in {s.state for s in fast.history}
    assert SeatState.SEAT_HOGGING not in {s.state for s in slow.history}


def test_item_still_being_carried_is_not_left_behind():
    cfg = StateConfig(item_on_s=0.5, item_static_s=2.0, item_static_px=20.0)
    moving = [[Detection("handbag", 0.6, (110 + 12 * i, 200, 150 + 12 * i, 240))] for i in range(20)]   # drifts 12 px / 0.5 s
    m = SeatStateMachine(SeatROI("x", seat=(0, 0, 50, 50), desk=(0, 150, 600, 300)), cfg)
    for i, d in enumerate(moving):
        m.update(i * 0.5, d)
    assert {s.state for s in m.history} == {SeatState.VACANT}


def test_item_counts_after_it_has_been_still_long_enough():
    cfg = StateConfig(item_on_s=0.5, item_static_s=2.0, item_static_px=20.0)
    still = [[Detection("handbag", 0.6, (210, 200, 250, 240))]] * 12                                  # 6 s, jitter-free
    m = SeatStateMachine(SeatROI("x", seat=(0, 0, 50, 50), desk=(0, 150, 600, 300)), cfg)
    for i, d in enumerate(still):
        m.update(i * 0.5, d)
    assert m.history[0].state == SeatState.VACANT and m.history[-1].state == SeatState.AWAY
