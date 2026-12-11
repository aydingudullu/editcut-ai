"""Shot boundaries: PySceneDetect when installed, FFmpeg's scdet filter otherwise."""

from __future__ import annotations

import re
import subprocess

from ..errors import JobCancelled, JobError
from ..media import FFMPEG, probe
from ..merge import scenes_from_cuts
from . import JobContext, _has

_PTS = re.compile(r"lavfi\.scd\.time:\s*([\d.]+)")


def ffmpeg_cuts(path: str, threshold: float, ctx: JobContext | None = None) -> list[float]:
    # PySceneDetect's ContentDetector threshold (default 27) is on a 0-255 delta;
    # scdet scores 0-100. These two land on similar cuts for ordinary footage.
    scd = max(3.0, min(60.0, threshold * 0.37))
    proc = subprocess.Popen(
        [FFMPEG, "-nostdin", "-hide_banner", "-i", path, "-an", "-vf", f"scdet=threshold={scd:.2f}", "-f", "null", "-"],
        stdout=subprocess.DEVNULL,
        stderr=subprocess.PIPE,
        text=True,
    )
    cuts = []
    assert proc.stderr
    for line in proc.stderr:
        if ctx and ctx.cancelled():
            proc.kill()
            raise JobCancelled()
        m = _PTS.search(line)
        if m:
            cuts.append(float(m.group(1)))
    if proc.wait() != 0:
        raise JobError("ffmpeg scene detection failed.")
    return cuts


def pyscenedetect_cuts(path: str, threshold: float) -> list[float]:
    from scenedetect import ContentDetector, detect

    scenes = detect(path, ContentDetector(threshold=threshold))
    return [s[0].get_seconds() for s in scenes[1:]]


def handle(ctx: JobContext) -> dict:
    p = probe(ctx.input_path)
    if not p.has_video:
        raise JobError("The media has no video track.")
    threshold = float(ctx.options.get("threshold", 27))
    min_scene = float(ctx.options.get("minSceneSec", 0.6))
    ctx.report(0.05, "Finding shots")
    engine = "ffmpeg-scdet"
    if _has("scenedetect"):
        try:
            cuts = pyscenedetect_cuts(ctx.input_path, threshold)
            engine = "pyscenedetect"
        except Exception as e:
            ctx.warnings.append(f"PySceneDetect failed, used ffmpeg instead: {e}")
            cuts = ffmpeg_cuts(ctx.input_path, threshold, ctx)
    else:
        cuts = ffmpeg_cuts(ctx.input_path, threshold, ctx)
    return {"engine": engine, "duration": round(p.duration, 3), "scenes": scenes_from_cuts(cuts, p.duration, min_scene)}
