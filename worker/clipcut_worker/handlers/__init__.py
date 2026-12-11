"""Job handlers. Each one takes a JobContext and returns a JSON-able result dict.

Heavy libraries are imported inside the handlers, so a worker only needs the
packages for the job types it advertises.
"""

from __future__ import annotations

import importlib.util
import os
from dataclasses import dataclass, field
from typing import Callable, Optional

from ..media import have_ffmpeg


@dataclass
class JobContext:
    job_id: str
    options: dict
    input_path: str
    workdir: str
    report: Callable[[float, Optional[str]], None]
    cancelled: Callable[[], bool]
    artifact_path: Optional[str] = None
    warnings: list = field(default_factory=list)


def _has(module: str) -> bool:
    # find_spec("a.b") raises when the parent package "a" is missing.
    try:
        return importlib.util.find_spec(module) is not None
    except (ImportError, ValueError):
        return False


def detect_capabilities() -> list[str]:
    """Job types this machine can run. WORKER_CAPABILITIES overrides it."""
    forced = os.environ.get("WORKER_CAPABILITIES", "").strip()
    if forced:
        return [c.strip() for c in forced.split(",") if c.strip() in HANDLERS]
    caps = []
    ff = have_ffmpeg()
    if ff and _has("faster_whisper"):
        caps.append("transcribe")
    if ff and _has("pyannote.audio") and os.environ.get("HF_TOKEN"):
        caps.append("diarize")
    if ff:
        caps.append("scenes")  # PySceneDetect when installed, ffmpeg scdet otherwise
        caps.append("render")
    lrasd = os.environ.get("LRASD_DIR", "")
    if ff and lrasd and os.path.isfile(os.path.join(lrasd, "Columbia_test.py")):
        caps.append("active_speaker")
    return caps


def run(job_type: str, ctx: JobContext) -> dict:
    return HANDLERS[job_type](ctx)


def _transcribe(ctx):
    from .transcribe import handle

    return handle(ctx)


def _diarize(ctx):
    from .diarize import handle

    return handle(ctx)


def _scenes(ctx):
    from .scenes import handle

    return handle(ctx)


def _asd(ctx):
    from .asd import handle

    return handle(ctx)


def _render(ctx):
    from .render import handle

    return handle(ctx)


HANDLERS: dict[str, Callable[[JobContext], dict]] = {
    "transcribe": _transcribe,
    "diarize": _diarize,
    "scenes": _scenes,
    "active_speaker": _asd,
    "render": _render,
}
