"""API tests with injected detections / a fake detector (no weights needed)."""
import numpy as np
import pytest
from fastapi.testclient import TestClient

from src.api import server
from src.api.service import LabSeatCV
from src.detection.yolo_detector import Detection

CFG = {"camera_id": "t1", "profile": "demo", "config": {"item_static_s": 0},
       "seats": [{"id": "A1", "seat": [100, 100, 200, 300], "desk": [200, 200, 400, 300]}]}
PERSON = Detection("person", 0.9, (110, 110, 190, 290))      # centre (150, 200) inside the seat zone
BAG = Detection("handbag", 0.6, (250, 220, 330, 290))


class FakeDetector:
    def __init__(self):
        self.dets = []

    def detect(self, image, desk_boxes=(), conf=0.05):
        return list(self.dets)

    def detect_raw(self, image, imgsz=640, conf=0.25):
        return [(0, "person", 0.9, (1.0, 2.0, 30.0, 40.0))]


def png(w=640, h=480):
    import cv2
    ok, buf = cv2.imencode(".png", np.zeros((h, w, 3), np.uint8))
    return buf.tobytes()


def test_python_api_state_flow():
    fake = FakeDetector()
    cv = LabSeatCV.from_dict(CFG, fake)
    frame = np.zeros((480, 640, 3), np.uint8)
    fake.dets = [PERSON, BAG]
    for i in range(10):
        out = cv.update(frame, t=i * 0.5)
    assert out["seats"][0]["state"] == "OCCUPIED"
    fake.dets = [BAG]
    for i in range(10, 20):
        out = cv.update(frame, t=i * 0.5)
    assert out["seats"][0]["state"] == "AWAY"
    assert out["detections"][0]["label"] == "handbag"
    assert cv.seats()["seats"][0]["state"] == "AWAY"


def test_normalized_config_scales_to_frame():
    cfg = dict(CFG, normalized=True,
               seats=[{"id": "A1", "seat": [0.1, 0.2, 0.3, 0.6], "desk": [0.3, 0.4, 0.6, 0.6]}])
    fake = FakeDetector()
    cv = LabSeatCV.from_dict(cfg, fake)
    frame = np.zeros((1000, 2000, 3), np.uint8)
    fake.dets = [Detection("person", 0.9, (220, 220, 580, 580))]   # centre (400, 400) in seat zone (200-600, 200-600)
    for i in range(6):
        out = cv.update(frame, t=i * 0.5)
    assert out["seats"][0]["state"] == "OCCUPIED"


def test_bad_config_rejected():
    with pytest.raises(ValueError):
        LabSeatCV.from_dict({"seats": []}, FakeDetector())
    with pytest.raises(ValueError):
        LabSeatCV.from_dict(dict(CFG, config={"nope": 1}), FakeDetector())
    with pytest.raises(ValueError):
        LabSeatCV.from_dict(dict(CFG, config={"person_anchor": "head"}), FakeDetector())


def test_http_endpoints():
    fake = FakeDetector()
    server._cameras.clear()
    server._default_camera = None
    server._register(LabSeatCV.from_dict(CFG, fake))
    c = TestClient(server.app)
    assert c.get("/health").json()["status"] == "ok"
    r = c.post("/detect", files={"file": ("a.png", png(), "image/png")})
    assert r.status_code == 200 and r.json()["detections"][0]["label"] == "person"
    assert r.json()["detections"][0]["class_id"] == 0
    assert c.get("/seats").json()["seats"][0]["state"] == "VACANT"
    fake.dets = [PERSON]
    for i in range(5):
        r = c.post(f"/seats/update?t={i}", content=png(), headers={"content-type": "image/png"})
    assert r.status_code == 200 and r.json()["seats"][0]["state"] == "OCCUPIED"
    assert c.get("/seats").json()["seats"][0]["state"] == "OCCUPIED"
    import base64
    uri = "data:image/png;base64," + base64.b64encode(png()).decode()
    assert c.post("/seats/update?t=6", json={"image": uri}).status_code == 200
    assert c.post("/detect", content=b"notanimage", headers={"content-type": "image/png"}).status_code == 400
    assert c.post("/seats/reset").json()["seats"][0]["state"] == "VACANT"
    assert c.get("/seats?camera=nope").status_code == 404
    r = c.options("/seats", headers={"Origin": "http://example.com", "Access-Control-Request-Method": "GET"})
    assert r.headers["access-control-allow-origin"] == "*"
    assert c.put("/seats/config", json={"seats": []}).status_code == 400
    assert c.put("/seats/config", json=dict(CFG, camera_id="t1")).status_code == 200
