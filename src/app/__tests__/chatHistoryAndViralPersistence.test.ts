import { describe, expect, it } from 'vitest';
import {
  buildAgentHistoryMessages,
  sanitizeStoredMessages,
  type ChatEditMessage,
} from '../../components/ChatEditPanel';
import { buildTimelineBrief, type AgentContext } from '../chatAgentTools';
import { createEmptyProject } from '../projectFactory';
import type { ViralClipCandidate } from '../../types/studio';

describe('ChatEditPanel persistence & AI history memory', () => {
  it('sanitizes stale pending flags and running steps without discarding findings', () => {
    const raw: ChatEditMessage[] = [
      { id: 'u1', role: 'user', content: 'viral klip hazırla', createdAt: 10 },
      {
        id: 'a1',
        role: 'assistant',
        content: '2 viral sahne buldum.',
        pending: true,
        steps: [
          { label: 'Kurgu uygulanıyor: scan_viral_clips', status: 'running', detail: '2 sahne' },
        ],
        toolMemory: '2 viral sahne bulundu: 1) "Hook" (00:12–00:41)',
        createdAt: 11,
      },
    ];

    const cleaned = sanitizeStoredMessages(raw);
    expect(cleaned).toHaveLength(2);
    expect(cleaned[1].pending).toBe(false);
    expect(cleaned[1].steps?.[0].status).toBe('warn');
    expect(cleaned[1].content).toBe('2 viral sahne buldum.');
    expect(cleaned[1].toolMemory).toContain('00:12–00:41');
  });

  it('includes full conversation history, tool findings, applied summaries, and actions for the AI', () => {
    const history: ChatEditMessage[] = [
      { id: 'u1', role: 'user', content: 'viral klip hazırla', createdAt: 1 },
      {
        id: 'a1',
        role: 'assistant',
        content: '2 viral sahne buldum.',
        appliedSummary: '2 viral sahne bulundu: 1) "Giriş Kancası" (00:12–00:41, skor 92), 2) "Final" (01:04–01:32, skor 87)',
        toolMemory: '2 viral sahne bulundu: 1) "Giriş Kancası" (00:12–00:41)',
        actions: [{ type: 'scan_viral_clips' }],
        createdAt: 2,
      },
      { id: 'u2', role: 'user', content: '1. sahneyi 9:16 dikey yap', createdAt: 3 },
      { id: 'a2', role: 'assistant', content: '', error: 'network error', createdAt: 4 },
      { id: 'a3', role: 'assistant', content: '', pending: true, createdAt: 5 },
    ];

    const wire = buildAgentHistoryMessages(history);
    expect(wire).toHaveLength(3);
    expect(wire[0]).toEqual({ role: 'user', content: 'viral klip hazırla' });
    expect(wire[1].role).toBe('assistant');
    expect(wire[1].content).toContain('2 viral sahne buldum.');
    expect(wire[1].content).toContain('[summary] 2 viral sahne bulundu');
    expect(wire[1].content).toContain('[turn findings] 2 viral sahne bulundu');
    expect(wire[1].content).toContain('[applied actions]');
    expect(wire[2]).toEqual({ role: 'user', content: '1. sahneyi 9:16 dikey yap' });
  });

  it('exposes persisted viralCandidates inside buildTimelineBrief so AI remembers detected clips without rescanning', () => {
    const viralCandidates: ViralClipCandidate[] = [
      {
        id: 'vc_1',
        assetId: 'a1',
        assetIndex: 0,
        startTime: 12.5,
        endTime: 41.2,
        durationSec: 28.7,
        viralScore: 91,
        audioEnergyScore: 84,
        raisedVoiceScore: 78,
        dialogueScore: 88,
        peakDbDelta: 6.2,
        title: 'Şaşırtıcı Açılış',
        hookHeadline: 'BUNU KİMSE BEKLEMİYORDU',
        reason: 'Yüksek enerji ve güçlü kanca',
        transcriptExcerpt: 'Bunu kimse beklemiyordu...',
        suggestedLayout: 'auto_speaker',
        scoredBy: 'GEMINI',
      },
      {
        id: 'vc_2',
        assetId: 'a1',
        assetIndex: 0,
        startTime: 65,
        endTime: 96,
        durationSec: 31,
        viralScore: 86,
        audioEnergyScore: 80,
        raisedVoiceScore: 72,
        dialogueScore: 82,
        peakDbDelta: 5.1,
        title: 'Büyük İtiraf',
        hookHeadline: 'GERÇEK SONUNDA ORTAYA ÇIKTI',
        reason: 'Duygusal kırılma noktası',
        transcriptExcerpt: 'Gerçek sonunda ortaya çıktı...',
        suggestedLayout: 'auto_speaker',
        scoredBy: 'GEMINI',
      },
    ];

    const ctx: AgentContext = {
      project: createEmptyProject('tr'),
      assets: [],
      scenes: [],
      viralCandidates,
      selectedClipId: null,
      playhead: 0,
    };

    const brief = buildTimelineBrief(ctx) as {
      viralCandidates?: Array<{ id: string; title: string; start: number; end: number; score: number }>;
    };
    expect(brief.viralCandidates).toHaveLength(2);
    expect(brief.viralCandidates?.[0]).toMatchObject({
      id: 'vc_1',
      title: 'Şaşırtıcı Açılış',
      start: 12.5,
      end: 41.2,
      score: 91,
    });
    expect(brief.viralCandidates?.[1]).toMatchObject({
      id: 'vc_2',
      title: 'Büyük İtiraf',
      start: 65,
      end: 96,
      score: 86,
    });
  });
});
