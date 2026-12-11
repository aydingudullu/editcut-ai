"""FFmpeg / ffprobe helpers shared by the handlers."""

from __future__ import annotations

import json
import os
import re
import shutil
import subprocess
import threading
from dataclasses import dataclass
from typing import Callable, Optional

from .errors import JobCancelled, JobError

FFMPEG = os.environ.get("FFMPEG_BIN", "ffmpeg")
FFPROBE = os.environ.get("FFPROBE_BIN", "ffprobe")


def have_ffmpeg() -> bool:
    return shutil.which(FFMPEG) is not None and shutil.which(FFPROBE) is not None


@dataclass
class Probe:
    duration: float
    width: int
    height: int
    fps: float
    has_video: bool
    has_audio: bool


def probe(path: str) -> Probe:
    try:
        out = subprocess.run(
            [FFPROBE, "-v", "error", "-print_format", "json", "-show_format", "-show_streams", path],
            capture_output=True,
            text=True,
            timeout=120,
            check=True,
        ).stdout
    except (subprocess.CalledProcessError, subprocess.TimeoutExpired) as e:
        raise JobError(f"ffprobe could not read the media: {e}") from None
    data = json.loads(out or "{}")
    streams = data.get("streams") or []
    v = next((s for s in streams if s.get("codec_type") == "video" and not (s.get("disposition") or {}).get("attached_pic")), None)
    a = next((s for s in streams if s.get("codec_type") == "audio"), None)
    fps = 0.0
    if v and v.get("avg_frame_rate") and v["avg_frame_rate"] != "0/0":
        num, _, den = v["avg_frame_rate"].partition("/")
        try:
            fps = float(num) / float(den or 1)
        except (ValueError, ZeroDivisionError):
            fps = 0.0
    duration = float((data.get("format") or {}).get("duration") or 0)
    return Probe(
        duration=duration,
        width=int(v.get("width") or 0) if v else 0,
        height=int(v.get("height") or 0) if v else 0,
        fps=fps,
        has_video=v is not None,
        has_audio=a is not None,
    )


def extract_wav16k(src: str, dest: str) -> str:
    """Mono 16 kHz PCM, the input every speech model here expects."""
    run_ffmpeg([FFMPEG, "-nostdin", "-y", "-i", src, "-vn", "-ac", "1", "-ar", "16000", "-c:a", "pcm_s16le", dest])
    return dest


_OUT_TIME = re.compile(r"out_time_(?:us|ms)=(\d+)")


def run_ffmpeg(
    args: list[str],
    total_sec: float = 0.0,
    on_progress: Optional[Callable[[float], None]] = None,
    cancelled: Optional[Callable[[], bool]] = None,
) -> None:
    """Runs ffmpeg, reports progress from `-progress pipe:1`, and kills it on cancel."""
    if on_progress and "-progress" not in args:
        args = args[:1] + ["-progress", "pipe:1", "-nostats"] + args[1:]
    proc = subprocess.Popen(args, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
    err_tail: list[str] = []

    def drain_err():
        assert proc.stderr
        for line in proc.stderr:
            err_tail.append(line)
            if len(err_tail) > 40:
                err_tail.pop(0)

    t = threading.Thread(target=drain_err, daemon=True)
    t.start()
    assert proc.stdout
    for line in proc.stdout:
        if cancelled and cancelled():
            proc.kill()
            proc.wait()
            raise JobCancelled()
        m = _OUT_TIME.search(line)
        if m and on_progress and total_sec > 0:
            # ffmpeg writes microseconds in both out_time_us and (despite the name) out_time_ms.
            on_progress(min(1.0, int(m.group(1)) / 1e6 / total_sec))
    code = proc.wait()
    t.join(timeout=2)
    if cancelled and cancelled():
        raise JobCancelled()
    if code != 0:
        tail = "".join(err_tail[-6:]).strip()
        raise JobError(f"ffmpeg failed ({code}): {tail[-400:]}")


_NVENC_CACHE: dict[str, bool] = {}


def nvenc_works(codec: str = "h264") -> bool:
    """True when the NVENC encoder exists *and* a GPU accepts a tiny test encode."""
    name = "hevc_nvenc" if codec == "hevc" else "h264_nvenc"
    if os.environ.get("CLIPCUT_DISABLE_NVENC") == "1":
        return False
    if name in _NVENC_CACHE:
        return _NVENC_CACHE[name]
    ok = False
    try:
        r = subprocess.run(
            [FFMPEG, "-hide_banner", "-loglevel", "error", "-f", "lavfi", "-i", "color=c=black:s=256x256:d=0.2",
             "-c:v", name, "-f", "null", "-"],
            capture_output=True,
            timeout=30,
        )
        ok = r.returncode == 0
    except (OSError, subprocess.TimeoutExpired):
        ok = False
    _NVENC_CACHE[name] = ok
    return ok
