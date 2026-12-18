import io, subprocess, time, os, tempfile
from pathlib import Path
import pytest
from PIL import Image

testdir = tempfile.TemporaryDirectory()
os.environ["DATA_DIR"] = testdir.name
for key in ["DATABASE_URL", "REDIS_URL", "HTTPS"]:
    os.environ.pop(key, None)
from app import app, uid
from backend.media import FF

BASE = Path(testdir.name)


def create(name, fx, sound=False):
    args = [FF, "-v", "error", "-f", "lavfi", "-i", fx]
    if sound:
        args += ["-f", "lavfi", "-i", "sine=frequency=440:duration=2"]
    subprocess.run(
        [*args, "-t", "2", "-pix_fmt", "yuv420p", str(BASE / name)], check=True
    )


create("ref.mp4", "testsrc2=s=256x144:r=30:d=2", True)
create("silent.mp4", "color=red:s=144x256:d=2")


def photo():
    b = io.BytesIO()
    Image.new("RGB", (340, 210), "#0a9cdd").save(b, "PNG")
    b.seek(0)
    return b


class Client:
    def __init__(self):
        self.c = app.test_client()
        self.c.get("/")
        with self.c.session_transaction() as s:
            self.token = s["csrf"]
        self.token = self.c.post(
            "/auth/register",
            headers=self.headers(),
            json=dict(name=uid(), password="testing12"),
        ).json["token"]
        self.url = (
            "/api/"
            + self.c.post(
                "/api/projects", headers=self.headers(), json=dict(title="test")
            ).json["id"]
        )
        self.refresh()

    def refresh(self):
        self.row = self.c.get(self.url).json
        self.p = self.row["state"]

    def headers(self):
        return {
            "X-CSRF": self.token,
            "X-Revision": str(getattr(self, "row", {}).get("rev", 1)),
        }

    def do(self, action, code=200, **kw):
        r = self.c.post(self.url + "/" + action, headers=self.headers(), **kw)
        assert r.status_code == code, r.data
        for i in range(400):
            self.refresh()
            if not self.row["job"]:
                break
            time.sleep(0.05)
        assert not self.row["job"] and not self.row["status"].startswith(
            "Failed"
        ), self.row

    def load(self, name):
        self.do("ref", data={"files": (open(BASE / name, "rb"), name)})
        self.do(
            "asset",
            data={
                "files": [
                    (photo(), "sample.png"),
                    (open(BASE / "silent.mp4", "rb"), "clip.mp4"),
                ]
            },
        )

    def save(self, code=200):
        self.do(
            "save",
            code,
            json=dict(settings=self.p["settings"], timeline=self.p["timeline"]),
        )

    def file(self):
        return self.url.replace("/api/", "/files/") + "/" + self.p["current"]


def test_reference_and_export():
    a = Client()
    a.load("ref.mp4")
    a.do("auto")
    assert a.row["progress"] == 100 and a.p["history"][0]["audio"]
    old = a.file()
    assert a.c.get(old, headers={"Range": "bytes=0-127"}).status_code == 206
    b = Client()
    assert b.c.get(a.url).status_code == b.c.get(old).status_code == 404
    a.p["settings"].update(format="Landscape", resolution=1080)
    a.p["timeline"][0]["text"] = "Hello"
    a.save()
    a.do("export")
    out = BASE / a.row["id"] / a.p["current"]
    r = subprocess.run(
        [
            FF,
            "-v",
            "info",
            "-i",
            str(out),
            "-map",
            "0:a",
            "-map",
            "0:v",
            "-f",
            "null",
            "-",
        ],
        capture_output=True,
        check=True,
    )
    assert b"1920x1080" in r.stderr and b"aac" in r.stderr and b"yuv420p" in r.stderr
    a.do("ref", data={"files": (open(BASE / "silent.mp4", "rb"), "new.mp4")})
    assert (
        not a.p["current"] and not a.p["timeline"] and a.c.get(old).status_code == 200
    )


