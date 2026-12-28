// @vitest-environment node
import { describe, it, expect, vi, beforeEach } from 'vitest';

const { generateTextMock } = vi.hoisted(() => ({ generateTextMock: vi.fn() }));

vi.mock('ai', async (importOriginal) => {
  const actual = await importOriginal<typeof import('ai')>();
  return { ...actual, generateText: generateTextMock };
});
vi.mock('@/services/ai/utils/httpFetch', () => ({ getAIFetch: () => vi.fn() }));

import { createOpenAICompatibleTranslator } from '@/services/translators/custom/openaiCompatible';
import { renderPrompt, DEFAULT_TRANSLATION_PROMPT } from '@/services/translators/custom/prompts';
import { ErrorCodes } from '@/services/translators/types';
import type { CustomTranslator } from '@/types/translation';

const config: CustomTranslator = {
  id: 'abc',
  type: 'openai-compatible',
  name: 'My LLM',
  baseUrl: 'https://llm.example.com/v1',
  apiKey: 'sk-test',
  model: 'gpt-test',
  addedAt: 1,
  updatedAt: 1,
};

type GenerateArgs = { system: string; prompt: string };
const lastCall = (n = -1): GenerateArgs => generateTextMock.mock.calls.at(n)![0] as GenerateArgs;

const numbered = (texts: string[]) => texts.map((t, i) => `[${i + 1}]\n${t}`).join('\n\n');

describe('renderPrompt', () => {
  it('substitutes language names and book metadata', () => {
    const out = renderPrompt('{{sourceLang}}>{{targetLang}} {{bookTitle}} / {{bookAuthor}}', {
      sourceLang: 'fr',
      targetLang: 'en',
      bookTitle: 'Candide',
      bookAuthor: 'Voltaire',
    });
    expect(out).toBe('French>English Candide / Voltaire');
  });

  it('renders auto-detect and missing metadata as neutral text', () => {
    const out = renderPrompt('{{sourceLang}}|{{bookTitle}}|', {
      sourceLang: 'AUTO',
      targetLang: 'en',
    });
    expect(out).toBe('the source language||');
  });
});

