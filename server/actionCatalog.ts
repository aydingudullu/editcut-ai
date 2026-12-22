/** Every action type the studio accepts from the chat, the planner and MCP clients. */
export const ALLOWED_MCP_ACTION_TYPES = new Set([
  'assemble_match_highlights',
  'assemble_auto_edit',
  'set_lut',
  'set_color',
  'set_speed',
  'split_clip',
  'trim_clip',
  'move_clip',
  'delete_clip',
  'duplicate_clip',
  'add_transition',
  'clear_transitions',
  'set_video_effect',
  'clear_effect',
  'set_audio',
  'set_aspect_ratio',
  'set_crop_fit',
  'transcribe_media',
  'translate_captions',
  'dub_project',
  'toggle_captions',
  'detect_speakers',
  'scan_viral_clips',
  'apply_viral_clip',
  'set_caption_style',
  'bleep_words',
  'remove_silences',
  'jump_cut_silences',
  'cut_to_beat',
  'auto_balance_audio',
  'reverse_clip',
  'freeze_frame',
  'detach_audio',
  'add_text_layer',
  'add_solid_layer',
  'update_text_layer',
  'update_solid_layer',
  'add_marker',
  'set_in_out',
  'ripple_delete',
  'close_gaps',
  'seek',
  'zoom_timeline',
  'undo',
  'redo',
  // Pro editor commands (range cutting, filler words, transcript cutting, framing/motion, audio automation, batch/B-roll, packaging/export)
  'cut_range',
  'keep_range',
  'remove_filler_words',
  'cut_by_transcript',
  'run_face_tracking',
  'set_transform',
  'add_zoom_punch',
  'auto_duck_music',
  'set_audio_fade',
  'enhance_speech',
  'add_media_to_timeline',
  'apply_transition_all',
  'split_by_interval',
  'reorder_clip',
  'generate_chapters',
  'auto_broll',
  'add_lower_third',
  'convert_to_shorts',
  'open_export',
  // Upgraded AI editing & verification primitives
  'apply_jl_cut',
  'snap_cuts_to_beats',
  'select_best_takes',
  'run_edit_qa',
  'apply_qa_fixes',
  // Read/query action delivered to live studio tab for synchronous MCP observations
  'mcp_query_search_transcript',
]);

/** Accepted from MCP clients only: the chat has its own tools for these, so its prompts and schema leave them out. */
export const MCP_ONLY_ACTION_TYPES = new Set(['run_edit_qa', 'apply_qa_fixes', 'mcp_query_search_transcript']);

/** Action types to offer a chat model. */
export function chatActionTypes(allowed: Set<string>): Set<string> {
  return new Set([...allowed].filter((t) => !MCP_ONLY_ACTION_TYPES.has(t)));
}

