"""Bounded-memory frame pipeline. Every clip occupies its exact frame count."""

from .media import FF, FPS, SIZES, audio, sound, uid
from PIL import Image, ImageDraw, ImageFont
import cv2 as cv
import numpy as np
import subprocess, os, time


def frames(path, a, c, w, h, n):
    video = a["kind"] == "video"
    cap = cv.VideoCapture(str(path)) if video else None
    try:
        if video:
            cap.set(cv.CAP_PROP_POS_FRAMES, round(c["start"] * a["fps"]))
        else:
            frame = cv.imread(str(path))
        pos = -1
        for i in range(n):
            if video:
                wanted = int(i * a["fps"] / FPS)
                while pos < wanted:
                    ok, f = cap.read()
                    if not ok:
                        cap.set(cv.CAP_PROP_POS_FRAMES, 0)
                        ok, f = cap.read()
                        if not ok:
                            raise ValueError("Unreadable clip " + a["name"])
                    frame = f
                    pos += 1
            t = i / max(n - 1, 1)
            m = c["motion"]
            z = 1
            if m == "push":
                z += 0.12 * t
            if m in ["left", "right"]:
                z = 1.15
            phase = min(1, i / max(1, c["blend"] * FPS))
            if c["effect"] == "zoom in":
                z *= 1 + 0.24 * (1 - phase)
            if c["effect"] == "zoom out":
                z *= 1 + 0.24 * phase
            H, W = frame.shape[:2]
            scale = max(w / W, h / H) * z
            x = (W * scale - w) * 0.5
            if m in ["left", "right"]:
                x += min(x, w * 0.1) * (2 * t - 1) * (1 if m == "left" else -1)
            mat = np.float32([[scale, 0, -x], [0, scale, -(H * scale - h) * 0.5]])
            yield cv.warpAffine(frame, mat, (w, h), borderMode=cv.BORDER_REPLICATE)
    finally:
        if cap:
            cap.release()


