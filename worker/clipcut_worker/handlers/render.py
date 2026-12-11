"""Final render with FFmpeg: cut list, moving vertical crop, burned-in ASS captions, loudness.

Uses NVENC when a GPU accepts it, and libx264 / libx265 otherwise.
"""

from __future__ import annotations

import os

from ..errors import JobError
from ..media import FFMPEG, Probe, nvenc_works, probe, run_ffmpeg
from . import JobContext

MAX_KEYS_PER_SEGMENT = 48


def _resample(keys: list[dict], start: float, end: float, limit: int) -> list[dict]:
    """Keyframes inside [start, end] plus interpolated ends, at most `limit` points."""
    if not keys:
        return []

    def at(t: float) -> dict:
        if t <= keys[0]["t"]:
            return dict(keys[0], t=t)
        if t >= keys[-1]["t"]:
            return dict(keys[-1], t=t)
        for a, b in zip(keys, keys[1:]):
            if a["t"] <= t <= b["t"]:
                f = 0.0 if b["t"] == a["t"] else (t - a["t"]) / (b["t"] - a["t"])
                return {k: (a[k] + (b[k] - a[k]) * f) if k != "t" else t for k in ("t", "x", "y", "w", "h")}
        return dict(keys[-1], t=t)

    inner = [k for k in keys if start < k["t"] < end]
    pts = [at(start)] + inner + [at(end)]
    if len(pts) > limit:
        span = end - start
        pts = [at(start + span * i / (limit - 1)) for i in range(limit)]
    return pts


def _lerp_expr(times: list[float], values: list[float]) -> str:
    """Piecewise-linear FFmpeg expression of the segment-local time `t`."""
    if len(values) == 1 or all(abs(v - values[0]) < 1e-4 for v in values):
        return f"{values[0]:.5f}"
    expr = f"{values[-1]:.5f}"
    for i in range(len(times) - 2, -1, -1):
        t0, t1, v0, v1 = times[i], times[i + 1], values[i], values[i + 1]
        if t1 - t0 < 1e-6:
            seg = f"{v1:.5f}"
        else:
            slope = (v1 - v0) / (t1 - t0)
            seg = f"({v0:.5f}+({slope:.6f})*(t-{t0:.4f}))"
        expr = f"if(lt(t\\,{t1:.4f})\\,{seg}\\,{expr})"
    return expr


def crop_filter(keys: list[dict], seg_start: float, seg_end: float, src: Probe, out_w: int, out_h: int) -> str:
    """A crop that follows the keyframe centres, sized to the output aspect."""
    pts = _resample(keys, seg_start, seg_end, MAX_KEYS_PER_SEGMENT)
    aspect = out_w / out_h
    mean_w = sum(p["w"] for p in pts) / len(pts) * src.width
    mean_h = sum(p["h"] for p in pts) / len(pts) * src.height
    cw = max(mean_w, mean_h * aspect)
    ch = cw / aspect
    if ch > src.height:
        ch = src.height
        cw = ch * aspect
    if cw > src.width:
        cw = src.width
        ch = cw / aspect
    cw = int(cw) - int(cw) % 2
    ch = int(ch) - int(ch) % 2
    times = [p["t"] - seg_start for p in pts]
    cx = _lerp_expr(times, [(p["x"] + p["w"] / 2) * src.width for p in pts])
    cy = _lerp_expr(times, [(p["y"] + p["h"] / 2) * src.height for p in pts])
    x = f"max(0\\,min(iw-{cw}\\,{cx}-{cw / 2:.1f}))"
    y = f"max(0\\,min(ih-{ch}\\,{cy}-{ch / 2:.1f}))"
    return f"crop=w={cw}:h={ch}:x='{x}':y='{y}'"


def _escape_filter_path(path: str) -> str:
    return path.replace("\\", "/").replace(":", "\\:").replace("'", "\\'")


