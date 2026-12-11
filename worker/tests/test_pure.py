from clipcut_worker.handlers.asd import tracks_from_pickles
from clipcut_worker.handlers.render import _lerp_expr, _resample, build_command, crop_filter
from clipcut_worker.media import Probe
from clipcut_worker.merge import assign_speakers, normalize_speakers, scenes_from_cuts, words_from_segments

SRC = Probe(duration=60.0, width=1920, height=1080, fps=30.0, has_video=True, has_audio=True)


def test_assign_speakers_by_overlap_and_near_gap():
    words = [
        {"start": 0.0, "end": 0.4, "text": "a"},
        {"start": 0.9, "end": 1.3, "text": "b"},  # mostly in spk_2
        {"start": 2.05, "end": 2.2, "text": "c"},  # in a gap, 0.05 s after spk_2 ends
        {"start": 9.0, "end": 9.2, "text": "d"},  # far from every turn
    ]
    turns = [
        {"start": 0.0, "end": 1.0, "speaker": "spk_1"},
        {"start": 1.0, "end": 2.0, "speaker": "spk_2"},
    ]
    out = assign_speakers(words, turns)
    assert [w.get("speaker") for w in out] == ["spk_1", "spk_2", "spk_2", None]
    assert "speaker" not in words[0]  # input untouched


def test_normalize_speakers_in_order_of_appearance():
    assert normalize_speakers(["SPEAKER_03", "SPEAKER_00", "SPEAKER_03"]) == {"SPEAKER_03": "spk_1", "SPEAKER_00": "spk_2"}


def test_words_from_segments_monotonic_and_clean():
    segs = [
        {"words": [{"start": 0.0, "end": 0.5, "word": " Merhaba", "probability": 0.9}, {"start": 0.4, "end": 0.45, "word": " dünya"}]},
        {"words": [{"start": None, "end": 1.0, "word": "x"}, {"start": 1.0, "end": 1.2, "word": "  "}]},
    ]
    w = words_from_segments(segs)
    assert [x["text"] for x in w] == ["Merhaba", "dünya"]
    assert w[1]["start"] >= w[0]["end"] and w[1]["end"] > w[1]["start"]


def test_scenes_from_cuts_drops_short_scenes():
    s = scenes_from_cuts([0.0, 2.0, 2.1, 5.0, 9.8], duration=10.0, min_scene_sec=0.6)
    assert s == [{"start": 0.0, "end": 2.0}, {"start": 2.0, "end": 5.0}, {"start": 5.0, "end": 10.0}]
    assert scenes_from_cuts([], 4.0, 0.6) == [{"start": 0.0, "end": 4.0}]


def test_lerp_expression_is_piecewise_and_escaped():
    assert _lerp_expr([0, 1], [5, 5]) == "5.00000"
    e = _lerp_expr([0.0, 1.0, 2.0], [0.0, 10.0, 10.0])
    assert e.startswith("if(lt(t\\,1.0000)") and "\\," in e and "," not in e.replace("\\,", "")


def test_resample_caps_points_and_hits_segment_ends():
    keys = [{"t": i * 0.04, "x": 0.1, "y": 0.1, "w": 0.3, "h": 0.5} for i in range(2000)]
    pts = _resample(keys, 10.0, 40.0, 48)
    assert len(pts) == 48 and pts[0]["t"] == 10.0 and pts[-1]["t"] == 40.0


def test_crop_matches_output_aspect_and_stays_in_frame():
    keys = [{"t": 0, "x": 0.0, "y": 0.0, "w": 0.2, "h": 0.3}, {"t": 10, "x": 0.8, "y": 0.6, "w": 0.2, "h": 0.3}]
    f = crop_filter(keys, 0, 10, SRC, 1080, 1920)
    w = int(f.split("crop=w=")[1].split(":")[0])
    h = int(f.split(":h=")[1].split(":")[0])
    assert abs(w / h - 1080 / 1920) < 0.01 and h <= 1080 and w % 2 == 0 and h % 2 == 0
    assert f"min(iw-{w}" in f and f"min(ih-{h}" in f


def test_build_command_cuts_concats_and_picks_encoder():
    spec = {
        "segments": [{"start": 1, "end": 3}, {"start": 70, "end": 80}, {"start": 5, "end": 9}],
        "output": {"width": 1080, "height": 1920, "fps": 30, "codec": "h264", "quality": 21},
        "loudnessLufs": -14,
    }
    cmd = build_command(spec, "in.mp4", SRC, "out.mp4", "/tmp/a:b.ass", use_nvenc=True)
    fc = cmd[cmd.index("-filter_complex") + 1]
    assert "concat=n=2:v=1:a=1" in fc  # the segment past the end is dropped
    assert "loudnorm=I=-14.0" in fc and "subtitles=filename='/tmp/a\\:b.ass'" in fc
    assert "h264_nvenc" in cmd
    cpu = build_command(spec, "in.mp4", Probe(60, 1920, 1080, 30, True, False), "o.mp4", None, use_nvenc=False)
    assert "libx264" in cpu and "-c:a" not in cpu
    assert "concat=n=2:v=1:a=0" in cpu[cpu.index("-filter_complex") + 1]


def test_cropped_render_fills_the_frame_without_padding():
    # 320x240 source to 360x640: the even-pixel crop (134x240) is not exactly 9:16,
    # so fit-and-pad would leave a black strip at the edge.
    spec = {
        "segments": [{"start": 0, "end": 2}],
        "output": {"width": 360, "height": 640, "fps": 30, "codec": "h264", "quality": 21},
        "crop": {"keyframes": [{"t": 0, "x": 0.2, "y": 0, "w": 0.5625, "h": 1}]},
    }
    fc = build_command(spec, "in.mp4", Probe(6, 320, 240, 30, True, False), "o.mp4", None, use_nvenc=False)
    graph = fc[fc.index("-filter_complex") + 1]
    assert "crop=w=" in graph and "scale=360:640:flags" in graph and "pad=" not in graph


def test_tracks_from_pickles_normalises_boxes():
    tracks = [{"track": {"frame": list(range(10)), "bbox": [[192, 108, 384, 324]] * 10}}]
    scores = [[-1, -1, -1, 2, 2, 2, 2, 2, 2, 2]]
    out = tracks_from_pickles(tracks, scores, 1920, 1080, sample_fps=5)
    s = out[0]["samples"]
    assert len(s) == 2 and s[0]["x"] == 0.1 and s[0]["w"] == 0.1 and s[0]["h"] == 0.2
    assert s[0]["speaking"] is False and s[1]["speaking"] is True and s[1]["t"] == 0.2


def test_capabilities_without_optional_packages(monkeypatch):
    from clipcut_worker import handlers

    monkeypatch.delenv("WORKER_CAPABILITIES", raising=False)
    monkeypatch.setenv("HF_TOKEN", "x")
    assert handlers._has("pyannote.audio") in (True, False)  # must not raise
    assert handlers._has("surely_missing_pkg.sub") is False
    caps = handlers.detect_capabilities()
    assert "render" in caps and "scenes" in caps
    monkeypatch.setenv("WORKER_CAPABILITIES", "render, bogus")
    assert handlers.detect_capabilities() == ["render"]