def title(text, w, h):
    for name in [
        os.getenv("FONT_PATH", "DejaVuSans-Bold.ttf"),
        "arialbd.ttf",
        "/System/Library/Fonts/Supplemental/Arial Bold.ttf",
    ]:
        try:
            font = ImageFont.truetype(name, max(16, w // 22))
            break
        except OSError:
            font = None
    if not font:
        font = ImageFont.load_default(size=w // 22)
    lines = [""]
    for ch in text[:150]:
        if font.getlength(lines[-1] + ch) > w * 0.81:
            lines.append("")
        lines[-1] += ch
    im = Image.new("RGBA", (w, min(h, int((len(lines) + 0.6) * w / 16))))
    draw = ImageDraw.Draw(im)
    draw.multiline_text(
        (w // 2, im.height // 2),
        "\n".join(lines),
        font=font,
        fill="white",
        anchor="mm",
        align="center",
        stroke_width=max(1, w // 400),
        stroke_fill="black",
    )
    a = np.asarray(im)
    return a[:, :, :3][:, :, ::-1], a[:, :, 3:] / 255


def render(root, p, report, preview=False):
    opt = p["settings"]
    timeline = p["timeline"]
    assets = {a["id"]: a for a in p["assets"]}
    counts = [round(c["duration"] * FPS) for c in timeline]
    total = sum(counts)
    if not 1 <= total <= 180 * FPS:
        raise ValueError("Keep the timeline between 1 frame and 3 minutes.")
    short = 360 if preview else opt["resolution"]
    r, s = SIZES[opt["format"]]
    w, h = [2 * round(short * x / min(r, s) / 2) for x in (r, s)]
    track = audio(root, p)
    report(3, "Preparing audio")
    has = track is not None and bool(len(sound(track)))
    file = uid() + ".mp4"
    tmp = root / ("partial-" + file)
    args = [
        FF,
        "-v",
        "error",
        "-y",
        "-f",
        "rawvideo",
        "-pix_fmt",
        "bgr24",
        "-s",
        f"{w}x{h}",
        "-r",
        str(FPS),
        "-i",
        "pipe:0",
    ]
    if has:
        args += [
            "-stream_loop",
            "-1",
            "-protocol_whitelist",
            "file,pipe",
            "-i",
            str(track),
            "-map",
            "0:v",
            "-map",
            "1:a:0",
            "-af",
            f"volume={opt['volume']/100},afade=t=out:st={max(0,total/FPS-.18)}:d=0.18",
            "-c:a",
            "aac",
            "-b:a",
            "160k",
        ]
    args += [
        "-t",
        str(total / FPS),
        "-c:v",
        "libx264",
        "-threads",
        "3",
        "-preset",
        "veryfast",
        "-crf",
        "25" if preview else "18",
        "-pix_fmt",
        "yuv420p",
        "-movflags",
        "+faststart",
        str(tmp),
    ]
    proc = subprocess.Popen(args, stdin=subprocess.PIPE)
    prev = None
    k = 0
    last = -1
    label = None
    handle = None
    old = None
    try:
        for c, n in zip(timeline, counts):
            a = assets[c["asset"]]
            blend = min(n, max(1, round(c["blend"] * FPS)))
            tint = tuple(float(t * opt["grade"] / 100) for t in c["tint"])
            # Extend outgoing video into the transition without moving cut times.
            if (
                old
                and old[0]["kind"] == "video"
                and c["effect"] in ("dissolve", "slide left", "slide right", "fade")
            ):
                prev_a, prev_c, prev_n = old
                continuation = dict(
                    prev_c,
                    start=(prev_c["start"] + prev_n / FPS) % prev_a["duration"],
                    motion="still",
                    effect="cut",
                )
                handle = frames(
                    root / prev_a["file"], prev_a, continuation, w, h, blend
                )
            for j, f in enumerate(frames(root / a["file"], a, c, w, h, n)):
                if opt["grade"]:
                    f = cv.add(f, (*tint, 0))
                if prev is not None and j < blend:
                    if handle:
                        prev = next(handle)
                        if opt["grade"]:
                            prev = cv.add(prev, (*old_tint, 0))
                    t = (j + 1) / blend
                    fx = c["effect"]
                    if fx == "dissolve":
                        f = cv.addWeighted(prev, 1 - t, f, t, 0)
                    if fx == "fade":
                        f = cv.convertScaleAbs(
                            prev if t < 0.5 else f, alpha=abs(2 * t - 1)
                        )
                    if fx == "flash" and j < 3:
                        f = cv.addWeighted(f, 1, np.ones_like(f), 0, 205 * (1 - j / 3))
                    if fx.startswith("slide"):
                        x = round(w * t)
                        f = (
                            np.hstack((prev[:, x:], f[:, :x]))
                            if fx.endswith("left")
                            else np.hstack((f[:, w - x :], prev[:, : w - x]))
                        )
                if j == n - 1:
                    prev = f.copy()
                txt = c["text"] or next(
                    (
                        v["text"]
                        for v in p["profile"].get("captions", [])
                        if v["start"] <= k / FPS < v["end"]
                    ),
                    "",
                )
                if txt:
                    if label != txt:
                        rgb, alpha = title(txt, w, h)
                        label = txt
                    top = max(0, int(0.83 * h) - len(rgb) // 2)
                    top = min(top, h - len(rgb))
                    part = f[top : top + len(rgb)]
                    part[:] = part * (1 - alpha) + rgb * alpha
                proc.stdin.write(f.tobytes())
                k += 1
                percent = 5 + int(92 * k / total)
                if percent != last:
                    report(percent, "Encoding frames")
                    last = percent
            if handle:
                handle.close()
                handle = None
            old = (a, c, n)
            old_tint = tint
        proc.stdin.close()
        if proc.wait(timeout=120):
            raise ValueError("FFmpeg could not finish the export.")
        tmp.replace(root / file)
    finally:
        if handle:
            handle.close()
        if proc.poll() is None:
            proc.kill()
            proc.wait()
        tmp.unlink(missing_ok=True)
    p["current"] = file
    p["history"].insert(
        0,
        dict(
            file=file,
            seconds=round(total / FPS, 2),
            width=w,
            height=h,
            audio=has,
            preview=preview,
            date=int(time.time()),
            size=(root / file).stat().st_size,
            style=p["profile"].get("style", "Manual"),
            timeline=timeline,
            settings=opt,
            ref=p["ref"]["id"],
            music=(p.get("music") or {}).get("id"),
            profile=p["profile"],
        ),
    )
