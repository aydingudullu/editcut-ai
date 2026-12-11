"""Pure helpers that shape model output into what the studio expects."""

from __future__ import annotations

import re
from typing import Iterable


def assign_speakers(words: list[dict], turns: list[dict]) -> list[dict]:
    """Gives each word the diarization speaker it overlaps most.

    A word inside no turn takes the nearest turn's speaker if it is within 0.5 s,
    so short gaps at turn edges don't leave words without a speaker.
    """
    turns = sorted(turns, key=lambda t: t["start"])
    out = []
    j = 0
    for w in words:
        ws, we = float(w["start"]), float(w["end"])
        while j < len(turns) and turns[j]["end"] < ws - 1.0:
            j += 1
        best, best_ov = None, 0.0
        k = j
        while k < len(turns) and turns[k]["start"] <= we + 1.0:
            t = turns[k]
            ov = min(we, t["end"]) - max(ws, t["start"])
            if ov > best_ov:
                best, best_ov = t["speaker"], ov
            k += 1
        if best is None:
            mid = (ws + we) / 2
            near = min(
                (t for t in turns[max(0, j - 1) : k + 1]),
                key=lambda t: min(abs(mid - t["start"]), abs(mid - t["end"])),
                default=None,
            )
            if near and min(abs(mid - near["start"]), abs(mid - near["end"])) <= 0.5:
                best = near["speaker"]
        nw = dict(w)
        if best is not None:
            nw["speaker"] = best
        out.append(nw)
    return out


def normalize_speakers(labels: Iterable[str]) -> dict[str, str]:
    """SPEAKER_03, SPEAKER_00 ... -> spk_1, spk_2 in order of first appearance."""
    mapping: dict[str, str] = {}
    for lab in labels:
        if lab not in mapping:
            mapping[lab] = f"spk_{len(mapping) + 1}"
    return mapping


def clean_word(text: str) -> str:
    return re.sub(r"\s+", " ", text or "").strip()


def words_from_segments(segments: list[dict]) -> list[dict]:
    """Flattens Whisper-style segments into monotonic word timings."""
    words = []
    prev_end = 0.0
    for seg in segments:
        for w in seg.get("words") or []:
            text = clean_word(w.get("word") or w.get("text") or "")
            if not text or w.get("start") is None or w.get("end") is None:
                continue
            start = max(prev_end, float(w["start"]))
            end = max(start + 0.02, float(w["end"]))
            words.append({
                "start": round(start, 3),
                "end": round(end, 3),
                "text": text,
                "prob": round(float(w.get("probability", w.get("score", 1.0)) or 0.0), 3),
            })
            prev_end = end
    return words


def scenes_from_cuts(cut_times: list[float], duration: float, min_scene_sec: float) -> list[dict]:
    """Turns cut points into [start, end) scenes, dropping cuts closer than min_scene_sec."""
    cuts = []
    last = 0.0
    for t in sorted(c for c in cut_times if 0 < c < duration):
        if t - last >= min_scene_sec:
            cuts.append(t)
            last = t
    if cuts and duration - cuts[-1] < min_scene_sec:
        cuts.pop()
    bounds = [0.0] + cuts + [duration]
    return [{"start": round(a, 3), "end": round(b, 3)} for a, b in zip(bounds, bounds[1:]) if b > a]