// Shared NLE action catalog used by every AI planner prompt (magic edit + chat edit).
export const MAGIC_ACTION_CATALOG = `- "assemble_match_highlights": { targetDurationSec?: number (30..480), pacing?: "fast" | "balanced" | "cinematic", includeReplays?: boolean, includeTitleCards?: boolean, homeTeam?: string, awayTeam?: string, prompt?: string } — USE THIS to build a football/sports highlight cut (maç özeti hazırla / golleri kes). It analyses the scoreboard and commentary itself and replaces the timeline. Pass targetDurationSec only when the user gives a length.
- "assemble_auto_edit": { templateId: "trailer" | "teaser" | "movie_summary" | "video_summary" | "reels" | "music_montage" | "documentary" | "product_promo" | "match_highlights", targetDurationSec?: number (10..360), pacing?: "fast" | "balanced" | "cinematic", includeTitleCards?: boolean, prompt?: string } — USE THIS for film trailers (film fragmanı), movie/series summaries (film özeti / dizi özeti), smart video recaps (video özeti), teasers, reels, montages, or documentaries.
- "set_lut": { clipId?: string, lut: "none" | "kodachrome" | "teal_orange" | "matte_film" | "noir" | "rec709" }
- "set_color": { clipId?: string, exposure?: number (-100..100), contrast?: number (-100..100), saturation?: number (-100..100), temperature?: number (-100..100), tint?: number (-100..100), vignette?: number (0..100) }
- "set_video_effect": { clipId?: string, effectId: "none" | "shake" | "zoom_pulse" | "blur_focus" | "motion_sway" | "flash_strobe" | "dreamy_glow" | "light_leak" | "rgb_glitch" | "chromatic_aberration" | "crt_scanlines" | "vhs_retro" | "cinema_bars" | "vignette_focus" | "mirror_split", effectIntensity?: number (0.1..1.0) }
- "clear_effect": { clipId?: string }
- "set_speed": { clipId?: string, speed?: number (0.25..4.0), speedRamp?: "constant" | "ease_in_out" | "bullet_dip" | "flash_fast" }
- "split_clip": { clipId?: string, timeSec: number }
- "trim_clip": { clipId?: string, durationSec?: number, trimStartSec?: number, trimEndSec?: number } — Use durationSec to set the exact final duration of the clip/video (e.g. "videoyu 59 saniye yap" -> {"type":"trim_clip","durationSec":59}), OR use trimStartSec/trimEndSec to cut N seconds off the start/end.
- "move_clip": { clipId?: string, startTime: number, trackId?: string }
- "delete_clip": { clipId?: string }
- "duplicate_clip": { clipId?: string }
- "add_transition": { clipId?: string, transitionIn?: "none" | "cross_dissolve" | "dip_black" | "dip_white" | "slide_left" | "slide_right" | "wipe" | "zoom_in" | "whip_pan" | "blur_dissolve" | "glitch_cut", transitionOut?: "none" | "cross_dissolve" | "dip_black" | "dip_white" | "slide_left" | "slide_right" | "wipe" | "zoom_in" | "whip_pan" | "blur_dissolve" | "glitch_cut", transitionDurationSec?: number (0.15..2.5), fadeInSec?: number, fadeOutSec?: number }
- "clear_transitions": { clipId?: string, edge?: "in" | "out" | "both" }
- "set_audio": { clipId?: string, volume?: number (0..2), muted?: boolean, targetLufs?: number (-23 | -16 | -14) }
- "set_aspect_ratio": { aspectRatio: "16:9" | "9:16" | "4:5" | "1:1" | "free" }
- "set_crop_fit": { fitMode: "fill" | "fit" }
- "transcribe_media": { transcriptionLang?: "auto" | "tr" | "en" | "de" | "fr" | "es" | "ar" | "ru" | "ja" | "ko" | "zh" | "pt" | "it", showCaptions?: boolean } — USE THIS whenever the user asks to transcribe video/audio, create a transcript, or generate subtitles/captions from the loaded video (e.g. "transkript oluştur", "tr altyazı oluştur", "altyazı çıkar", "yazıya dök", "transcribe"). Always omit transcriptionLang or set "auto" unless the user explicitly names a spoken language — the engine automatically detects the video's original spoken audio language (e.g., Turkish dubbing -> Turkish) and transcribes verbatim without translating to English. NEVER ask the user to paste a transcript!
- "translate_captions": { targetLang?: "tr" | "en" | "de" | "fr" | "es" | "ar" | "ru" | "ja" | "ko" | "zh" | "pt" | "it", displayMode?: "original" | "translation" | "dual" } — USE THIS to translate subtitles into another language on Track T2 (e.g. "İngilizceye çevir", "Türkçe çeviri altyazı oluştur", "translate captions"). If captionsCount is 0, call "transcribe_media" first and then "translate_captions" in the same actions array.
- "dub_project": { targetLang?: "tr" | "en" | "de" | "fr" | "es" | "ar" | "ru" | "ja" | "ko" | "zh" | "pt" | "it", originalAudioHandling?: "mute" | "duck" | "keep", voiceGender?: "male" | "female" } — USE THIS to dub the whole video into another language with a time-aligned AI voice on Track A1 (e.g. "videoyu İngilizceye dublajla", "Almanca dublaj yap", "dub this in Spanish"). It transcribes and translates by itself when needed, so do NOT add transcribe_media / translate_captions before it. Default originalAudioHandling is "duck" (original voice stays quietly underneath).
- "toggle_captions": { showCaptions?: boolean, displayMode?: "original" | "translation" | "dual", showSpeakerNames?: boolean } — Show/hide subtitles on video preview or switch between original, translation, or dual subtitle lanes.
- "detect_speakers": { speakerCount?: number (0 = detect automatically, else 2..6) } — Run speaker diarization on the transcript to detect and label different speakers. Omit speakerCount unless the user states how many people speak.
- "scan_viral_clips": {} — Find moments worth posting as short vertical clips and list them with scores. It only lists them; the timeline does not change.
- "apply_viral_clip": { candidateId?: string } — Turn one found moment into a finished 9:16 clip (framing, captions, face tracking). It replaces the timeline. Omit candidateId for the highest score. Run scan_viral_clips first if there are no viralCandidates.
- "set_caption_style": { preset?: "karaoke" | "box" | "underline" | "typewriter" | "pop" | "fade", fontFamily?: string, fontWeight?: number (400..900), activeColor?: string (hex), censorMode?: "stars" | "blur" | "bar" | "hidden" | "open", positionY?: number (10..90) }
- "bleep_words": { targetWords?: string[], censorMode?: "stars" | "blur" | "bar" | "hidden" | "open" }
- "remove_silences": { thresholdDb?: number }
- "jump_cut_silences": {}
- "cut_to_beat": {}
- "auto_balance_audio": {}
- "reverse_clip": { clipId?: string }
- "freeze_frame": { clipId?: string }
- "detach_audio": { clipId?: string }
- "add_text_layer": { textContent?: string, subtext?: string, timeSec?: number, durationSec?: number (0.5..60), fontFamily?: string, fontSize?: number (12..220), fontWeight?: number (300..900), textColor?: string (hex), bgColor?: string (hex, rgba or "transparent"), align?: "left" | "center" | "right", position?: "top" | "center" | "bottom", offsetX?: number, offsetY?: number, opacity?: number (0..1) }
- "add_solid_layer": { solidColor?: string (hex), secondaryColor?: string (hex), gradient?: boolean, opacity?: number (0..1), timeSec?: number, durationSec?: number (0.5..60) }
- "update_text_layer": { clipId?: string (text clip id; defaults to selected or latest text clip), textContent?: string, subtext?: string, fontFamily?: string, fontSize?: number (12..220), fontWeight?: number (300..900), textColor?: string (hex), bgColor?: string (hex, rgba or "transparent"), align?: "left" | "center" | "right", position?: "top" | "center" | "bottom", offsetX?: number (-500..500), offsetY?: number (-500..500), opacity?: number (0..1), timeSec?: number, durationSec?: number }
- "update_solid_layer": { clipId?: string (solid clip id; defaults to selected or latest solid clip), solidColor?: string (hex), secondaryColor?: string (hex), gradient?: boolean, opacity?: number (0..1), timeSec?: number, durationSec?: number }
- "add_marker": { label?: string, timeSec?: number }
- "set_in_out": { inPoint?: number, outPoint?: number }
- "ripple_delete": { clipId?: string }
- "close_gaps": {}
- "seek": { timeSec: number }
- "zoom_timeline": { zoomMode: "fit" | "in" | "out", pxPerSec?: number }
- "undo": {}
- "redo": {}
- "cut_range": { startTime: number, endTime: number, ripple?: boolean } — Cut out [startTime, endTime] across all tracks and close the gap when ripple is true (default true). Use for "00:15 ile 00:40 arasını kes / çıkar".
- "keep_range": { startTime: number, endTime: number } — Keep ONLY [startTime, endTime], delete everything outside, and shift to 0s. Use for "sadece 01:10 ile 02:00 arasını bırak".
- "remove_filler_words": { words?: string[], ripple?: boolean } — Automatically detect and cut verbal filler words ("ııı", "eee", "şey", "yani", "hani", "um", "uh") from transcript and timeline.
- "cut_by_transcript": { query: string, keep?: boolean, paddingSec?: number } — Find sentences in the transcript matching query and cut them out (or keep ONLY matching sentences if keep=true).
- "run_face_tracking": { trackingMode?: "active_speaker" | "single_person" | "group_center", smoothingPreset?: "cinematic" | "balanced" | "snappy", speakerDecisionMode?: "hybrid" | "diarization_priority" | "visual_lips" } — Run built-in active-speaker AI face tracking & smart reframing on V1.
- "set_transform": { clipId?: string, scale?: number (0.2..3.0 or 20..300%), x?: number, y?: number, rotation?: number (-180..180), opacity?: number (0..1), flipH?: boolean, flipV?: boolean, reset?: boolean } — Zoom, pan, rotate, mirror/flip, or reset clip transform.
- "add_zoom_punch": { startTime?: number, endTime?: number, durationSec?: number, targetScale?: number (1.05..2.4), zoomStyle?: "punch_in" | "ken_burns_in" | "ken_burns_out" | "pulse" } — Add smooth keyframed camera zoom punch-in or Ken Burns motion over a time range.
- "auto_duck_music": { duckLevel?: number (0.05..0.85, default 0.22), trackId?: string } — Automatically lower background music volume whenever dialogue is active and raise it during pauses.
- "set_audio_fade": { clipId?: string, fadeInSec?: number, fadeOutSec?: number } — Set smooth audio fade-in / fade-out durations on clip and linked audio.
- "enhance_speech": { clipId?: string, enabled?: boolean, enhancePreset?: "studio" | "podcast" | "broadcast" | "off" } — Studio Sound vocal clarity & broadcast loudness (-14/-16/-23 LUFS) preset.
- "add_media_to_timeline": { assetId?: string, assetName?: string, trackId?: string, startTime?: number, durationSec?: number, asBroll?: boolean } — Place an asset from the Media library onto the timeline (V2 B-roll, A2 music, or V1).
- "apply_transition_all": { transition?: "cross_dissolve" | "dip_black" | "dip_white" | "slide_left" | "slide_right" | "wipe" | "zoom_in" | "whip_pan" | "blur_dissolve" | "glitch_cut", durationSec?: number, trackId?: string } — Apply a uniform transition to every cut on V1 (or trackId).
- "split_by_interval": { intervalSec?: number, byScenes?: boolean } — Split V1 clips every N seconds (e.g. 15s) or automatically at detected scene changes (byScenes=true).
- "reorder_clip": { clipId?: string, fromIndex?: number (1-based), toIndex: number (1-based), trackId?: string } — Move a clip to another sequence position (e.g. "2. klibi başa al" -> fromIndex:2, toIndex:1) and reflow start times.
- "apply_jl_cut": { cutType: "j_cut" | "l_cut", overlapSec?: number (0.15..1.2, default 0.4) } — Let the next clip's sound start early (J) or the current sound run on (L) across V1 cuts.
- "snap_cuts_to_beats": { toleranceSec?: number (default 0.28) } — Move existing V1 cuts onto nearby music beats. cut_to_beat makes new cuts instead.
- "select_best_takes": { scriptText?: string } — In talking-head footage with repeated takes, keep the cleanest take of each line.
- "auto_broll": { maxInserts?: number (1..12), durationSec?: number (1.5..8) } — Cut away to matching footage from the Media library (other videos/images) on V2 where the speech mentions what they show; muted, with dissolves.
- "generate_chapters": { maxChapters?: number (2..12) } — Create YouTube-style topic chapter markers across the timeline from transcript/scenes.
- "add_lower_third": { name: string, role?: string, timeSec?: number, durationSec?: number, accentColor?: string, position?: "bottom_left" | "bottom_right" | "bottom_center" } — Add a styled broadcast speaker lower-third graphic on V2.
- "convert_to_shorts": { includeCaptions?: boolean, startFaceTracking?: boolean } — One-click macro: switch to 9:16 Fill, enable kinetic captions (or transcribe), and start active-speaker face tracking.
- "open_export": { resolution?: "720p" | "1080p" | "4k", format?: "mp4" | "webm" } — Open the Export / Render dialog ready to render the project.
`;