def build_command(spec: dict, src_path: str, src: Probe, out_path: str, ass_path: str | None, use_nvenc: bool) -> list[str]:
    out = spec["output"]
    W, H, fps = int(out["width"]), int(out["height"]), int(out["fps"])
    keys = (spec.get("crop") or {}).get("keyframes") or []
    segs = spec["segments"]
    parts = []
    labels = []
    for i, s in enumerate(segs):
        a, b = float(s["start"]), min(float(s["end"]), src.duration or float(s["end"]))
        if b - a < 0.04:
            continue
        v = f"[0:v]trim=start={a:.3f}:end={b:.3f},setpts=PTS-STARTPTS"
        if keys:
            # The crop already has the output's aspect (within the even-pixel rounding),
            # so scale straight to the output size: fitting and padding here would leave
            # a thin black edge of a few pixels.
            v += "," + crop_filter(keys, a, b, src, W, H)
            v += f",scale={W}:{H}:flags=lanczos,setsar=1,fps={fps},format=yuv420p[v{i}]"
        else:
            # Without a crop, fit the frame inside the output and pad (no stretching).
            v += (
                f",scale={W}:{H}:force_original_aspect_ratio=decrease:flags=lanczos,"
                f"pad={W}:{H}:(ow-iw)/2:(oh-ih)/2:color=black,setsar=1,fps={fps},format=yuv420p[v{i}]"
            )
        parts.append(v)
        if src.has_audio:
            parts.append(f"[0:a]atrim=start={a:.3f}:end={b:.3f},asetpts=PTS-STARTPTS,aresample=48000[a{i}]")
            labels.append(f"[v{i}][a{i}]")
        else:
            labels.append(f"[v{i}]")
    if not labels:
        raise JobError("No render segment lies inside the media.")
    n = len(labels)
    has_a = 1 if src.has_audio else 0
    parts.append(f"{''.join(labels)}concat=n={n}:v=1:a={has_a}[vcat]" + ("[acat]" if has_a else ""))
    vout = "vcat"
    if ass_path:
        parts.append(f"[vcat]subtitles=filename='{_escape_filter_path(ass_path)}'[vsub]")
        vout = "vsub"
    aout = "acat"
    if has_a and spec.get("loudnessLufs") is not None:
        parts.append(f"[acat]loudnorm=I={float(spec['loudnessLufs']):.1f}:TP=-1.5:LRA=11,aresample=48000[anorm]")
        aout = "anorm"

    q = int(out["quality"])
    hevc = out.get("codec") == "hevc"
    if use_nvenc:
        venc = ["-c:v", "hevc_nvenc" if hevc else "h264_nvenc", "-preset", "p5", "-rc", "vbr", "-cq", str(q), "-b:v", "0"]
    else:
        venc = ["-c:v", "libx265" if hevc else "libx264", "-preset", "medium", "-crf", str(q)]
    if hevc:
        venc += ["-tag:v", "hvc1"]
    cmd = [FFMPEG, "-nostdin", "-y", "-hide_banner", "-loglevel", "error", "-i", src_path,
           "-filter_complex", ";".join(parts), "-map", f"[{vout}]"]
    if has_a:
        cmd += ["-map", f"[{aout}]", "-c:a", "aac", "-b:a", "192k"]
    cmd += venc + ["-pix_fmt", "yuv420p", "-movflags", "+faststart", out_path]
    return cmd


def handle(ctx: JobContext) -> dict:
    spec = ctx.options
    src = probe(ctx.input_path)
    if not src.has_video:
        raise JobError("The media has no video track.")
    ass_path = None
    if spec.get("subtitlesAss"):
        ass_path = os.path.join(ctx.workdir, "captions.ass")
        with open(ass_path, "w", encoding="utf-8") as f:
            f.write(spec["subtitlesAss"])
    out_path = os.path.join(ctx.workdir, "render.mp4")
    codec = spec["output"].get("codec", "h264")
    use_nvenc = nvenc_works(codec)
    total = sum(max(0.0, min(float(s["end"]), src.duration or 1e9) - float(s["start"])) for s in spec["segments"])
    ctx.report(0.02, "Rendering on GPU" if use_nvenc else "Rendering on CPU")
    run_ffmpeg(
        build_command(spec, ctx.input_path, src, out_path, ass_path, use_nvenc),
        total_sec=total,
        on_progress=lambda p: ctx.report(0.02 + 0.93 * p, None),
        cancelled=ctx.cancelled,
    )
    ctx.artifact_path = out_path
    out = probe(out_path)
    return {
        "encoder": ("hevc_nvenc" if codec == "hevc" else "h264_nvenc") if use_nvenc else ("libx265" if codec == "hevc" else "libx264"),
        "duration": round(out.duration, 3),
        "width": out.width,
        "height": out.height,
        "bytes": os.path.getsize(out_path),
    }
