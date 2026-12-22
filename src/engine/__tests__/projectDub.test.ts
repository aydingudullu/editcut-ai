import { describe, expect, it } from 'vitest';
import type { CaptionWord } from '../../types/studio';
import {
  buildAutoDubOptions,
  EDGE_ALLOWED_VOICES,
  edgeVoiceForLang,
  guessCaptionLang,
  orderEdgeVoicePool,
  pickDubVoice,
  planProjectDub,
  voiceSpeaksLang,
} from '../projectDub';
import { EDGE_VOICE_PRESETS } from '../dubbingCatalog';
import { applyIntentGuard, detectDubTargetLang } from '../../../server/chatEdit';

const words = (text: string): CaptionWord[] =>
  text.split(/\s+/).map((t, i) => ({ id: `w${i}`, text: t, startTime: i * 0.4, endTime: i * 0.4 + 0.35, censored: false }));

const TR = words('Bugün sizlere çok güzel bir şey göstereceğim ve bu işin sırrı burada');
const EN = words('Today I want to show you something that is really great and this is the trick');

describe('projectDub planning', () => {
  it('guesses Turkish and English captions', () => {
    expect(guessCaptionLang(TR)).toBe('tr');
    expect(guessCaptionLang(EN)).toBe('en');
    expect(guessCaptionLang(words('ok'))).toBeNull();
  });

  it('dubs the original when no target or the target is the spoken language', () => {
    const base = { captions: TR, transcriptionLang: 'auto' as const, translationLang: 'en' as const };
    expect(planProjectDub(base)).toMatchObject({ kind: 'dub', source: 'original', translateFirst: false, voiceLang: 'tr' });
    expect(planProjectDub({ ...base, targetLang: 'tr' })).toMatchObject({ source: 'original', translateFirst: false });
  });

  it('translates first unless a translation in the target language exists', () => {
    const base = { captions: TR, transcriptionLang: 'tr' as const, targetLang: 'en' as const };
    expect(planProjectDub({ ...base, translationLang: 'en' })).toMatchObject({
      source: 'translation',
      translateFirst: true,
      voiceLang: 'en',
      originalAudioHandling: 'duck',
    });
    expect(planProjectDub({ ...base, translationLang: 'en', translatedCaptions: EN })).toMatchObject({
      source: 'translation',
      translateFirst: false,
    });
    // An existing translation in another language is not reused.
    expect(planProjectDub({ ...base, translationLang: 'de', translatedCaptions: EN })).toMatchObject({ translateFirst: true });
  });

  it('reports missing captions and keeps the audio choice', () => {
    expect(planProjectDub({ captions: [], transcriptionLang: 'auto', translationLang: 'en' })).toEqual({
      kind: 'error',
      reason: 'no_captions',
    });
    const cut = TR.map((w) => ({ ...w, cut: true }));
    expect(planProjectDub({ captions: cut, transcriptionLang: 'auto', translationLang: 'en' }).kind).toBe('error');
    expect(
      planProjectDub({ captions: TR, transcriptionLang: 'tr', translationLang: 'en', originalAudioHandling: 'mute' })
    ).toMatchObject({ originalAudioHandling: 'mute' });
  });

  it('picks allowlisted Edge voices with a multilingual fallback', () => {
    expect(pickDubVoice('tr')).toBe('tr-TR-AhmetNeural');
    expect(pickDubVoice('tr', 'female')).toBe('tr-TR-EmelNeural');
    expect(pickDubVoice('de', 'female')).toBe('de-DE-KatjaNeural');
    expect(pickDubVoice('ja')).toBe('en-US-AndrewMultilingualNeural');
    expect(buildAutoDubOptions('fr')).toMatchObject({ provider: 'edge', edgeVoiceId: 'fr-FR-HenriNeural', emotion: 'neutral' });
  });

  it('keeps extra speakers in the dub language', () => {
    expect(orderEdgeVoicePool('de-DE-ConradNeural').slice(0, 4)).toEqual([
      'de-DE-ConradNeural',
      'de-DE-KatjaNeural',
      'en-US-AndrewMultilingualNeural',
      'en-US-AvaMultilingualNeural',
    ]);
    expect(orderEdgeVoicePool('tr-TR-AhmetNeural')[1]).toBe('tr-TR-EmelNeural');
    const pool = orderEdgeVoicePool('en-US-AndrewMultilingualNeural');
    expect(pool[1]).toBe('en-US-AvaMultilingualNeural');
    expect(new Set(pool).size).toBe(pool.length);
  });
});

