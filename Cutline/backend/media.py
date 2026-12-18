"""Local media validation, scene detection, sound analysis and shot selection."""

import os, subprocess, shutil, math, uuid
from functools import lru_cache
from pathlib import Path
import cv2 as cv
import numpy as np
from PIL import Image, ImageOps
import imageio_ffmpeg

FF = os.getenv("FFMPEG") or shutil.which("ffmpeg") or imageio_ffmpeg.get_ffmpeg_exe()
cv.setNumThreads(2)
FPS = 30
EFFECTS = [
    "cut",
    "dissolve",
    "flash",
    "fade",
    "slide left",
    "slide right",
    "zoom in",
    "zoom out",
]
STYLES = {
    "Reference": 1,
    "Cinematic": 1.28,
    "Fast cuts": 0.7,
    "Minimal": 1.08,
    "Travel": 0.9,
    "Social": 0.8,
    "Emotional": 1.35,
}
SIZES = {"Portrait": (9, 16), "Landscape": (16, 9), "Square": (1, 1)}


def uid():
    return uuid.uuid4().hex


def sound(path, seconds=180):
    r = subprocess.run(
        [
            FF,
            "-v",
            "error",
            "-nostdin",
            "-protocol_whitelist",
            "file,pipe",
            "-i",
            str(path),
            "-vn",
            "-t",
            str(seconds),
            "-ac",
            "1",
            "-ar",
            "8000",
            "-f",
            "s16le",
            "-",
        ],
        capture_output=True,
        timeout=80,
    )
    return (
        np.frombuffer(r.stdout, dtype="<i2").astype("float32") / 32768
        if not r.returncode
        else np.array([])
    )


