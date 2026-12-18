import os, time, shutil, secrets, logging
from pathlib import Path

from concurrent.futures import ThreadPoolExecutor
from flask import Flask, request, session, send_from_directory, render_template, abort
from werkzeug.security import generate_password_hash, check_password_hash
from werkzeug.exceptions import HTTPException
import sqlalchemy as db
from backend.media import uid, inspect, plan, SIZES, STYLES, EFFECTS
from backend.render import render

ROOT = Path(os.getenv("DATA_DIR", Path(__file__).parent / "data")).resolve()
ROOT.mkdir(parents=True, exist_ok=True)
secret = ROOT / "session.key"
if not secret.exists():
    try:
        with secret.open("x") as f:
            f.write(secrets.token_hex(32))
    except FileExistsError:
        pass
app = Flask(__name__)
app.config["SESSION_COOKIE_NAME"]="cutline_v5"
app.config.update(
    SECRET_KEY=os.getenv("SECRET_KEY") or secret.read_text(),
    MAX_CONTENT_LENGTH=512 * 1024**2,
    SESSION_COOKIE_HTTPONLY=True,
    SESSION_COOKIE_SAMESITE="Lax",
    SESSION_COOKIE_SECURE=os.getenv("HTTPS") == "1",
)
engine = db.create_engine(
    os.getenv("DATABASE_URL", f"sqlite:///{ROOT}/editor.db"), pool_pre_ping=True
)
meta = db.MetaData()
C = db.Column
users = db.Table(
    "accounts", meta, C("name", db.String, primary_key=True), C("password", db.String)
)
projects = db.Table(
    "projects",
    meta,
    C("id", db.String, primary_key=True),
    C("owner", db.String, index=True),
    C("title", db.String),
    C("rev", db.Integer),
    C("state", db.JSON),
    C("job", db.String),
    C("progress", db.Integer),
    C("status", db.String),
    C("updated", db.Float),
)
meta.create_all(engine)
pool = ThreadPoolExecutor(max_workers=2)
defaults = dict(
    style="Reference",
    format="Portrait",
    resolution=720,
    strength=90,
    volume=90,
    grade=25,
    audio="Reference",
    sync=True,
    semantic=False,
    speech=False,
    ocr=False,
)


def fresh():
    return dict(
        ref=None,
        assets=[],
        music=None,
        timeline=[],
        profile={},
        history=[],
        current=None,
        settings=defaults.copy(),
    )


def query(stmt):
    with engine.connect() as c:
        return [dict(r) for r in c.execute(stmt).mappings()]


def write(stmt):
    with engine.begin() as c:
        return c.execute(stmt).rowcount


def token():
    return session.setdefault("csrf", uid())


@app.before_request
def guard():
    if request.method == "POST" and (
        not session.get("csrf") or request.headers.get("X-CSRF") != session["csrf"]
    ):
        abort(403, "Session expired. Refresh the page.")
    if request.path.startswith(("/api/", "/files/")) and not session.get("user"):
        abort(401, "Please sign in.")


@app.after_request
def headers(r):
    r.headers["X-Content-Type-Options"] = "nosniff"
    r.headers["Cache-Control"] = "private, no-store"
    r.headers["Content-Security-Policy"] = (
        "default-src 'self'; img-src 'self' blob:; media-src 'self' blob:; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; object-src 'none'"
    )
    return r


@app.errorhandler(Exception)
def failure(e):
    if isinstance(e, HTTPException):
        return {"error": e.description}, e.code
    if isinstance(e, (ValueError, KeyError, TypeError)):
        return {"error": str(e)[:220] or "Invalid input"}, 400
    app.logger.exception("Request failed")
    return {"error": "Operation failed. Check disk space and server logs."}, 500


@app.get("/")
def home():
    return render_template(
        "index.html",
        csrf=token(),
        user=session.get("user", ""),
        styles=list(STYLES),
        effects=EFFECTS,
    )


