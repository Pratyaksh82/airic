import { describe, it, expect } from 'vitest';
import {
  buildDeterministicQuestion,
  parseGeminiJsonReply,
  processIngest,
  processNextTurn
} from '../server/vivaCoreHandler.mjs';
import { cleanSpeechText, selectFemaleVoice } from '../lib/speechService';

describe('Viva API Core Handler', () => {
  it('parses clean JSON and fenced markdown JSON from Gemini', () => {
    const clean = parseGeminiJsonReply(
      '{"reply":"Walk through line 4.","rubricScore":82,"feedbackNote":"Good tradeoff reasoning"}'
    );
    expect(clean?.reply).toBe('Walk through line 4.');
    expect(clean?.rubricScore).toBe(82);
    expect(clean?.feedbackNote).toBe('Good tradeoff reasoning');

    const fenced = parseGeminiJsonReply(
      '```json\n{"reply":"Explain fallback.","rubricScore":140,"feedbackNote":"Clamped score"}\n```'
    );
    expect(fenced?.reply).toBe('Explain fallback.');
    expect(fenced?.rubricScore).toBe(100);
  });

  it('handles plain text fallback gracefully when JSON is absent', () => {
    const plain = parseGeminiJsonReply('Why did you pick Redis here?');
    expect(plain?.reply).toBe('Why did you pick Redis here?');
    expect(plain?.rubricScore).toBeNull();
  });

  it('generates English and Hinglish deterministic counterfactual questions', () => {
    const en = buildDeterministicQuestion({
      nextState: 'COUNTERFACTUAL_CHALLENGE',
      languageMode: 'english',
      node: {
        title: 'Cache Fallback',
        keyTradeoff: 'TTL vs DB load',
        edgeCase: 'Redis connection drop',
        askedQuestions: []
      }
    });
    expect(en.toLowerCase()).toContain('redis connection drop');

    const hi = buildDeterministicQuestion({
      nextState: 'COUNTERFACTUAL_CHALLENGE',
      languageMode: 'hinglish',
      node: {
        title: 'Cache Fallback',
        keyTradeoff: 'TTL vs DB load',
        edgeCase: 'Redis connection drop',
        askedQuestions: []
      }
    });
    expect(hi.toLowerCase()).toContain('maan lijiye');
  });

  it('returns gemini source when LLM mock succeeds and deterministic fallback when null', async () => {
    const mockOk = await processNextTurn(
      {
        nextState: 'DEEP_PROBE',
        node: { title: 'JWT Auth', codeSnippet: 'jwt.verify()', askedQuestions: [] },
        studentAnswer: 'We verify JWT signature first.',
        friction: { cognitiveLoadScore: 15, readingAnomalyScore: 10 }
      },
      {
        callGeminiFn: async () =>
          '{"reply":"How do you revoke a stolen token before expiry?","rubricScore":78,"feedbackNote":"Solid base"}'
      }
    );
    expect(mockOk.source).toBe('gemini');
    expect(mockOk.rubricScore).toBe(78);

    const mockFail = await processNextTurn(
      {
        nextState: 'COGNITIVE_SCAFFOLD',
        node: { title: 'JWT Auth', edgeCase: 'expired token', askedQuestions: [] },
        studentAnswer: 'Not sure.',
        friction: { cognitiveLoadScore: 68, readingAnomalyScore: 10 }
      },
      { callGeminiFn: async () => null }
    );
    expect(mockFail.source).toBe('deterministic');
    expect(mockFail.reply).toContain('JWT Auth');
  });

  it('parses Concept Nodes in processIngest and returns null on malformed output', async () => {
    const ok = await processIngest(
      { title: 'Sample', rawText: 'code here' },
      {
        callGeminiFn: async () =>
          '```json\n[{"title":"Node A","summary":"S","codeSnippet":"x=1","keyTradeoff":"T","edgeCase":"E"}]\n```'
      }
    );
    expect(ok.nodes).toHaveLength(1);
    expect(ok.nodes![0].title).toBe('Node A');

    const bad = await processIngest(
      { title: 'Sample', rawText: 'code here' },
      { callGeminiFn: async () => 'NOT_VALID_JSON' }
    );
    expect(bad.nodes).toBeNull();
  });

  it('strictly selects female voices and skips David/Ravi male defaults', () => {
    const fakeVoices = [
      { name: 'Microsoft David - English (United States)', lang: 'en-US' },
      { name: 'Microsoft Ravi - English (India)', lang: 'en-IN' },
      { name: 'Microsoft Zira - English (United States)', lang: 'en-US' },
      { name: 'Microsoft Neerja Online (Natural) - English (India)', lang: 'en-IN' },
      { name: 'Microsoft Swara Online (Natural) - Hindi (India)', lang: 'hi-IN' }
    ] as unknown as SpeechSynthesisVoice[];

    const enPicked = selectFemaleVoice(fakeVoices, 'english');
    expect(enPicked?.name).toContain('Neerja');

    const hiPicked = selectFemaleVoice(fakeVoices, 'hinglish');
    expect(hiPicked?.name).toContain('Swara');

    const davidOnlyPlusZira = [fakeVoices[0], fakeVoices[1], fakeVoices[2]];
    expect(selectFemaleVoice(davidOnlyPlusZira, 'english')?.name).toContain('Zira');

    expect(cleanSpeechText('**Hello** `code` 🎯')).toBe('Hello code');
  });
});
