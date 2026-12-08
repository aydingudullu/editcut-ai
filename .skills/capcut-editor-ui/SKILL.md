---
name: "capcut-editor-ui"
description: >-
  CapCut Web-inspired minimalist, dual-icon-rail video editor UI design system
  and clean-code architecture specification for ClipCut. Defines the 4-zone
  workspace geometry, collapsible left/right icon rails, semantic Light/Dark
  theme tokens, turquoise & monochrome accent discipline, TR/EN localization
  standards, and zero-dead-code engineering rules.
---

# CapCut Editor UI Skill — ClipCut Design & Architecture Constitution

This skill governs all visual design, layout geometry, interaction ergonomics,
dual-theme styling, and code hygiene for the ClipCut web video editor.

---

## 1. Core Aesthetic & Ergonomic Principles

1. **Content-First Minimalism**: The video preview canvas and multi-track
   timeline are the primary focal anchors. Chrome, panels, and toolbars must
   stay ultra-clean, flat, and low-noise using crisp `1px` hairline dividers
   rather than heavy drop shadows or nested card-in-card boxes.
2. **Dual Icon Rail Architecture**:
   - **Left Icon Rail (`64px`)**: Persistent vertical navigation strip with
     crisp outline icons + 1-word labels (`Medya`, `Deşifre`, `Viral`, `Ses`,
     `Altyazı`, `Efektler`) plus a bottom keyboard-shortcuts trigger. Pairs
     with a **collapsible Left Drawer (`296px`)** controlled by an edge `<`
     collapse handle or by re-clicking the active rail icon.
   - **Right Icon Rail (`52px`)**: Persistent vertical inspector strip on the
     right edge (`Temel`, `Metin`, `Dublaj`, `Geçiş`, `Kurgu`, `Ses`). Opens
     **collapsed by default** so the video preview commands maximum viewport
     width; clicking any icon opens the **Right Inspector Drawer (`320px`)**,
     and clicking the active icon or `>` collapse toggle closes it again.
3. **Top Header Contract (`48px`, Single Row)**:
   - **Left**: Brand mark + Project selector dropdown + inline editable project
     title.
   - **Center**: Canvas cursor/hand tools, preview zoom indicator, Undo/Redo.
   - **Right**: Compact AI status trigger, high-contrast **Export (`Dışa Aktar`)**
     primary CTA button, and `•••` Overflow Menu housing Theme (`Açık / Koyu`),
     Language (`TR / EN`), AI Provider (`Gemini / Ollama`), ASR Model,
     Compute Device (`WebGPU / CPU`), Sidebar visibility toggles, Keyboard
     Shortcuts, and Full Settings.
4. **Center Video Stage**:
   - Generous neutral workspace canvas around the color-accurate matte video
     frame (`#07080A`).
   - Floating top-left **Aspect Ratio (`Oran`)** quick switcher.
   - Floating top contextual pill-free toolbar above the frame (`Yapay Zekâ ile
     Düzenle`, `Akıllı Kadraj`, `Yönetmen HUD`, `Güvenli Alan`, `Kare Yakala`).
   - Selected video frame and timeline clips highlight with signature **CapCut
     Turquoise (`#00CAE0`)** 1.5px borders and crisp corner handles.
5. **Bottom Multi-Track Timeline**:
   - Single-row `40px` Timeline Toolbar directly above the ruler:
     - *Left*: Split, Delete, Ripple Delete, Close Gaps, Crop, Freeze, Silence
       Jump-Cut, Marker, Detach Audio.
     - *Center*: High-contrast circular Play/Pause button + `tabular-nums`
       timecode (`00:00:00 | 00:00:00`).
     - *Right*: Auto-Snap toggle, Zoom `-` slider `+`, Fit-to-Screen.

---

## 2. Semantic Dual-Theme Token System (Light Default + Dark Mode)

Never use brittle `html[data-theme="light"] .bg-[#...] !important` overrides.
Define semantic CSS custom properties on `:root` (Light Default) and
`html[data-theme="dark"]` (Dark Mode), paired with Tailwind v4
`@custom-variant dark (&:where([data-theme="dark"], [data-theme="dark"] *));`.

