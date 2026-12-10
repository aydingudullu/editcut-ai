// Ready-made edit prompts shown in the chat editor.
export interface PromptRecipe {
  id: string;
  category: 'edit' | 'color' | 'caption_audio' | 'social';
  titleTr: string;
  titleEn: string;
  promptTr: string;
  promptEn: string;
  metaTr: string;
  metaEn: string;
}

export const PROMPT_RECIPES: PromptRecipe[] = [
  {
    id: 'match_highlights_cut',
    category: 'edit',
    titleTr: 'Maç Özeti Kurgu (Otomatik Cut)',
    titleEn: 'Match Highlight Summary (Auto Cut)',
    promptTr:
      'Maç özeti hazırla: goller, penaltı, VAR ve kritik pozisyonları keserek kronolojik özet kurgu oluştur',
    promptEn:
      'Create a chronological match highlight summary video with all goals, penalties, VAR, and key plays',
    metaTr: 'Skorboard OCR · Transkript · V2 Tekrar',
    metaEn: 'Scoreboard OCR · Transcript · V2 Replays',
  },
  {
    id: 'film_trailer_cut',
    category: 'edit',
    titleTr: 'Film Fragmanı (Sinema Trailer)',
    titleEn: 'Cinema Movie Trailer (3-Act)',
    promptTr:
      'Film fragmanı (trailer) hazırla: atmosferik açılış, yükselen gerilim, hızlanan aksiyon kesimleri ve final başlık kartıyla 45 saniyelik sinema fragmanı kurgula',
    promptEn:
      'Create a 45-second 3-act cinema movie trailer with atmospheric intro, rising tension, rapid climax cuts, and dramatic end title card',
    metaTr: '3 Perde · Dip-Black · Teal & Orange',
    metaEn: '3-Act · Dip-Black · Teal & Orange',
  },
  {
    id: 'movie_summary_cut',
    category: 'edit',
    titleTr: 'Film / Dizi Özeti (Hikaye Kurgusu)',
    titleEn: 'Movie / Series Story Summary',
    promptTr:
      'Film özeti hazırla: giriş, gelişme, kırılma ve final sahnelerini kronolojik sırayla keserek 90 saniyelik hikaye özeti oluştur',
    promptEn:
      'Create a 90-second chronological movie summary covering setup, rising action, turning point, climax, and finale',
    metaTr: '4 Perde · Kronolojik · Matte Film',
    metaEn: '4-Act · Chronological · Matte Film',
  },
  {
    id: 'video_summary_cut',
    category: 'edit',
    titleTr: 'Akıllı Video Özeti (Hızlı Recap)',
    titleEn: 'Smart Video Summary (Recap)',
    promptTr:
      'Video özeti çıkar: en önemli konuşma ve aksiyon anlarını kronolojik keserek 60 saniyelik özet video hazırla',
    promptEn:
      'Create a 60-second smart video summary recap extracting the most important dialogue and visual highlights chronologically',
    metaTr: 'Önemli Anlar · Rec.709 · -14 LUFS',
    metaEn: 'Key Moments · Rec.709 · -14 LUFS',
  },
  {
    id: 'cinematic_teaser_cut',
    category: 'edit',
    titleTr: 'Sinematik Teaser (Gizemli Tanıtım)',
    titleEn: 'Cinematic Teaser (Suspense)',
    promptTr:
      '20 saniyelik karanlık noir atmosferli gizemli teaser fragmanı hazırla',
    promptEn:
      'Build a moody 20-second noir cinematic teaser with suspense title cards and punchy final stinger',
    metaTr: 'Noir · 20sn · Sürpriz Final',
    metaEn: 'Noir · 20s · Stinger Reveal',
  },
  {
    id: 'reels_pack',
    category: 'social',
    titleTr: 'Reels / Shorts 9:16 Paketi',
    titleEn: 'Reels / Shorts 9:16 Pack',
    promptTr:
      'Dikey 9:16 doldur yap, kalın sarı kutu altyazı koy ve sesleri -14 LUFS dengele',
    promptEn:
      'Switch to 9:16 vertical fill, bold yellow box captions, and auto-balance audio to -14 LUFS',
    metaTr: '9:16 · Altyazı · -14 LUFS',
    metaEn: '9:16 · Captions · -14 LUFS',
  },
  {
    id: 'jump_cut_title',
    category: 'edit',
    titleTr: 'Sessizlikleri Kes & Başlık Ekle',
    titleEn: 'Jump Cut Silences & Title',
    promptTr:
      'Sessizlikleri at (jump cut) ve oynatma kafasına yeni başlık katmanı ekle',
    promptEn: 'Jump cut silences and add a title layer at the playhead',
    metaTr: 'Otomatik kesim · Metin',
    metaEn: 'Auto cut · Title layer',
  },
  {
    id: 'beat_cut_crossfade',
    category: 'edit',
    titleTr: 'Ritme Göre Dinamik Kurgu',
    titleEn: 'Dynamic Cut to Beat',
    promptTr:
      'Müziğin ritmine göre kes ve kliplere yumuşak çapraz geçiş (crossfade) ekle',
    promptEn: 'Cut to the beat of music and add smooth crossfade transitions',
    metaTr: 'Ritim · Geçiş',
    metaEn: 'Beat sync · Transition',
  },
  {
    id: 'cinematic_warm',
    category: 'color',
    titleTr: 'Sinematik Kodachrome Renk',
    titleEn: 'Cinematic Kodachrome Grade',
    promptTr:
      'Sıcak Kodachrome LUT uygula, kontrastı artır ve hafif vinyet ekle',
    promptEn: 'Apply warm Kodachrome LUT, boost contrast, and add subtle vignette',
    metaTr: 'LUT · Kontrast · Vinyet',
    metaEn: 'LUT · Contrast · Vignette',
  },
  {
    id: 'transcribe_tr_subtitles',
    category: 'caption_audio',
    titleTr: 'Transkript & Türkçe Altyazı Oluştur',
    titleEn: 'Transcribe & Generate Subtitles',
    promptTr: 'Yüklü videodan Türkçe transkript oluştur ve ekranda altyazı olarak göster',
    promptEn: 'Transcribe the loaded video and generate word-synced subtitles on screen',
    metaTr: 'Whisper / Seda · T1 Altyazı',
    metaEn: 'Whisper / Local ASR · T1 Captions',
  },
  {
    id: 'profanity_bleep',
    category: 'caption_audio',
    titleTr: 'Küfür Sansür & Bipleme',
    titleEn: 'Profanity Blur & Bleep',
    promptTr: 'Küfürlü kelimeleri buzlama ile sansürle ve sesli biple',
    promptEn: 'Bleep profanity words with blur censor mode',
    metaTr: 'Sansür · Bip sesi',
    metaEn: 'Blur · Bleep audio',
  },
  {
    id: 'speed_dip_black',
    category: 'edit',
    titleTr: 'Hızlı Aksiyon & Siyaha Geçiş',
    titleEn: 'Fast Action & Dip to Black',
    promptTr:
      'Seçili klibi 1.35x hızlandır ve siyaha düşüş geçişi ekle',
    promptEn: 'Speed up selected clip to 1.35x and add dip to black transition',
    metaTr: '1.35x hız · Dip to Black',
    metaEn: '1.35x speed · Dip to Black',
  },
  {
    id: 'podcast_clean',
    category: 'caption_audio',
    titleTr: 'Podcast / Röportaj Temizliği',
    titleEn: 'Podcast / Interview Polish',
    promptTr:
      'Sessizlikleri at, sesleri otomatik dengele ve okunaklı alt şerit altyazı uygula',
    promptEn:
      'Jump cut silences, auto-balance audio, and apply clean lower-third captions',
    metaTr: 'Jump cut · Ses · Altyazı',
    metaEn: 'Jump cut · Audio · Captions',
  },
  {
    id: 'teal_orange_cinema',
    category: 'color',
    titleTr: 'Sinematik Teal & Orange',
    titleEn: 'Cinematic Teal & Orange',
    promptTr:
      'Teal Orange sinematik LUT uygula, doygunluğu artır ve 16:9 çerçeve yap',
    promptEn: 'Apply Teal Orange cinematic LUT, increase saturation, and set 16:9 frame',
    metaTr: 'Teal-Orange · 16:9',
    metaEn: 'Teal-Orange · 16:9',
  },
  {
    id: 'filler_word_cleanup',
    category: 'caption_audio',
    titleTr: 'Dolgu Kelimesi Temizliği (Iıı / Eee / Şey)',
    titleEn: 'Remove Filler Words (Um / Uh / Like)',
    promptTr:
      'Transkriptteki ııı, eee, şey, yani gibi dolgu kelimelerini temizle ve boşlukları kapat',
    promptEn: 'Remove all filler words (um, uh, erm, like) and ripple-close the gaps',
    metaTr: 'Descript Tarzı · Ripple Kesim',
    metaEn: 'Descript-Style · Ripple Cut',
  },
  {
    id: 'one_click_shorts_face',
    category: 'social',
    titleTr: 'Tek Tık 9:16 Shorts + Yüz Takibi',
    titleEn: '1-Click 9:16 Shorts + Face Tracking',
    promptTr:
      'Videoyu 9:16 Shorts formatına dönüştür, aktif konuşmacı yüz takibini başlat ve kinetik altyazıyı aç',
    promptEn: 'Convert to 9:16 Shorts with active-speaker face tracking and kinetic captions',
    metaTr: '9:16 · Yüz Takibi · Altyazı',
    metaEn: '9:16 · Face Track · Captions',
  },
  {
    id: 'auto_duck_studio_sound',
    category: 'caption_audio',
    titleTr: 'Konuşma Varken Müziği Kıs + Ses Netleştir',
    titleEn: 'Auto-Duck Music + Studio Speech',
    promptTr:
      'Konuşma varken arka plan müziğini otomatik kıs (auto-ducking) ve konuşmacı sesini stüdyo netliğinde güçlendir',
    promptEn: 'Auto-duck background music during speech and enhance speaker vocal clarity',
    metaTr: 'Auto-Duck · Studio Sound',
    metaEn: 'Auto-Duck · Studio Sound',
  },
  {
    id: 'zoom_punch_motion',
    category: 'edit',
    titleTr: 'Dinamik Punch-In Zoom Hareketi',
    titleEn: 'Dynamic Punch-In Zoom Motion',
    promptTr:
      '5. ile 11. saniye arası yumuşak %118 punch-in yakınlaştırma keyframe hareketi ekle',
    promptEn: 'Add a smooth 118% punch-in zoom keyframe from 5s to 11s',
    metaTr: 'Keyframe · Punch-In',
    metaEn: 'Keyframe · Punch-In',
  },
  {
    id: 'youtube_chapters',
    category: 'social',
    titleTr: 'Otomatik YouTube Bölümleri (Chapters)',
    titleEn: 'Auto YouTube Chapter Markers',
    promptTr:
      'Transkript ve sahnelere göre otomatik YouTube bölüm (chapter) işaretçileri oluştur',
    promptEn: 'Generate automatic YouTube chapter markers from the transcript and scenes',
    metaTr: 'Chapter · Zaman İşaretçi',
    metaEn: 'Chapters · Timeline Markers',
  },
  {
    id: 'broadcast_lower_third',
    category: 'edit',
    titleTr: 'Yayın Alt Bandı (Lower Third)',
    titleEn: 'Broadcast Speaker Lower Third',
    promptTr:
      'Sol alta 5 saniyelik "Konuşmacı Adı — Kurucu & Yönetmen" yayın alt bandı (lower third) ekle',
    promptEn: 'Add a 5-second bottom-left speaker lower third card at the playhead',
    metaTr: 'V2 Alt Bant · Animasyonlu',
    metaEn: 'V2 Lower Third · Animated',
  },
];

export const PROMPT_RECIPE_CATEGORIES = [
  { id: 'all', tr: 'Tümü', en: 'All' },
  { id: 'edit', tr: 'Kurgu', en: 'Cut' },
  { id: 'color', tr: 'Renk', en: 'Color' },
  { id: 'caption_audio', tr: 'Altyazı & Ses', en: 'Sub & Audio' },
  { id: 'social', tr: 'Sosyal', en: 'Social' },
] as const;