@app.post("/auth/<action>")
def login(action):
    if action == "logout":
        session.clear()
        return {}
    name = request.json["name"].strip().lower()
    pw = request.json["password"]
    if not 2 <= len(name) <= 40 or not 8 <= len(pw) <= 128:
        raise ValueError(
            "Use 2–40 characters for your name and 8–128 for your password."
        )
    if action == "register":
        try:
            write(users.insert().values(name=name, password=generate_password_hash(pw)))
        except db.exc.IntegrityError:
            abort(409, "Name already in use.")
    elif action == "login":
        found = query(users.select().where(users.c.name == name))
        if not found or not check_password_hash(found[0]["password"], pw):
            abort(401, "Check your username and password.")
    else:
        abort(404)
    session.clear()
    session["user"] = name
    return {"token": token()}


@app.route("/api/projects", methods=["GET", "POST"])
def listing():
    owner = session["user"]
    if request.method == "GET":
        rows = query(db.select(projects.c.id, projects.c.title, projects.c.updated, projects.c.state, projects.c.job).where(projects.c.owner == owner).order_by(projects.c.updated.desc()))
        for item in rows:
            state = item.pop("state")
            first = next(iter(state["timeline"]), {})
            cover = next((a for a in state["assets"] if a["id"] == first.get("asset")), state["ref"] or next(iter(state["assets"]), None))
            item.update(cover=cover["id"]+".jpg.thumb.jpg" if cover else None,
                     seconds=round(sum(c["duration"] for c in state["timeline"]),1),
                     shots=len(state["timeline"]), versions=len(state["history"]),
                     format=state["settings"]["format"], running=bool(item.pop("job")))
        return dict(items=rows)
    title = request.json["title"].strip()[:80]
    if not title:
        raise ValueError("Give your project a name.")
    key = uid()
    (ROOT / key).mkdir()
    write(
        projects.insert().values(
            id=key,
            title=title,
            owner=owner,
            rev=1,
            state=fresh(),
            job="",
            status="Ready",
            progress=0,
            updated=time.time(),
        )
    )
    return dict(id=key)


def get(key):
    found = query(
        projects.select().where(
            projects.c.id == key, projects.c.owner == session["user"]
        )
    )
    if not found:
        abort(404)
    return found[0]


@app.get("/files/<key>/<name>")
def media(key, name):
    p = get(key)["state"]
    allowed = {h["file"] for h in p["history"]}
    for a in [p["ref"], p["music"], *p["assets"]]:
        if a:
            allowed.update([a["file"], a["id"] + ".jpg.thumb.jpg"])
    if name not in allowed:
        abort(404)
    return send_from_directory(
        ROOT / key,
        name,
        conditional=True,
        as_attachment="download" in request.args,
        mimetype=(
            "image/jpeg"
            if any(a["kind"] == "image" and a["file"] == name for a in p["assets"])
            else None
        ),
    )


def validate(p):
    s = p["settings"]
    if s.keys() != defaults.keys():
        raise ValueError("Incomplete settings.")
    for k, vals in dict(
        style=STYLES,
        format=SIZES,
        audio=["Music", "Reference", "Mute"],
        resolution=[540, 720, 1080],
    ).items():
        if s[k] not in vals:
            raise ValueError("Invalid " + k)
    for k in ["speech", "sync", "semantic", "ocr"]:
        if type(s[k]) != bool:
            raise ValueError("Invalid switch")
    for k in ["volume", "strength", "grade"]:
        if type(s[k]) != int or not 0 <= s[k] <= 100:
            raise ValueError("Use values from 0 to 100.")
    if s["audio"] == "Music" and not p["music"]:
        raise ValueError("Add a music file first.")
    clips = p["timeline"]
    if len(clips) > 120:
        raise ValueError("Maximum 120 clips.")
    assets = {a["id"]: a for a in p["assets"]}
    for c in clips:
        a = assets[c["asset"]]
        if (
            c["effect"] not in EFFECTS
            or c["motion"] not in ["left", "right", "still", "push"]
            or not isinstance(c["text"], str)
            or len(c["text"]) > 150
        ):
            raise ValueError("Invalid clip settings.")
        if len(c["tint"]) != 3 or not all(
            type(x) == int and -45 <= x <= 45 for x in c["tint"]
        ):
            raise ValueError("Invalid color adjustment.")
        if not isinstance(c.get("reason"), str) or len(c["reason"]) > 200:
            raise ValueError("Invalid shot description.")
        if (
            not 0 <= c["start"] <= max(0, a["duration"] - 0.05)
            or not 0.2 <= c["duration"] <= 30
            or not 0.05 <= c["blend"] <= 2
        ):
            raise ValueError(
                "Check source start, duration (0.2–30s) and transition (0.05–2s)."
            )
        c["duration"] = round(round(c["duration"] * 30) / 30, 4)
    if sum(round(c["duration"] * 30) for c in clips) > 5400:
        raise ValueError("Maximum length is 3 minutes.")


