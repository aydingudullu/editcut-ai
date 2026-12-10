import { describe, expect, it, vi } from 'vitest';
import type { GoogleGenAI } from '@google/genai';
import {
  formatGeminiUserError,
  GEMINI_FALLBACK_MODEL,
  GEMINI_PRIMARY_MODEL,
  generateGeminiWithFallback,
  isTransientGeminiError,
} from '../../../server/geminiRetry';

describe('geminiRetry', () => {
  const noSleep = async () => {};

  it('detects transient 503 UNAVAILABLE errors', () => {
    const err = new Error(
      '{"error":{"code":503,"message":"This model is currently experiencing high demand.","status":"UNAVAILABLE"}}'
    );
    expect(isTransientGeminiError(err)).toBe(true);
    expect(formatGeminiUserError(err, 'tr')).toContain('503');
    expect(formatGeminiUserError(err, 'tr')).not.toContain('{"error"');
  });

  it('retries primary once and falls back to gemini-3.5-flash-lite on persistent 503', async () => {
    const modelsCalled: string[] = [];
    const generateContent = vi.fn(async (args: { model: string }) => {
      modelsCalled.push(args.model);
      if (args.model === GEMINI_PRIMARY_MODEL) {
        throw new Error('{"error":{"code":503,"status":"UNAVAILABLE","message":"high demand"}}');
      }
      return { text: '{"ok":true}', candidates: [] };
    });
    const fakeAi = { models: { generateContent } } as unknown as GoogleGenAI;

    const result = await generateGeminiWithFallback(
      fakeAi,
      { model: GEMINI_PRIMARY_MODEL, contents: 'hello' },
      { sleep: noSleep, language: 'tr' }
    );

    expect(result.fellBack).toBe(true);
    expect(result.modelUsed).toBe(GEMINI_FALLBACK_MODEL);
    expect(modelsCalled).toEqual([
      GEMINI_PRIMARY_MODEL,
      GEMINI_PRIMARY_MODEL,
      GEMINI_FALLBACK_MODEL,
    ]);
  });

  it('does not retry non-transient 400 errors', async () => {
    const generateContent = vi.fn(async () => {
      throw new Error('Invalid argument: malformed prompt');
    });
    const fakeAi = { models: { generateContent } } as unknown as GoogleGenAI;

    await expect(
      generateGeminiWithFallback(fakeAi, { model: GEMINI_PRIMARY_MODEL, contents: 'bad' }, { sleep: noSleep })
    ).rejects.toThrow(/Invalid argument/);
    expect(generateContent).toHaveBeenCalledTimes(1);
  });
});
