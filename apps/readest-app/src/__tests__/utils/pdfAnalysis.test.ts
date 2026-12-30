// @vitest-environment happy-dom
import { expect, it, vi } from 'vitest';
import {
  analyzeGeometry,
  recoverPdfLayout,
  analyzePdfPage,
  invalidatePdfLayout,
  type PdfAnalysis,
  type InspectPdfPage,
} from '@/utils/pdfAnalysis';
import {
  keepPdfOriginal,
  pdfParagraphs,
  pdfRegions,
  pdfContinuation,
  literalRow,
} from '@/utils/pdfBlocks';
import { protectPdfTerms } from '@/services/translators/pdfBudget';

const run = (text: string, top: number, left = 0.1, right = 0.45) => ({
  text,
  top,
  bottom: top + 0.01,
  left,
  right,
  size: 0.01,
  vertical: false,
});
const rule = (top: number) => ({ left: 0.08, right: 0.92, top, bottom: top + 0.001 });
function layer(rows: [string, number, number, number?, number?][], mono = false) {
  const el = document.createElement('div');
  el.getBoundingClientRect = () => new DOMRect(0, 0, 1000, 1000);
  for (const [text, x, y, w = 300, h = 10] of rows) {
    const span = document.createElement('span');
    span.textContent = text;
    if (mono) span.style.fontFamily = 'monospace';
    span.getBoundingClientRect = () => new DOMRect(x, y, w, h);
    el.append(span, document.createElement('br'));
  }
  return el;
}
const empty: PdfAnalysis = { width: 1000, height: 1000, bands: [], margins: [] };

