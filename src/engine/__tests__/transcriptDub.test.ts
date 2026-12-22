import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CaptionWord, SpeakerProfile } from '../../types/studio';
import { buildDubTrack, dubCorrections, DUB_SAMPLE_RATE as SR, readMonoWav16 } from '../dubRevision';
import { buildAutoDubOptions } from '../projectDub';
import { assignSpeakerVoices, genderFromPitches, voiceGenderOf } from '../speakerVoices';
import { encodeMonoWavBlob, synthesizeTimeAlignedTranscriptDub } from '../transcriptDubbingEngine';

const LINES = ['Bir.', 'İki.', 'Üç.', 'Dört.', 'Beş.', 'Altı.'];
/** Far apart, so each line is its own request. */
const words = (texts: string[], step = 5): CaptionWord[] =>
  texts.map((text, i) => ({ id: `w${i}`, text, startTime: i * step, endTime: i * step + 1, censored: false }));

let requests: Array<{ text: string; voiceName: string }> = [];
let refuse: (text: string) => boolean = () => false;
let voiceSec = 1;

class FakeAudioContext {
  async decodeAudioData(buffer: ArrayBuffer) {
    const wav = readMonoWav16(buffer)!;
    return { sampleRate: wav.sampleRate, getChannelData: () => wav.samples };
  }
  async close() {}
}

beforeEach(() => {
  requests = [];
  refuse = () => false;
  voiceSec = 1;
  vi.stubGlobal('window', { AudioContext: FakeAudioContext });
  vi.stubGlobal('fetch', async (_url: string, init: { body: string }) => {
    const body = JSON.parse(init.body) as { text: string; voiceName: string };
    requests.push(body);
    if (refuse(body.text)) return new Response(JSON.stringify({ error: 'Metin reddedildi' }), { status: 400 });
    const wav = await encodeMonoWavBlob(new Float32Array(Math.round(voiceSec * SR)).fill(0.2), SR).arrayBuffer();
    return new Response(JSON.stringify({ audioBase64: Buffer.from(wav).toString('base64'), mimeType: 'audio/wav' }));
  });
});
afterEach(() => vi.unstubAllGlobals());

const dub = (w: CaptionWord[], extra: object = {}, speakers: SpeakerProfile[] = []) =>
  synthesizeTimeAlignedTranscriptDub({
    ...buildAutoDubOptions('tr'),
    words: w,
    speakers,
    autoMultiSpeaker: true,
    lang: 'tr',
    ...extra,
  } as Parameters<typeof synthesizeTimeAlignedTranscriptDub>[0]);

describe('a line that cannot be read', () => {
  it('stays silent while the rest of the dub is delivered', async () => {
    refuse = (t) => t.includes('Üç');
    const out = await dub(words(LINES));
    expect(out.failedLines).toEqual([2]);
    expect(out.failureReason).toBe('Metin reddedildi');
    expect(out.placements[2].end).toBe(out.placements[2].start);
    expect(out.placements[3].end).toBeGreaterThan(out.placements[3].start);
    expect(requests).toHaveLength(6);
  });

  it('does not cost a short dub either', async () => {
    refuse = (t) => t.includes('İki');
    expect((await dub(words(LINES.slice(0, 3)))).failedLines).toEqual([1]);
  });

  it('gives the reason when no line could be read', async () => {
    refuse = () => true;
    await expect(dub(words(LINES.slice(0, 1)))).rejects.toThrow('Metin reddedildi');
  });

  it('stops when the service itself fails, and the next try does not ask for ready lines again', async () => {
    const texts = LINES.map((t) => `Tekrar ${t}`);
    refuse = (t) => /Dört|Beş|Altı/.test(t);
    await expect(dub(words(texts))).rejects.toThrow('kalan yerden devam');
    requests = [];
    refuse = () => false;
    const out = await dub(words(texts));
    expect(requests.map((r) => r.text)).toEqual(texts.slice(3));
    expect(out.failedLines).toEqual([]);
  });
});

describe('dubbing everything again', () => {
  it('keeps a corrected line without reading it again', async () => {
    const first = await dub(words(LINES));
    const samples = readMonoWav16(await first.wavBlob.arrayBuffer())!.samples;
    const track = buildDubTrack({ assetId: 'd', source: 'original', ...first });
    track.lines[1] = { ...track.lines[1], text: 'İkki.', take: 1 };
    requests = [];
    const again = await dub(words(LINES), { corrections: dubCorrections(track, samples) });
    expect(requests.map((r) => r.text)).not.toContain('İki.');
    expect(requests).toHaveLength(5);
    expect(again.readings[1]).toEqual({ text: 'İkki.', take: 1 });
  });

  it('reads the corrected text with a newly chosen voice', async () => {
    const first = await dub(words(LINES));
    const samples = readMonoWav16(await first.wavBlob.arrayBuffer())!.samples;
    const track = buildDubTrack({ assetId: 'd', source: 'original', ...first });
    track.lines[1] = { ...track.lines[1], text: 'İkki.', take: 1 };
    requests = [];
    await dub(words(LINES), { corrections: dubCorrections(track, samples), edgeVoiceId: 'tr-TR-EmelNeural' });
    expect(requests.map((r) => r.text)).toContain('İkki.');
  });
});

describe('keeping up with the picture', () => {
  it('catches up with lines 45% too long instead of drifting further behind', async () => {
    voiceSec = 2.9;
    const texts = Array.from({ length: 30 }, (_, i) => `Cümle ${i}.`);
    const w = texts.flatMap((t, i) =>
      t.split(' ').map((text, k) => ({
        id: `${i}_${k}`,
        text,
        startTime: i * 2 + k,
        endTime: i * 2 + k + 0.95,
        censored: false,
        speakerId: i % 2 ? 'a' : 'b',
      }))
    );
    const out = await dub(w);
    const late = out.placements.map((p, i) => p.start - out.segments[i].startTime);
    expect(Math.max(...late)).toBeLessThan(1);
    expect(out.rushedLines.length).toBeGreaterThan(0);
  });
});

describe('a voice for each speaker', () => {
  it('reads men with male and women with female voices', async () => {
    const speakers: SpeakerProfile[] = [
      { id: 'k', name: 'Kadın', color: '#fff', voiceGender: 'female' },
      { id: 'e', name: 'Erkek', color: '#fff', voiceGender: 'male' },
    ];
    await dub(words(['Selam.', 'Merhaba.']).map((x, i) => ({ ...x, speakerId: i ? 'e' : 'k' })), {}, speakers);
    expect(requests.map((r) => voiceGenderOf(r.voiceName))).toEqual(['female', 'male']);
  });

  it('repeats a matching voice before using one of the other gender', () => {
    const gender = (v: string) => (v.startsWith('m') ? ('male' as const) : ('female' as const));
    const men = ['1', '2', '3'].map((id) => ({ id, gender: 'male' as const }));
    expect([...assignSpeakerVoices(['f1', 'm1', 'm2'], men, gender).values()]).toEqual(['m1', 'm2', 'm1']);
  });

  it('tells gender from the median pitch', () => {
    expect(genderFromPitches([110, 120, 400])).toBe('male');
    expect(genderFromPitches([210, 200])).toBe('female');
    expect(genderFromPitches([0])).toBeUndefined();
  });
});