| Semantic Token | Light Mode (Default) | Dark Mode | Role |
| :--- | :--- | :--- | :--- |
| `--cc-canvas` | `#F5F6F8` | `#0B0C0F` | Stage backdrop & timeline well (60%) |
| `--cc-surface` | `#FFFFFF` | `#131418` | Top bar, icon rails, drawers, track lanes (30%) |
| `--cc-surface-subtle` | `#F0F2F5` | `#1B1D24` | Secondary inputs, hover fills, segmented tracks |
| `--cc-surface-hover` | `#E6E9EF` | `#242731` | Active hover surface |
| `--cc-border` | `#E5E7EB` | `#242730` | Primary 1px hairline divider |
| `--cc-border-strong` | `#D1D5DB` | `#343844` | Input borders & focused chrome |
| `--cc-text` | `#111215` | `#F4F4F6` | Primary high-contrast ink (WCAG AA+) |
| `--cc-text-secondary` | `#4B5563` | `#A1A6B4` | Secondary labels & body copy |
| `--cc-text-muted` | `#6B7280` | `#747987` | Subtle hints, timestamps, inactive icons |
| `--cc-accent` | `#00CAE0` | `#00CAE0` | CapCut Turquoise active focus, clip outline, playhead accent (10%) |
| `--cc-accent-ink` | `#00899B` | `#22D3EE` | Accessible turquoise text on light/dark surfaces |
| `--cc-accent-soft` | `rgba(0, 202, 224, 0.12)` | `rgba(0, 202, 224, 0.16)` | Active rail item & selected tint |
| `--cc-cta-bg` | `#111215` | `#F4F4F6` | Primary Export CTA background |
| `--cc-cta-text` | `#FFFFFF` | `#0B0C0F` | Primary Export CTA text |
| `--cc-stage-video` | `#07080A` | `#050507` | Matte color-accurate video viewport |
| `--cc-danger` | `#E5484D` | `#F87171` | Destructive actions & alerts |
| `--cc-success` | `#16A34A` | `#34D399` | Completed states & audio waveforms |
| `--cc-warning` | `#D97706` | `#FBBF24` | Cautions, markers & focal handles |

---

## 3. Typography & Spatial Rules

- **Fonts**: `Plus Jakarta Sans` for UI & labels (`11px–14px`, weights `400`
  and `600`); `JetBrains Mono` with `font-variant-numeric: tabular-nums` for
  all timecodes, percentages, FPS, audio dB/LUFS, and numeric readouts.
- **Single-Line Controls**: Every button, rail label, and tab must use
  `whitespace-nowrap shrink-0` (with `truncate` where dynamic).
- **Zero-Pill Metadata**: Render static metadata (clip counts, durations,
  language codes) as quiet inline text separated by `·` rather than pill chips.
- **Motion Budget**: Drawer toggles and hover transitions settle in `150ms–180ms`
  using `cubic-bezier(0.16, 1, 0.3, 1)`. Animate only compositor-friendly
  properties where possible.

---

## 4. Bilingual (TR / EN) Localization Contract

- Every UI label, tooltip, empty state, and menu option must support both
  Turkish (`tr`) and English (`en`) via the project's `lang` state and
  `TRANSLATIONS` dictionary.
- Rail icon labels stay concise (1–2 short words max) in both languages so
  rail widths never overflow:
  - Left Rail: `Medya / Media`, `Deşifre / Transcript`, `Viral / Viral`,
    `Ses / Audio`, `Altyazı / Captions`, `Efektler / Effects`.
  - Right Rail: `Temel / Basic`, `Metin / Text`, `Dublaj / Dubbing`,
    `Geçiş / Transitions`, `Kurgu / Edit`, `Ses / Mix`.

---

## 5. Clean-Code & Zero-Dead-Code Engineering Rules

1. **No Unreachable Components**: Remove modals, panels, or routes whose open
   state can never be triggered.
2. **No Unused Imports, Vars, or Props**: Every declared state hook, callback,
   and prop must be actively wired to a working user interaction.
3. **No `!important` Theme Hacks**: Theme styling belongs exclusively in
   semantic CSS variables and Tailwind `dark:*` utilities.
4. **Zero Feature Loss**: Refactoring layout chrome must preserve 100% of
   existing domain engines (Harfiyen ASR/Translation, T1/T2 live editing & AI
   segment re-translation, Viral Clip Scanner & multi-scene Reel compiler,
   Director & Scoreboard OCR, Smart Single/Duo Face Framing, Multi-Speaker
   TTS/Voice Cloning, LUT/Color Grading, Multi-Track Timeline, and Video +
   SRT/VTT/TXT Export).