def job_update(key, expected, **kw):
    return write(
        projects.update()
        .where(projects.c.id == key, projects.c.job == expected)
        .values(updated=time.time(), **kw)
    )


def work(key, job, mode):
    def report(progress, status):
        if not job_update(key, job, progress=progress, status=status):
            raise InterruptedError()

    originals = None
    try:
        row = query(
            projects.select().where(projects.c.id == key, projects.c.job == job)
        )
        if not row:
            return
        p = row[0]["state"]
        originals = len(p["history"])
        if mode == "variants":
            cache = {}
            original = p["settings"]["style"]
            styles = list(
                dict.fromkeys([original, "Cinematic", "Fast cuts", "Travel"])
            )[:3]
            for i, style in enumerate(reversed(styles)):

                def progress(n, t):
                    report(int((100 * i + n) / 3), style + " · " + t)

                p["settings"] = dict(p["settings"], style=style)
                plan(ROOT / key, p, lambda n, t: progress(n * 0.45, t), cache)
                validate(p)
                render(ROOT / key, p, lambda n, t: progress(45 + n * 0.55, t), True)
        if mode in ["plan", "auto"]:
            plan(ROOT / key, p, lambda n, t: report(n // 2 if mode == "auto" else n, t))
            p["current"] = None
        validate(p)
        if mode not in ["plan", "variants"]:
            render(
                ROOT / key,
                p,
                lambda n, t: report(50 + n // 2 if mode == "auto" else n, t),
                mode != "export",
            )
        if job_update(
            key,
            job,
            state=p,
            status="Complete",
            progress=100,
            job="",
            rev=projects.c.rev + 1,
        ):
            originals = None
    except InterruptedError:
        pass
    except Exception as e:
        logging.exception("Job failed")
        message = (
            str(e)
            if isinstance(e, ValueError)
            else "Check media, FFmpeg and available disk space."
        )
        if (
            isinstance(e, ImportError)
            or originals is not None
            and any(p["settings"][k] for k in ("semantic", "ocr", "speech"))
        ):
            message = "Check optional AI packages, models and Tesseract, or disable those options."
        job_update(key, job, job="", progress=0, status="Failed. " + message[:180])
    finally:
        if originals is not None:
            for item in p["history"][: len(p["history"]) - originals]:
                (ROOT / key / item["file"]).unlink(missing_ok=True)


@app.get("/api/<key>/status")
def status(key):
    cols = projects.c
    data = query(
        db.select(cols.job, cols.progress, cols.status).where(
            cols.id == key, cols.owner == session["user"]
        )
    )
    if not data:
        abort(404)
    return data[0]


@app.get("/api/<key>")
def project(key):
    row = get(key)
    for version in row["state"]["history"]:
        for k in ["timeline", "settings", "profile"]:
            version.pop(k, None)
    return row


@app.post("/api/<key>/<action>")
def update(key, action):
    row = get(key)
    p = row["state"]
    root = ROOT / key
    check = (
        (projects.c.id == key)
        & (projects.c.rev == row["rev"])
        & (projects.c.job == row["job"])
    )
    if str(row["rev"]) != request.headers.get("X-Revision"):
        abort(409, "Project changed. Reload to continue.")
    if action == "cancel" and row["job"]:
        job_update(
            key, row["job"], job="", status="Cancelled", progress=0, rev=row["rev"] + 1
        )
        return project(key)
    if row["job"]:
        abort(409, "A task is running.")
    if action == "rename":
        title = request.json["title"].strip()
        if not 1 <= len(title) <= 80:
            raise ValueError("Enter a title up to 80 characters.")
        if not write(projects.update().where(check).values(title=title,updated=time.time(),rev=row["rev"]+1)):
            abort(409)
        return project(key)
    if action == "delete":
        if not write(projects.delete().where(check)):
            abort(409)
        shutil.rmtree(root, ignore_errors=True)
        return {}
    new = []
    remove = []
    job = ""
    try:
        if action in ["asset", "music", "ref"]:
            if (
                not shutil.disk_usage(root).free
                > (request.content_length or 0) + 100 * 1024**2
            ):
                raise ValueError("Free more disk space before uploading.")
            files = request.files.getlist("files")
            if not files or len(files) > (
                60 - len(p["assets"]) if action == "asset" else 1
            ):
                raise ValueError(
                    "Choose one reference or music file and up to 60 assets."
                )
            for f in files:
                ext = Path(f.filename).suffix.lower()
                if len(ext) > 6 or not ext[1:].isalnum():
                    raise ValueError("Invalid extension.")
                path = root / (uid() + ext)
                new.extend(
                    [
                        path,
                        path.with_suffix(".jpg.thumb.jpg"),
                        path.with_suffix(".normalized.jpg"),
                    ]
                )
                f.save(path)
                try:
                    a = inspect(path, action, Path(f.filename).name)
                except (OSError, RuntimeError) as e:
                    raise ValueError("Check that the file is valid.") from e
                if action == "asset":
                    p["assets"].append(a)
                else:
                    if p[action]:
                        remove.append(p[action])
                    p[action] = a
            if action == "music":
                p["settings"]["audio"] = "Music"
            if action == "ref":
                p.update(timeline=[], profile={})
            elif action == "music":
                p["profile"] = {}
            p["current"] = None
        elif action == "remove":
            remove = [a for a in p["assets"] if a["id"] == request.json["id"]]
            p["assets"] = [a for a in p["assets"] if a not in remove]
            p["timeline"] = [
                c for c in p["timeline"] if c["asset"] != request.json["id"]
            ]
            p["current"] = None
        elif action == "save":
            settings = request.json["settings"]
            clips = request.json["timeline"]
            if p["settings"] != settings or p["timeline"] != clips:
                p["current"] = None
            if any(settings[k] != p["settings"][k] for k in ["audio", "speech"]):
                p["profile"] = {}
            p.update(settings=settings, timeline=clips)
            validate(p)
        elif action == "restore":
            h = next(
                (h for h in p["history"] if h["file"] == request.json["file"]), None
            )
            if (
                not h
                or h["ref"] != p["ref"]["id"]
                or (
                    h["settings"]["audio"] == "Music"
                    and h["music"] != (p.get("music") or {}).get("id")
                )
                or not all(
                    any(a["id"] == c["asset"] for a in p["assets"])
                    for c in h["timeline"]
                )
            ):
                raise ValueError(
                    "Source files changed. This version is available for playback and download only."
                )
            p.update(
                timeline=h["timeline"],
                settings=h["settings"],
                profile=h["profile"],
                current=h["file"],
            )
            validate(p)
        elif action in ["preview", "plan", "auto", "export", "variants"]:
            if not p["assets"] or not p["ref"]:
                raise ValueError("Add a reference video and at least one asset.")
            if action in ["preview", "export"] and not p["timeline"]:
                raise ValueError("Build a timeline first.")
            validate(p)
            job = uid()
        else:
            abort(404)
        if not write(
            projects.update()
            .where(check)
            .values(
                state=p,
                rev=row["rev"] + 1,
                job=job,
                updated=time.time(),
                progress=0,
                status="Queued" if job else "Saved",
            )
        ):
            abort(409, "Project changed. Reload.")
    except Exception:
        for f in new:
            f.unlink(missing_ok=True)
        raise
    for a in remove:
        (root / a["file"]).unlink(missing_ok=True)
        (root / (a["id"] + ".jpg.thumb.jpg")).unlink(missing_ok=True)
    if job:
        try:
            if os.getenv("REDIS_URL"):
                from redis import Redis
                from rq import Queue

                Queue(
                    connection=Redis.from_url(os.environ["REDIS_URL"]),
                    default_timeout=3600,
                ).enqueue("app.work", key, job, action)
            else:
                pool.submit(work, key, job, action)
        except Exception:
            job_update(key, job, job="", status="Failed. Check job queue.")
            raise
    return project(key)


if __name__ == "__main__":
    app.run(
        host="127.0.0.1",
        port=int(os.getenv("PORT", "5055")),
        debug=False,
        threaded=True,
    )