describe('createOpenAICompatibleTranslator', () => {
  beforeEach(() => {
    generateTextMock.mockReset();
  });

  it('isolates PDF chunks and bounds UTF-8 input plus template and output', async () => {
    generateTextMock.mockResolvedValue({ text: '译' });
    const t = createOpenAICompatibleTranslator(config);
    const text = 'English sentence. 汉字😀'.repeat(230);
    const result = await t.translate([text], 'AUTO', 'zh-Hans', null, false, undefined, {
      pdfTranslation: true,
      bookTitle: '书'.repeat(100),
    });
    const calls = generateTextMock.mock.calls.map(([request]) => request);
    expect(calls.length).toBeGreaterThan(1);
    const prefix = '将以下文本翻译成简体中文，只输出译文。\n\n';
    expect(calls.every((c) => c.prompt.startsWith(prefix))).toBe(true);
    expect(calls.map((c) => c.prompt.slice(prefix.length)).join('')).toBe(text);
    expect(result).toEqual(['译'.repeat(calls.length)]);
    for (const c of calls) {
      expect(c.maxOutputTokens).toBe(1792);
      expect(Buffer.byteLength(c.system + c.prompt) + 256 + c.maxOutputTokens).toBeLessThanOrEqual(
        4096,
      );
    }
  });

  it('budgets adjacent PDF fragments separately from the text being translated', async () => {
    generateTextMock.mockResolvedValue({ text: '译' });
    const t = createOpenAICompatibleTranslator(config);
    await t.translate(['current '.repeat(450)], 'AUTO', 'zh-Hans', null, false, undefined, {
      pdfTranslation: true,
      pdfContext: { before: 'preceding fragment', after: 'following fragment' },
    });
    expect(generateTextMock.mock.calls.length).toBeGreaterThan(1);
    for (const [i, [c]] of generateTextMock.mock.calls.entries()) {
      expect(c.system.includes('preceding fragment')).toBe(i === 0);
      expect(c.system.includes('following fragment')).toBe(
        i === generateTextMock.mock.calls.length - 1,
      );
      expect(c.prompt).not.toContain('fragment');
      expect(Buffer.byteLength(c.system + c.prompt) + 256 + c.maxOutputTokens).toBeLessThanOrEqual(
        4096,
      );
    }
  });

  it.each([1024, 2048, 8192, 16384])('respects a custom PDF context of %i', async (tokens) => {
    generateTextMock.mockResolvedValue({ text: '译' });
    const provider = createOpenAICompatibleTranslator({ ...config, pdfContextTokens: tokens });
    await provider.translate(
      ['Example text 中文 '.repeat(700)],
      'AUTO',
      'zh-Hans',
      null,
      false,
      undefined,
      { pdfTranslation: true, pdfContext: { before: 'A'.repeat(180), after: 'B'.repeat(180) } },
    );
    expect(generateTextMock.mock.calls.length).toBeGreaterThan(1);
    for (const [c] of generateTextMock.mock.calls) {
      expect(c.maxOutputTokens).toBeGreaterThan(0);
      expect(Buffer.byteLength(c.system + c.prompt) + 256 + c.maxOutputTokens).toBeLessThanOrEqual(
        tokens,
      );
    }
  });

  it('translates only the contents title and restores the original page number', async () => {
    generateTextMock.mockResolvedValue({ text: '目标属性' });
    const t = createOpenAICompatibleTranslator(config);
    expect(
      await t.translate(
        ['9.4. Target Properties . . . . . 102'],
        'AUTO',
        'zh-Hans',
        null,
        false,
        undefined,
        { pdfTranslation: true },
      ),
    ).toEqual(['目标属性 ... 102']);
    expect(lastCall().prompt).not.toContain('102');
  });
  it('provides the previous Chinese clause only to the first continuation chunk', async () => {
    generateTextMock.mockResolvedValue({ text: '译' });
    await createOpenAICompatibleTranslator(config).translate(
      ['immediately deal with this. '.repeat(160)],
      'AUTO',
      'zh-Hans',
      null,
      false,
      undefined,
      {
        pdfTranslation: true,
        pdfContext: {
          before: 'Rather than requiring all projects to',
          after: '',
          previousTranslation: '与其要求所有项目都',
        },
      },
    );
    expect(generateTextMock.mock.calls.length).toBeGreaterThan(1);
    for (const [i, [c]] of generateTextMock.mock.calls.entries()) {
      expect(c.system.includes('与其要求所有项目都')).toBe(i === 0);
      expect(c.prompt).not.toContain('与其要求所有项目都');
      expect(Buffer.byteLength(c.system + c.prompt) + c.maxOutputTokens + 256).toBeLessThanOrEqual(
        4096,
      );
    }
  });
  it('retries leaked instructions without sending the continuation a second time', async () => {
    generateTextMock
      .mockResolvedValueOnce({ text: '上文已有中文：...' })
      .mockResolvedValueOnce({ text: '立即处理' });
    const provider = createOpenAICompatibleTranslator(config);
    const result = await provider.translate(
      ['immediately deal with this'],
      'AUTO',
      'zh-Hans',
      null,
      false,
      undefined,
      {
        pdfTranslation: true,
        pdfContext: {
          before: 'requiring all projects to',
          after: '',
          previousTranslation: '要求所有项目都',
        },
      },
    );
    expect(result).toEqual(['立即处理']);
    expect(lastCall().system).not.toContain('上文已有中文');
  });
  it('rejects oversized instructions and truncated replies', async () => {
    const t = createOpenAICompatibleTranslator(config);
    const pdf = (bookTitle: string) =>
      t.translate(['Hello'], 'AUTO', 'zh-Hans', null, false, undefined, {
        pdfTranslation: true,
        bookTitle,
      });
    await expect(pdf('a'.repeat(3000))).rejects.toThrow();
    expect(generateTextMock).not.toHaveBeenCalled();
    generateTextMock.mockResolvedValue({ text: '半', finishReason: 'length' });
    await expect(pdf('Title')).rejects.toThrow();
  });

  it('translates a single text with the rendered default prompt', async () => {
    generateTextMock.mockResolvedValue({ text: 'Bonjour' });
    const t = createOpenAICompatibleTranslator(config);
    const out = await t.translate(['Hello'], 'en', 'fr', null, false, undefined, {
      bookTitle: 'Book',
    });
    expect(out).toEqual(['Bonjour']);
    const args = lastCall();
    expect(args.system).toContain(
      renderPrompt(DEFAULT_TRANSLATION_PROMPT, {
        sourceLang: 'en',
        targetLang: 'fr',
        bookTitle: 'Book',
      }),
    );
    expect(args.prompt).toBe('Hello');
    expect(t.name).toBe('custom:abc');
    expect(t.label).toBe('My LLM');
  });

  it('coalesces concurrent calls into one numbered batch and splits the reply', async () => {
    generateTextMock.mockResolvedValue({ text: numbered(['Un', 'Deux', 'Trois']) });
    const t = createOpenAICompatibleTranslator(config);
    const results = await Promise.all([
      t.translate(['One'], 'en', 'fr'),
      t.translate(['Two', 'Three'], 'en', 'fr'),
    ]);
    expect(results).toEqual([['Un'], ['Deux', 'Trois']]);
    expect(generateTextMock).toHaveBeenCalledTimes(1);
    expect(lastCall().prompt).toBe(numbered(['One', 'Two', 'Three']));
    expect(lastCall().system).toContain('[n]');
  });

  // Small batches with several in flight show the first paragraphs sooner
  // while still cutting the request count.
  it('sends up to 4 paragraphs per request with 4 requests in flight', async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    generateTextMock.mockImplementation(async ({ prompt }: GenerateArgs) => {
      await gate;
      const count = prompt.match(/^\[\d+\]$/gm)?.length ?? 1;
      return { text: numbered(Array.from({ length: count }, (_, i) => `T${i + 1}`)) };
    });
    const t = createOpenAICompatibleTranslator(config);
    const texts = Array.from({ length: 16 }, (_, i) => `P${i + 1}`);
    const pending = Promise.all(texts.map((text) => t.translate([text], 'en', 'fr')));
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(generateTextMock).toHaveBeenCalledTimes(4);
    expect(generateTextMock.mock.calls.map(([args]) => (args as GenerateArgs).prompt)).toEqual([
      numbered(['P1', 'P2', 'P3', 'P4']),
      numbered(['P5', 'P6', 'P7', 'P8']),
      numbered(['P9', 'P10', 'P11', 'P12']),
      numbered(['P13', 'P14', 'P15', 'P16']),
    ]);
    release();
    await pending;
  });

  it('falls back to one request per text when the reply has the wrong block count', async () => {
    generateTextMock
      .mockResolvedValueOnce({ text: 'Un et deux' })
      .mockResolvedValueOnce({ text: 'Un' })
      .mockResolvedValueOnce({ text: 'Deux' });
    const t = createOpenAICompatibleTranslator(config);
    const out = await t.translate(['One', 'Two'], 'en', 'fr');
    expect(out).toEqual(['Un', 'Deux']);
    expect(generateTextMock).toHaveBeenCalledTimes(3);
  });

  // Small local models (e.g. gemma3) put each marker on the same line as its
  // translation; rejecting that re-sent every paragraph on its own.
  it('splits a reply whose markers share a line with the translation', async () => {
    generateTextMock.mockResolvedValue({ text: '[1]Un\n\n[2] Deux' });
    const t = createOpenAICompatibleTranslator(config);
    const out = await t.translate(['One', 'Two'], 'en', 'fr');
    expect(out).toEqual(['Un', 'Deux']);
    expect(generateTextMock).toHaveBeenCalledTimes(1);
  });

  it('strips reasoning blocks from the reply', async () => {
    generateTextMock.mockResolvedValue({ text: '<think>hmm</think>\nBonjour' });
    const t = createOpenAICompatibleTranslator(config);
    expect(await t.translate(['Hello'], 'en', 'fr')).toEqual(['Bonjour']);
  });

  it('keeps a literal </think> that is not a leading reasoning block', async () => {
    generateTextMock.mockResolvedValue({ text: 'Il a écrit </think> au mur' });
    const t = createOpenAICompatibleTranslator(config);
    expect(await t.translate(['He wrote </think> on the wall'], 'en', 'fr')).toEqual([
      'Il a écrit </think> au mur',
    ]);
  });

  it('passes empty strings through without calling the model', async () => {
    const t = createOpenAICompatibleTranslator(config);
    expect(await t.translate(['', '  '], 'en', 'fr')).toEqual(['', '  ']);
    expect(generateTextMock).not.toHaveBeenCalled();
  });

  it('maps 401 responses to UNAUTHORIZED', async () => {
    generateTextMock.mockRejectedValue(Object.assign(new Error('bad key'), { statusCode: 401 }));
    const t = createOpenAICompatibleTranslator(config);
    await expect(t.translate(['Hello'], 'en', 'fr')).rejects.toThrow(ErrorCodes.UNAUTHORIZED);
  });

  it('rejects an aborted caller without failing the rest of the batch', async () => {
    generateTextMock.mockResolvedValue({ text: 'Deux' });
    const t = createOpenAICompatibleTranslator(config);
    const controller = new AbortController();
    const aborted = t.translate(['One'], 'en', 'fr', null, false, controller.signal);
    const kept = t.translate(['Two'], 'en', 'fr');
    controller.abort();
    await expect(aborted).rejects.toThrow();
    expect(await kept).toEqual(['Deux']);
    expect(lastCall().prompt).toBe('Two');
  });

  // tauriFetch cancels its request from the signal's abort listener and never
  // handles that call's rejection, so a timeout firing after the reply
  // arrived raised "The resource id … is invalid" for every finished request.
  it('stops the request timeout once the reply arrives', async () => {
    vi.useFakeTimers();
    // Fake timers do not drive the native AbortSignal.timeout; model it on them.
    vi.spyOn(AbortSignal, 'timeout').mockImplementation((ms) => {
      const controller = new AbortController();
      setTimeout(() => controller.abort(), ms);
      return controller.signal;
    });
    try {
      generateTextMock.mockResolvedValue({ text: 'Bonjour' });
      const t = createOpenAICompatibleTranslator(config);
      const pending = t.translate(['Hello'], 'en', 'fr');
      await vi.advanceTimersByTimeAsync(100);
      await pending;
      const { abortSignal } = generateTextMock.mock.calls[0]![0] as { abortSignal: AbortSignal };
      await vi.advanceTimersByTimeAsync(120_000);
      expect(abortSignal.aborted).toBe(false);
    } finally {
      vi.restoreAllMocks();
      vi.useRealTimers();
    }
  });

  it('uses a cache key that changes with the model and the prompt', () => {
    const t = createOpenAICompatibleTranslator(config);
    const other = createOpenAICompatibleTranslator({ ...config, model: 'other' });
    const k1 = t.getCacheKey!('en', 'fr', {});
    expect(k1.startsWith('custom:abc#')).toBe(true);
    expect(other.getCacheKey!('en', 'fr', {})).not.toBe(k1);
    expect(t.getCacheKey!('en', 'fr', { bookTitle: 'X' })).not.toBe(k1);
  });
});
