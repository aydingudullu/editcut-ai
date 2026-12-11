"""Who spoke when, with pyannote.audio (needs HF_TOKEN and the model's terms accepted on Hugging Face)."""

from __future__ import annotations

import os

from ..errors import JobError
from ..media import extract_wav16k
from ..merge import normalize_speakers
from . import JobContext

PIPELINE_NAME = os.environ.get("PYANNOTE_PIPELINE", "pyannote/speaker-diarization-3.1")
_PIPELINE = None


def _pipeline():
    global _PIPELINE
    if _PIPELINE is None:
        from pyannote.audio import Pipeline

        token = os.environ.get("HF_TOKEN")
        if not token:
            raise JobError("HF_TOKEN is not set on the GPU worker.")
        p = Pipeline.from_pretrained(PIPELINE_NAME, use_auth_token=token)
        if p is None:
            raise JobError("pyannote could not load its model. Accept the model terms on Hugging Face first.")
        try:
            import torch

            if torch.cuda.is_available():
                p.to(torch.device("cuda"))
        except Exception:
            pass
        _PIPELINE = p
    return _PIPELINE


def diarize_wav(wav: str, min_speakers=None, max_speakers=None) -> list[dict]:
    kwargs = {}
    if min_speakers:
        kwargs["min_speakers"] = int(min_speakers)
    if max_speakers:
        kwargs["max_speakers"] = int(max_speakers)
    annotation = _pipeline()(wav, **kwargs)
    raw = [
        {"start": float(seg.start), "end": float(seg.end), "speaker": str(label)}
        for seg, _, label in annotation.itertracks(yield_label=True)
    ]
    raw.sort(key=lambda t: t["start"])
    names = normalize_speakers(t["speaker"] for t in raw)
    return [{"start": round(t["start"], 3), "end": round(t["end"], 3), "speaker": names[t["speaker"]]} for t in raw]


def handle(ctx: JobContext) -> dict:
    wav = extract_wav16k(ctx.input_path, os.path.join(ctx.workdir, "audio16k.wav"))
    ctx.report(0.1, "Finding speakers")
    turns = diarize_wav(wav, ctx.options.get("minSpeakers"), ctx.options.get("maxSpeakers"))
    return {"turns": turns, "speakers": sorted({t["speaker"] for t in turns}, key=lambda s: int(s.split("_")[1]))}