def test_silent_and_all_effects():
    a = Client()
    a.load("silent.mp4")
    a.do("plan")
    assert len(a.p["timeline"]) == 1
    from backend.media import EFFECTS

    a.p["timeline"] = [
        dict(
            a.p["timeline"][0], asset=a.p["assets"][i % 2]["id"], effect=e, duration=0.4
        )
        for i, e in enumerate(EFFECTS)
    ]
    a.p["settings"]["format"] = "Square"
    a.save()
    a.do("preview")
    assert not a.p["history"][0]["audio"]
    assert a.p["history"][0]["width"] == 360
    a.p["timeline"][0]["duration"] = -1
    a.save(400)
    a.do("remove", json={"id": a.p["assets"][0]["id"]})
    assert len(a.p["timeline"]) == 4


def test_invalid_and_auth():
    a = Client()
    a.do("auto", 400)
    a.do("ref", 400, data={"files": (io.BytesIO(b"xyz"), "file.mp4")})
    a.do(
        "asset", 400, data={"files": [(photo(), "p.png"), (io.BytesIO(b"x"), "x.png")]}
    )
    assert not a.p["assets"]
    assert a.c.post(a.url + "/delete").status_code == 403
    assert app.test_client().get(a.url).status_code == 401
    h = a.headers()
    a.load("silent.mp4")
    assert a.c.post(a.url + "/delete", headers=h).status_code == 409


def test_music():
    a = Client()
    a.load("silent.mp4")
    subprocess.run(
        [
            FF,
            "-v",
            "error",
            "-i",
            str(BASE / "ref.mp4"),
            "-vn",
            "-y",
            str(BASE / "music.wav"),
        ],
        check=True,
    )
    a.do("music", data={"files": (open(BASE / "music.wav", "rb"), "music.wav")})
    a.do("auto")
    assert a.p["history"][0]["audio"] and a.p["profile"]["wave"]


def test_variants_restore_manual():
    a = Client()
    a.load("ref.mp4")
    a.do("variants")
    assert len(set(v["style"] for v in a.p["history"])) == 3
    file = a.p["history"][1]["file"]
    a.do("restore", json={"file": file})
    assert a.p["current"] == file
    a.p["settings"]["audio"] = "Mute"
    a.save()
    a.do("preview")
    assert not a.p["history"][0]["audio"]
    a.do("ref", data={"files": (open(BASE / "silent.mp4", "rb"), "new.mp4")})
    a.do("restore", 400, json={"file": file})


def test_cancel_and_rebuild(monkeypatch):
    import app as server

    a = Client()
    a.load("silent.mp4")
    monkeypatch.setattr(server.pool, "submit", lambda *args: None)
    r = a.c.post(a.url + "/auto", headers=a.headers())
    a.refresh()
    assert r.json["job"]
    assert a.c.post(a.url + "/plan", headers=a.headers()).status_code == 409
    a.do("cancel")
    server.work(a.row["id"], r.json["job"], "auto")
    a.refresh()
    assert not a.p["history"] and a.row["status"] == "Cancelled"


def test_render_failure_recovery(monkeypatch):
    import backend.render as renderer

    a = Client()
    a.load("ref.mp4")
    a.do("plan")
    with monkeypatch.context() as patch:
        patch.setattr(renderer, "FF", "missing-ffmpeg-for-test")
        a.c.post(a.url + "/preview", headers=a.headers())
        for _ in range(100):
            s = a.c.get(a.url + "/status").json
            if not s["job"]:
                break
            time.sleep(0.05)
        assert s["status"].startswith("Failed") and not s["job"]
    a.refresh()
    a.do("preview")
    assert a.row["progress"] == 100


def test_account_project_lifecycle():
    a = Client()
    a.load("silent.mp4")
    old = a.url
    second = a.c.post(
        "/api/projects", headers=a.headers(), json=dict(title="Another")
    ).json["id"]
    assert not a.c.get("/api/" + second).json["state"]["assets"]
    assert a.c.post(old + "/delete", headers=a.headers()).status_code == 200
    assert (
        a.c.get(old).status_code == 404 and a.c.get("/api/" + second).status_code == 200
    )
