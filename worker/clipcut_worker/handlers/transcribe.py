"""Speech to text with faster-whisper; WhisperX alignment and pyannote speakers when available."""

from __future__ import annotations

import os

from ..errors import JobError
from ..media import extract_wav16k, probe
from ..merge import assign_speakers, normalize_speakers, words_from_segments
from . import JobContext, _has

_MODEL_CACHE: dict = {}


def _device() -> tuple[str, str]:
    forced = os.environ.get("WHISPER_DEVICE")
    if forced:
        return forced, os.environ.get("WHISPER_COMPUTE_TYPE", "float16" if forced == "cuda" else "int8")
    try:
        import torch  # noqa: F401

        if torch.cuda.is_available():
            return "cuda", os.environ.get("WHISPER_COMPUTE_TYPE", "float16")
    except Exception:
        pass
    return "cpu", os.environ.get("WHISPER_COMPUTE_TYPE", "int8")


def _whisper(model_name: str):
    from faster_whisper import WhisperModel

    device, compute = _device()
    key = (model_name, device, compute)
    if key not in _MODEL_CACHE:
        _MODEL_CACHE.clear()  # one model in VRAM at a time
        _MODEL_CACHE[key] = WhisperModel(model_name, device=device, compute_type=compute)
    return _MODEL_CACHE[key], device


def handle(ctx: JobContext) -> dict:
    opts = ctx.options
    wav = extract_wav16k(ctx.input_path, os.path.join(ctx.workdir, "audio16k.wav"))
    duration = probe(wav).duration or 0.0
    if duration <= 0:
        raise JobError("The media has no audio to transcribe.")
    ctx.report(0.05, "Loading Whisper")
    model, device = _whisper(str(opts.get("model") or "large-v3"))
    language = None if opts.get("language") in (None, "auto") else str(opts["language"])

    ctx.report(0.1, "Transcribing")
    seg_iter, info = model.transcribe(
        wav,
        language=language,
        word_timestamps=True,
        vad_filter=True,
        initial_prompt=opts.get("initialPrompt") or None,
        condition_on_previous_text=False,
    )
    segments = []
    for seg in seg_iter:
        if ctx.cancelled():
            from ..errors import JobCancelled

            raise JobCancelled()
        segments.append({
            "start": float(seg.start),
            "end": float(seg.end),
            "text": seg.text.strip(),
            "words": [
                {"start": w.start, "end": w.end, "word": w.word, "probability": w.probability}
                for w in (seg.words or [])
            ],
        })
        ctx.report(0.1 + 0.6 * min(1.0, float(seg.end) / duration), "Transcribing")
    lang = info.language or language or "auto"

    aligned = False
    if opts.get("align", True) and _has("whisperx"):
        try:
            import whisperx

            ctx.report(0.72, "Aligning words")
            align_model, meta = whisperx.load_align_model(language_code=lang, device=device)
            audio = whisperx.load_audio(wav)
            res = whisperx.align(
                [{"start": s["start"], "end": s["end"], "text": s["text"]} for s in segments],
                align_model,
                meta,
                audio,
                device,
                return_char_alignments=False,
            )
            # Keep Whisper's words for any segment WhisperX could not align.
            new_segments = []
            for s in res.get("segments", []):
                ws = [w for w in s.get("words", []) if w.get("start") is not None]
                if ws:
                    new_segments.append({"start": s["start"], "end": s["end"], "text": s["text"], "words": ws})
            if new_segments:
                segments = new_segments
                aligned = True
        except Exception as e:  # alignment models are missing for some languages
            ctx.warnings.append(f"Word alignment was skipped: {e}")

    words = words_from_segments(segments)
    speakers: list[str] = []
    if opts.get("diarize"):
        if _has("pyannote.audio") and os.environ.get("HF_TOKEN"):
            from .diarize import diarize_wav

            ctx.report(0.8, "Finding speakers")
            turns = diarize_wav(wav, opts.get("minSpeakers"), opts.get("maxSpeakers"))
            words = assign_speakers(words, turns)
            speakers = sorted({t["speaker"] for t in turns}, key=lambda s: int(s.split("_")[1]))
        else:
            ctx.warnings.append("Speaker detection is not set up on this GPU worker (pyannote + HF_TOKEN).")

    ctx.report(0.98, "Saving")
    return {
        "language": lang,
        "duration": round(duration, 3),
        "model": str(opts.get("model") or "large-v3"),
        "aligned": aligned,
        "speakers": speakers,
        "segments": [{"start": round(s["start"], 3), "end": round(s["end"], 3), "text": s["text"]} for s in segments],
        "words": words,
    }


__all__ = ["handle", "normalize_speakers"]