def rhythm(path):
    samples = sound(path)
    if len(samples) < 160:
        return [], []
    rms = np.sqrt(
        np.mean(samples[: len(samples) // 160 * 160].reshape(-1, 160) ** 2, axis=1)
    )
    wave = [
        round(float(x.max() / max(rms.max(), 0.001)), 3)
        for x in np.array_split(rms, min(180, len(rms)))
    ]
    onset = np.diff(rms, prepend=0)
    threshold = max(0.008, np.percentile(onset, 90))
    beats = []
    for i, x in enumerate(onset):
        if (
            x > threshold
            and x == max(onset[max(0, i - 8) : i + 9])
            and (not beats or i / 50 - beats[-1] > 0.24)
        ):
            beats.append(i / 50)
    return wave, beats


def inspect(path, role, label):
    ext = path.suffix.lower()
    meta = dict(
        id=path.stem,
        file=path.name,
        name=label[:100],
        role=role,
        size=path.stat().st_size,
        start=0,
    )
    if role == "music":
        with path.open("rb") as f:
            header = f.read(16)
        if not (
            header.startswith((b"RIFF", b"ID3", b"OggS", b"fLaC", bytes([255])))
            or header[4:8] == b"ftyp"
        ):
            raise ValueError("Invalid audio container.")
        if ext not in (".wav", ".mp3", ".m4a", ".aac", ".flac", ".ogg") or not len(
            sound(path, 1)
        ):
            raise ValueError("Choose a playable music file.")
        return dict(meta, kind="audio")
    if ext in (".png", ".jpg", ".jpeg", ".webp") and role == "asset":
        with Image.open(path, formats=["JPEG", "PNG", "WEBP"]) as image:
            if image.width * image.height > 32000000:
                raise ValueError("Photo exceeds 32 megapixels.")
            image = ImageOps.exif_transpose(image).convert("RGB")
            frame = cv.cvtColor(np.asarray(image), cv.COLOR_RGB2BGR)
            image.save(path.with_suffix(".normalized.jpg"), quality=96)
        path.with_suffix(".normalized.jpg").replace(path)
        meta.update(kind="image", duration=0)
    elif ext in (".mp4", ".mov", ".avi", ".webm", ".mkv", ".m4v"):
        with path.open("rb") as f:
            head = f.read(16)
        if head[4:8] not in (
            b"ftyp",
            b"moov",
            b"wide",
            b"mdat",
            b"free",
        ) and not head.startswith((b"RIFF", bytes.fromhex("1a45dfa3"))):
            raise ValueError("Invalid video container.")
        cap = cv.VideoCapture(str(path))
        try:
            fps = cap.get(cv.CAP_PROP_FPS)
            length = cap.get(cv.CAP_PROP_FRAME_COUNT) / max(fps, 0.001)
            if (
                not 1 <= fps <= 240
                or not 0.2 <= length <= (180 if role == "ref" else 600)
                or cap.get(3) * cap.get(4) > 10000000
            ):
                raise ValueError(
                    "Use a readable video up to 4K, 3 min for references or 10 min for footage."
                )
            ok, frame = cap.read()
            if not ok:
                raise ValueError("Video could not be decoded.")
            meta.update(kind="video", duration=round(length, 4), fps=fps)
        finally:
            cap.release()
    else:
        raise ValueError(
            "Unsupported format. Use a video reference, and photos or videos for footage."
        )
    meta.update(w=frame.shape[1], h=frame.shape[0])
    thumb = cv.resize(
        frame,
        (240, max(1, min(480, int(240 * frame.shape[0] / frame.shape[1])))),
        interpolation=cv.INTER_AREA,
    )
    if not cv.imwrite(str(path.with_suffix(".jpg.thumb.jpg")), thumb):
        raise ValueError("Cannot write thumbnail.")
    return meta


@lru_cache(maxsize=1)
def semantic_model():
    from transformers import CLIPModel, AutoProcessor

    key = os.getenv("CLIP_MODEL", "openai/clip-vit-base-patch32")
    return CLIPModel.from_pretrained(key).eval(), AutoProcessor.from_pretrained(key)


def embedding(frame):
    import torch

    model, processor = semantic_model()
    with torch.inference_mode():
        vector = model.get_image_features(
            **processor(images=Image.fromarray(frame[:, :, ::-1]), return_tensors="pt")
        )
        return torch.nn.functional.normalize(vector, dim=-1)[0].numpy()


def feature(frame, previous, semantic):
    im = cv.resize(frame, (128, 72), interpolation=cv.INTER_AREA)
    gray = cv.cvtColor(im, cv.COLOR_BGR2GRAY)
    sharp = min(cv.Laplacian(gray, cv.CV_32F).var() / 480, 1)
    contrast = min(gray.std() / 54, 1)
    exposure = 1 - abs(gray.mean() - 128) / 128
    color = im.mean((0, 1))
    flow = (
        cv.phaseCorrelate(previous.astype("float32"), gray.astype("float32"))
        if previous is not None
        else ((0, 0), 0)
    )
    dx = flow[0][0] if flow[1] > 0.12 else 0
    return dict(
        color=color,
        motion=np.clip(dx / 8, -1, 1),
        quality=0.5 * sharp + 0.25 * contrast + 0.25 * exposure,
        layout=cv.resize(gray, (5, 4)).astype(float),
        vec=embedding(frame) if semantic else None,
    )


def samples(path, item, times, semantic, cache):
    key = (item["id"], semantic, tuple(times))
    if key not in cache:
        cache[key] = extract_samples(path, item, times, semantic)
    return cache[key]


def extract_samples(path, item, times, semantic):
    if item["kind"] == "image":
        return [(0, feature(cv.imread(str(path)), None, semantic))]
    cap = cv.VideoCapture(str(path))
    out = []
    try:
        for t in times:
            cap.set(cv.CAP_PROP_POS_FRAMES, int(t * item["fps"]))
            ok, f = cap.read()
            if not ok:
                continue
            prev = cv.cvtColor(cv.resize(f, (128, 72)), cv.COLOR_BGR2GRAY)
            for _ in range(min(4, int(item["fps"] * 0.12))):
                cap.grab()
            ok, f2 = cap.read()
            out.append((float(t), feature(f2 if ok else f, prev, semantic)))
    finally:
        cap.release()
    if not out:
        raise ValueError("No readable frames in " + item["name"])
    return out


def scenes(path, item):
    cap = cv.VideoCapture(str(path))
    bounds = [0.0]
    changes = []
    prev = None
    try:
        for i in range(round(item["duration"] * item["fps"])):
            if not cap.grab():
                break
            if i % max(1, round(item["fps"] / 10)):
                continue
            ok, frame = cap.retrieve()
            if not ok:
                continue
            now = cv.resize(frame, (80, 45), interpolation=cv.INTER_AREA)
            t = i / item["fps"]
            if prev is not None:
                delta = cv.absdiff(now, prev).mean()
                if (
                    t - bounds[-1] >= 0.36
                    and item["duration"] - t >= 0.35
                    and (delta > 34 or t - bounds[-1] >= 8)
                ):
                    bounds.append(t)
                    changes.append(
                        "flash"
                        if now.mean() > 230 and delta > 90
                        else "cut" if delta > 65 else "dissolve"
                    )
            prev = now
    finally:
        cap.release()
    if len(bounds) > 90:
        bounds = bounds[:: math.ceil(len(bounds) / 90)]
        changes = ["cut"] * len(bounds)
    return bounds + [item["duration"]], ["cut"] + changes


def plan(root, p, report, cache=None):
    if cache is None:
        cache = {}
    opt = p["settings"]
    ref = p["ref"]
    path = root / ref["file"]
    semantic = opt["semantic"]
    report(6, "Detecting scenes")
    if "bounds" not in cache:
        cache["bounds"] = scenes(path, ref)
    bounds, changes = cache["bounds"]
    track = audio(root, p)
    wave, beats = rhythm(track) if track else ([], [])
    if opt["audio"] == "Music" and wave:
        length = len(sound(track)) / 8000
        beats = sorted(
            [
                b + k * length
                for k in range(min(500, math.ceil(180 / max(0.25, length))))
                for b in beats
                if b + k * length < 180
            ]
        )
    targets = samples(
        path, ref, [(a + b) / 2 for a, b in zip(bounds, bounds[1:])], semantic, cache
    )
    pool = []
    for n, a in enumerate(p["assets"]):
        report(20 + int(n * 65 / len(p["assets"])), "Scoring " + a["name"])
        times = np.linspace(
            0, max(0, a["duration"] - 0.4), min(12, 1 + int(a["duration"]))
        )
        pool.extend(
            (a, t, f) for t, f in samples(root / a["file"], a, times, semantic, cache)
        )
    strength = opt["strength"] / 100
    timeline = []
    used = {}
    elapsed = 0
    style = opt["style"]
    lengths = np.diff(bounds)
    for i, d in enumerate(lengths):
        target = targets[min(i, len(targets) - 1)][1]
        duration = float(
            (strength * d + (1 - strength) * np.mean(lengths)) * STYLES[style]
        )
        if beats and opt["sync"] and i < len(lengths) - 1:
            nearest = min(beats, key=lambda v: abs(v - elapsed - duration))
            if abs(nearest - elapsed - duration) < min(0.19, duration * 0.25):
                duration = nearest - elapsed
        duration = round(max(0.2, min(12, duration, 180 - elapsed)) * FPS) / FPS

        def score(row):
            a, t, f = row
            color = 1 - abs(f["color"] - target["color"]).mean() / 255
            motion = 1 - abs(f["motion"] - target["motion"]) / 2
            layout = 1 - abs(f["layout"] - target["layout"]).mean() / 255
            match = 0.45 * color + 0.25 * motion + 0.3 * layout
            if semantic:
                match = 0.4 * match + 0.6 * max(0, float(f["vec"] @ target["vec"]))
            fit = 1 if not a["duration"] else min(1, (a["duration"] - t) / duration)
            return (
                (0.22 + 0.48 * strength) * match
                + (0.63 - 0.48 * strength) * f["quality"]
                + 0.15 * fit
                - 0.32 * used.get(a["id"], 0)
                - (0.22 if timeline and timeline[-1]["asset"] == a["id"] else 0)
            )

        a, t, f = max(pool, key=score)
        used[a["id"]] = used.get(a["id"], 0) + 1
        effect = changes[i] if i else "cut"
        if i and style != "Reference":
            effect = {
                "Cinematic": "dissolve",
                "Minimal": "cut",
                "Travel": "slide left",
                "Social": "zoom in",
                "Emotional": "fade",
                "Fast cuts": "cut",
            }[style]
        motion = (
            "left"
            if target["motion"] < -0.08
            else (
                "right"
                if target["motion"] > 0.08
                else "push" if style != "Minimal" else "still"
            )
        )
        color = round(float(100 * (1 - abs(f["color"] - target["color"]).mean() / 255)))
        reason = f"Color {color}% · quality {round(float(f['quality']*100))}%"
        if semantic:
            reason += f" · CLIP cosine {float(f['vec']@target['vec']):.2f}"
        timeline.append(
            dict(
                asset=a["id"],
                start=round(t, 3),
                duration=round(duration, 4),
                effect=effect,
                blend=0.35,
                motion=motion,
                text="",
                tint=[int(x) for x in np.clip(target["color"] - f["color"], -45, 45)],
                reason=reason,
            )
        )
        elapsed += duration
        if elapsed >= 179.8:
            break
    p.update(
        timeline=timeline,
        profile=dict(
            lengths=np.round(lengths, 3).tolist(),
            changes=changes[: len(lengths)],
            beats=beats[:800],
            wave=wave,
            style=style,
            semantic=semantic,
        ),
    )
    if opt["speech"] and "captions" in cache:
        p["profile"]["captions"] = cache["captions"]
    elif opt["speech"]:
        if not track or not wave:
            raise ValueError("Select a track with speech first.")
        report(91, "Transcribing speech")
        from faster_whisper import WhisperModel

        segments, _ = WhisperModel(
            "base", device="cpu", compute_type="int8"
        ).transcribe(str(track), vad_filter=True, clip_timestamps="0,180")
        p["profile"]["captions"] = [
            dict(start=s.start, end=s.end, text=s.text.strip())
            for s in segments
            if s.start < 180
        ]
        cache["captions"] = p["profile"]["captions"]
    if opt["ocr"]:
        report(94, "Reading reference text")
        import pytesseract

        cap = cv.VideoCapture(str(path))
        try:
            for i, c in enumerate(timeline):
                cap.set(0, (bounds[i] + bounds[i + 1]) * 500)
                ok, frame = cap.read()
                if ok:
                    c["text"] = " ".join(
                        pytesseract.image_to_string(
                            cv.resize(
                                frame,
                                (
                                    640,
                                    max(80, min(1200, int(640 * ref["h"] / ref["w"]))),
                                ),
                            ),
                            timeout=10,
                        ).split()
                    )[:100]
        finally:
            cap.release()


def audio(root, p):
    key = {"Reference": "ref", "Music": "music", "Mute": None}[p["settings"]["audio"]]
    return root / p[key]["file"] if key and p.get(key) else None