describe('dub intent in chat', () => {
  it('reads the target language from the direction, not the first language word', () => {
    expect(detectDubTargetLang('Türkçe videoyu İngilizceye dublajla')).toBe('en');
    expect(detectDubTargetLang('almanca dublaj yap')).toBe('de');
    expect(detectDubTargetLang('dub this into Spanish')).toBe('es');
    expect(detectDubTargetLang('videoyu dublajla')).toBeUndefined();
  });

  const deps = { allowedActionTypes: new Set(['dub_project', 'translate_captions', 'transcribe_media']) } as never;
  const summary = { mediaAssets: [{ type: 'video', name: 'a.mp4' }], clips: [], captionsCount: 0 };

  it('rescues a refused dub request into one dub_project action', () => {
    const out = { reply: 'Lütfen metni paylaşın.', actions: [] as Array<Record<string, unknown>> };
    applyIntentGuard(deps, out, 'Bu videoyu İngilizceye çevir ve dublajla, kadın sesi olsun', summary, 'tr');
    expect(out.actions).toEqual([
      { type: 'dub_project', targetLang: 'en', originalAudioHandling: 'duck', voiceGender: 'female' },
    ]);
    expect(out.reply).toContain('EN');
  });

  it('mutes the original when asked', () => {
    const out = { reply: '', actions: [] as Array<Record<string, unknown>> };
    applyIntentGuard(deps, out, 'almanca dublaj yap, orijinal sesi kapat', summary, 'tr');
    expect(out.actions[0]).toMatchObject({ type: 'dub_project', targetLang: 'de', originalAudioHandling: 'mute' });
  });
});

describe('the panel voice follows the dub language', () => {
  const AHMET = 'tr-TR-AhmetNeural';
  const EMEL = 'tr-TR-EmelNeural';

  it('switches to a native voice of the same gender', () => {
    expect(edgeVoiceForLang('tr', {}, AHMET)).toBe(AHMET);
    expect(edgeVoiceForLang('en', {}, AHMET)).toBe('en-US-AndrewMultilingualNeural');
    expect(edgeVoiceForLang('de', {}, EMEL)).toBe('de-DE-KatjaNeural');
    expect(edgeVoiceForLang('ja', {}, EMEL)).toBe('en-US-AvaMultilingualNeural');
  });

  it('keeps the voice picked for a language, and the last pick when the language is unknown', () => {
    expect(edgeVoiceForLang('de', { de: 'de-DE-ConradNeural' }, EMEL)).toBe('de-DE-ConradNeural');
    expect(edgeVoiceForLang(null, {}, EMEL)).toBe(EMEL);
  });

  it('knows which voices are tied to one language', () => {
    expect(voiceSpeaksLang('edge', AHMET, 'en')).toBe(false);
    expect(voiceSpeaksLang('edge', 'en-US-AvaMultilingualNeural', 'fr')).toBe(true);
    expect(voiceSpeaksLang('clipcut_local', 'ema-lightning-tr', 'en')).toBe(false);
    expect(voiceSpeaksLang('gemini', 'Kore', 'en')).toBe(true);
    expect(voiceSpeaksLang('edge', undefined, 'en')).toBe(true);
  });

  it('offers every voice it can switch to', () => {
    const listed = EDGE_VOICE_PRESETS.map((v) => v.id);
    expect(EDGE_ALLOWED_VOICES.filter((id) => !listed.includes(id))).toEqual([]);
  });
});