it('uses neighboring running heads and rules without removing same words in the body or TOC', () => {
  const heading = run('Data formats', 0.05);
  const title = run('Table 7. Data formats', 0.103);
  const page = run('xv', 0.964);
  const body = run('Data formats', 0.32);
  const toc = run('Sorting . . . . . . . .', 0.03);
  const num = run('72', 0.03, 0.82, 0.86);
  const analysis = analyzeGeometry(
    1000,
    1000,
    [heading, title, body, page, toc, num],
    [rule(0.07), rule(0.95)],
    [
      [heading, toc, num, title],
      [heading, title],
    ],
  );
  expect(analysis.margins.map((m) => m.text)).toEqual(['Data formats', 'xv']);
  const doc = layer([
    ['Data formats', 100, 50],
    ['Data formats', 100, 320],
    ['xv', 100, 964],
  ]);
  expect(pdfParagraphs(doc, analysis)).toEqual(['Data formats']);
  expect(doc.querySelectorAll('span')).toHaveLength(3);
});
it('preserves a vector grid, excludes its cells and retains the caption and footnote', () => {
  const analysis = analyzeGeometry(
    1000,
    1000,
    [run('Table 8. Conditions', 0.1, 0.35, 0.65), run('Power', 0.18)],
    Array.from({ length: 5 }, (_, i) => ({
      left: 0.1 + i * 0.2,
      right: 0.101 + i * 0.2,
      top: 0.12,
      bottom: 0.45,
    })),
    [],
  );
  const lines = pdfParagraphs(
    layer([
      ['Table 8. Conditions', 350, 100],
      ['Power', 130, 180],
      ['VCC', 420, 250],
      ['1. Input is required.', 100, 480],
    ]),
    analysis,
  );
  expect(lines.filter((_, i) => !keepPdfOriginal(lines, i))).toEqual([
    'Table 8. Conditions',
    '1. Input is required.',
  ]);
  expect(pdfRegions(lines)).toMatchObject([{ start: 1, end: 3 }]);
});
it('orders column runs within spanning headings', () => {
  const lines = pdfParagraphs(
    layer([
      ['A.', 50, 90],
      ['C.', 560, 90],
      ['B.', 50, 130],
      ['D.', 560, 130],
      ['Spanning title', 50, 180, 900],
      ['E.', 50, 230],
      ['F.', 560, 230],
    ]),
    { ...empty, columns: 0.5 },
  );
  expect(lines.join(' ')).toBe('A. B. C. D. Spanning title E. F.');
});
it('keeps a multi-language listing copyable with geometry-based indentation', () => {
  const lines = pdfParagraphs(
    layer(
      [
        ['def build():', 50, 150],
        ['return value', 74, 164],
        ['This explains the result.', 50, 220],
      ],
      true,
    ),
    { ...empty, bands: [{ kind: 'code', top: 0.14, bottom: 0.19, left: 0.04, right: 0.91 }] },
  );
  expect(lines).toEqual(['def build():', '    return value', 'This explains the result.']);
  expect(pdfRegions(lines)).toEqual([]);
  expect(keepPdfOriginal(lines, 2)).toBe(false);
});
it.each([
  'PS C:\\Tools> Get-Item foo',
  '[ERROR] build failed',
  '"target": "arm",',
  'enabled: true',
  '<build mode="release">',
  'main.cpp:21:7: error: unresolved symbol',
  'int main() {',
  '#!/bin/sh',
  'git status',
  'from os import path',
])('preserves %s', (text) => expect(literalRow(text)).toBe(true));
it.each([
  'When using foo() the argument is optional.',
  "words: 'Where did it go?'",
  'Use GPIO and I2C at 3.3 V.',
])('translates prose %s', (t) => expect(literalRow(t)).toBe(false));
it('joins context past a chart and its caption without treating its labels as prose', async () => {
  const lines = pdfParagraphs(
    layer([
      ['The system generates configu-', 40, 100],
      ['Figure 2. Logic', 350, 200],
      ['ON', 100, 260, 40, 7],
    ]),
    { ...empty, bands: [{ kind: 'figure', top: 0.23, bottom: 0.4, left: 0.05, right: 0.95 }] },
  );
  expect(await pdfContinuation(lines, 0, 0, async () => ['ration data.'])).toEqual({
    before: '',
    after: 'ration data.',
  });
});
it('protects literals without exceeding the request budget or accepting missing markers', () => {
  const text = 'Set GPIO_A[7:0] and PB12 to −3.3 V at 40 °C, 0xAA, 0b01, Cortex-M7, α.';
  const p = protectPdfTerms(text, 1024)!;
  expect(p.masked).not.toMatch(/GPIO|PB12|−3.3|0xAA|Cortex/);
  expect(p.restore(p.masked)).toBe(text);
  expect(p.restore(p.masked + ' QZ0Q')).toBeUndefined();
  expect(p.restore('丢失标记')).toBeUndefined();
  expect(protectPdfTerms(text, 2)).toBeUndefined();
});
it('maps transformed bitmap operations once and invalidates only the requested page', async () => {
  const inspect = vi.fn(async (_index, visit) =>
    visit(
      {
        getViewport: () => ({ width: 100, height: 200, transform: [1, 0, 0, -1, 0, 200] }),
        getTextContent: async () => ({ items: [] }),
        getOperatorList: async () => ({}),
      },
      function* () {
        yield [9, [], { ctm: [0, 60, -80, 0, 90, 20] }];
      },
      { paintImageXObject: 9 },
    ),
  );
  const book = { sections: [{}], inspectPdfPage: inspect as InspectPdfPage };
  const a = await analyzePdfPage(book, 0);
  expect(a?.bands[0]).toMatchObject({
    left: 0.1,
    right: 0.9,
    top: 0.1,
    bottom: 0.4,
    kind: 'figure',
  });
  expect(await analyzePdfPage(book, 0)).toBe(a);
  invalidatePdfLayout(book, 0);
  await analyzePdfPage(book, 0);
  expect(inspect).toHaveBeenCalledTimes(2);
});
it('matches mobile percentage anchors and does not erase a body occurrence', () => {
  const el = layer([
    ['Reference', 100, 130],
    ['Reference', 100, 340],
    ['Read this.', 100, 470],
  ]);
  el.querySelector('span')!.style.top = '5%';
  expect(pdfParagraphs(el, { ...empty, margins: [run('Reference', 0.05)] }).join(' ')).toBe(
    'Reference Read this.',
  );
});
it('requires corroboration for a running pair when the operator stream is unavailable', () => {
  const doc = layer([
    ['AB123', 100, 50, 100],
    ['System overview', 700, 50, 200],
    ['See AB123.', 100, 340],
    ['Manual32 Rev 2', 380, 925, 180],
    ['23/140', 830, 925, 80],
  ]);
  const lines = pdfParagraphs(doc);
  expect(lines).toEqual(['See AB123.']);
  expect(pdfRegions(lines).every((b) => b.top > 0.06 && b.bottom < 0.925)).toBe(true);
  expect(
    pdfParagraphs(
      layer([
        ['AB123', 100, 50, 100],
        ['System overview', 700, 50, 200],
        ['23/140', 830, 925, 80],
      ]),
    ).join(' '),
  ).toContain('AB123');
});
it('recovers a ruled table from a small preview only for captioned pages', async () => {
  const preview = vi.fn(async () => new Blob());
  await recoverPdfLayout(layer([['An ordinary page.', 100, 200]]), preview);
  expect(preview).not.toHaveBeenCalled();
  const close = vi.fn();
  vi.stubGlobal('createImageBitmap', async () => ({ width: 400, height: 500, close }));
  const data = new Uint8ClampedArray(400 * 500 * 4).fill(255);
  for (let y = 70; y < 330; y++)
    for (const x of [50, 130, 210, 290, 370]) data[(y * 400 + x) * 4] = 0;
  const context = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
    drawImage: vi.fn(),
    getImageData: () => ({ data }),
  } as unknown as CanvasRenderingContext2D);
  try {
    const doc = layer([
      ['Table 1. Index', 350, 110],
      ['Key', 160, 190],
      ['Description', 390, 230],
    ]);
    const result = await recoverPdfLayout(doc, preview);
    expect(result?.bands[0]?.kind).toBe('table');
    expect(close).toHaveBeenCalledOnce();
  } finally {
    context.mockRestore();
    vi.unstubAllGlobals();
  }
});
