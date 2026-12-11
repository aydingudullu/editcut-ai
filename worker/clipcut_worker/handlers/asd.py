"""Active speaker detection with an LR-ASD (or TalkNet-ASD) checkout.

Neither project ships as a pip package. Clone one of them, install its
requirements and download its weights, then point LRASD_DIR at the folder that
holds Columbia_test.py. Both repos write the same pywork/tracks.pckl and
pywork/scores.pckl files, which this handler turns into normalised face tracks.
"""

from __future__ import annotations

import os
import pickle
import shutil
import subprocess
import sys

from ..errors import JobCancelled, JobError
from ..media import probe
from . import JobContext

TRACK_FPS = 25.0  # Columbia_test.py resamples the video to 25 fps


def tracks_from_pickles(tracks: list, scores: list, width: int, height: int, sample_fps: float) -> list[dict]:
    """Normalised boxes in 0..1, one sample every 1/sample_fps seconds, with a speaking score."""
    step = max(1, int(round(TRACK_FPS / max(1.0, sample_fps))))
    out = []
    for i, tr in enumerate(tracks):
        track = tr.get("track", tr)
        frames = list(track["frame"])
        boxes = track["bbox"]
        sc = list(scores[i]) if i < len(scores) else []
        samples = []
        for j in range(0, len(frames), step):
            x1, y1, x2, y2 = (float(v) for v in boxes[j])
            # Scores are a smoothed logit per frame; average a short window.
            window = sc[max(0, j - 2) : j + 3] if sc else []
            s = sum(window) / len(window) if window else 0.0
            samples.append({
                "t": round(float(frames[j]) / TRACK_FPS, 3),
                "x": round(max(0.0, x1) / width, 4),
                "y": round(max(0.0, y1) / height, 4),
                "w": round(max(1.0, x2 - x1) / width, 4),
                "h": round(max(1.0, y2 - y1) / height, 4),
                "score": round(float(s), 3),
                "speaking": bool(s > 0),
            })
        if samples:
            out.append({"id": f"face_{i + 1}", "samples": samples})
    return out


def handle(ctx: JobContext) -> dict:
    repo = os.environ.get("LRASD_DIR", "")
    script = os.path.join(repo, "Columbia_test.py")
    if not os.path.isfile(script):
        raise JobError("LRASD_DIR is not set to an LR-ASD or TalkNet-ASD checkout on this worker.")
    p = probe(ctx.input_path)
    if not p.has_video or not p.width:
        raise JobError("The media has no video track.")
    folder = os.path.join(ctx.workdir, "asd")
    os.makedirs(folder, exist_ok=True)
    ext = os.path.splitext(ctx.input_path)[1] or ".mp4"
    shutil.copyfile(ctx.input_path, os.path.join(folder, "clip" + ext))

    ctx.report(0.05, "Finding faces and speakers")
    proc = subprocess.Popen(
        [os.environ.get("LRASD_PYTHON", sys.executable), script, "--videoName", "clip", "--videoFolder", folder],
        cwd=repo,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.PIPE,
        text=True,
    )
    while True:
        try:
            _, err = proc.communicate(timeout=10)
            break
        except subprocess.TimeoutExpired:
            if ctx.cancelled():
                proc.kill()
                raise JobCancelled()
            ctx.report(0.5, "Finding faces and speakers")
    if proc.returncode != 0:
        raise JobError(f"Active speaker detection failed: {(err or '')[-400:]}")

    work = os.path.join(folder, "clip", "pywork")
    try:
        with open(os.path.join(work, "tracks.pckl"), "rb") as f:
            tracks = pickle.load(f)  # written by our own subprocess just now
        with open(os.path.join(work, "scores.pckl"), "rb") as f:
            scores = pickle.load(f)
    except OSError as e:
        raise JobError(f"Active speaker detection wrote no results: {e}") from None
    return {
        "engine": os.path.basename(os.path.normpath(repo)),
        "fps": TRACK_FPS,
        "tracks": tracks_from_pickles(tracks, scores, p.width, p.height, float(ctx.options.get("sampleFps", 25))),
    }
