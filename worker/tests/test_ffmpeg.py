"""Runs the real ffmpeg on small generated clips (CPU encoders)."""

import os
import shutil
import subprocess

import pytest

from clipcut_worker.handlers import JobContext
from clipcut_worker.handlers import render as render_mod
from clipcut_worker.handlers import scenes as scenes_mod
from clipcut_worker.media import probe

pytestmark = pytest.mark.skipif(shutil.which("ffmpeg") is None, reason="ffmpeg is not installed")

ASS = """[Script Info]
ScriptType: v4.00+
PlayResX: 1080
PlayResY: 1920

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Default,Arial,64,&H00FFFFFF,&H00FFFFFF,&H00000000,&H00000000,1,0,0,0,100,100,0,0,1,4,0,2,40,40,200,1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
Dialogue: 0,0:00:00.00,0:00:02.00,Default,,0,0,0,,Merhaba dünya
"""


@pytest.fixture(scope="module")
def clip(tmp_path_factory):
    d = tmp_path_factory.mktemp("media")
    out = str(d / "two_shots.mp4")
    # 3 s of red then 3 s of a moving test pattern: one hard cut at 3 s.
    subprocess.run(
        [
            "ffmpeg", "-nostdin", "-y", "-loglevel", "error",
            "-f", "lavfi", "-i", "color=c=red:s=640x360:r=25:d=3",
            "-f", "lavfi", "-i", "testsrc2=s=640x360:r=25:d=3",
            "-f", "lavfi", "-i", "sine=frequency=440:sample_rate=48000:d=6",
            "-filter_complex", "[0:v][1:v]concat=n=2:v=1:a=0[v]",
            "-map", "[v]", "-map", "2:a", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", "-shortest", out,
        ],
        check=True,
    )
    return out


def ctx_for(path, tmp_path, options):
    events = []
    return JobContext(
        job_id="t",
        options=options,
        input_path=path,
        workdir=str(tmp_path),
        report=lambda p, s=None: events.append((p, s)),
        cancelled=lambda: False,
    ), events


def test_scenes_ffmpeg_finds_the_cut(clip, tmp_path, monkeypatch):
    monkeypatch.setattr(scenes_mod, "_has", lambda m: False)
    ctx, _ = ctx_for(clip, tmp_path, {"threshold": 27, "minSceneSec": 0.6})
    out = scenes_mod.handle(ctx)
    assert out["engine"] == "ffmpeg-scdet"
    assert len(out["scenes"]) == 2
    assert abs(out["scenes"][0]["end"] - 3.0) < 0.15


def test_render_vertical_crop_with_captions(clip, tmp_path, monkeypatch):
    monkeypatch.setenv("CLIPCUT_DISABLE_NVENC", "1")
    render_mod.__dict__  # module already imported
    spec = {
        "segments": [{"start": 0.5, "end": 2.0}, {"start": 3.5, "end": 5.0}],
        "output": {"width": 360, "height": 640, "fps": 25, "codec": "h264", "quality": 28},
        "crop": {"keyframes": [{"t": 0, "x": 0.0, "y": 0.0, "w": 0.3, "h": 0.6}, {"t": 6, "x": 0.7, "y": 0.4, "w": 0.3, "h": 0.6}]},
        "subtitlesAss": ASS,
        "loudnessLufs": -14,
    }
    ctx, events = ctx_for(clip, tmp_path, spec)
    out = render_mod.handle(ctx)
    assert out["encoder"] == "libx264"
    assert (out["width"], out["height"]) == (360, 640)
    assert abs(out["duration"] - 3.0) < 0.2
    p = probe(ctx.artifact_path)
    assert p.has_audio and os.path.getsize(ctx.artifact_path) > 1000
    assert events and max(e[0] for e in events) > 0.5


def test_nvenc_probe_falls_back_without_gpu(monkeypatch):
    from clipcut_worker import media

    media._NVENC_CACHE.clear()
    monkeypatch.delenv("CLIPCUT_DISABLE_NVENC", raising=False)
    # In CI there is no NVIDIA GPU, so the test encode must fail and report False.
    if shutil.which("nvidia-smi"):
        pytest.skip("a GPU is present")
    assert media.nvenc_works("h264") is False
