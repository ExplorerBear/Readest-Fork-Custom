// @vitest-environment happy-dom
import { expect, it, vi } from 'vitest';
it('keeps individual TOC rows, code comments and merged table cells in place', () => {
  const layer = document.createElement('div');
  layer.getBoundingClientRect = () => new DOMRect(0, 0, 600, 800);
  layer.innerHTML =
    '<span>One . . . . 1</span><br><span>Two . . . . 2</span><br><span># Main target</span><br><span>Category</span><span>Example</span><span>Flag</span><br><span>Ninja</span><br><span>Text follows.</span><br>';
  layer.querySelectorAll('span').forEach((el, i) => {
    el.getBoundingClientRect = () =>
      new DOMRect(
        [40, 40, 40, 70, 260, 480, 260, 40][i]!,
        [40, 52, 64, 90, 90, 90, 104, 140][i]!,
        44,
        10,
      );
  });
  const rows = pdfParagraphs(layer);
  expect(rows.slice(0, 2)).toEqual(['One . . . . 1', 'Two . . . . 2']);
  expect(rows.map((_, i) => keepPdfOriginal(rows, i))).toEqual([
    false,
    false,
    true,
    true,
    true,
    false,
  ]);
});
import { pdfPromptText } from '@/services/translators/pdfBudget';
it('assigns a divided word to the second page exactly once', () => {
  const left = 'The system generates configu-',
    right = 'ration files.';
  expect(pdfPromptText(left, { before: '', after: right })).toEqual({
    text: 'The system generates',
    before: '',
    after: 'configuration files.',
  });
  expect(pdfPromptText(right, { before: left, after: '' })).toEqual({
    text: 'configuration files.',
    before: 'The system generates',
    after: '',
  });
});
it('keeps monospaced prose and headings but preserves multiline CMake arguments', () => {
  const layer = document.createElement('div');
  layer.innerHTML = [
    'THE END',
    'You gave us three or more;',
    'add_executable(app',
    'main.cpp',
    'helpers.cpp',
    ')',
    'This sentence should be translated.',
  ]
    .map((t) => '<span style="font-family:monospace">' + t + '</span><br>')
    .join('');
  const lines = pdfParagraphs(layer);
  expect(lines.map((_, i) => keepPdfOriginal(lines, i))).toEqual([
    false,
    false,
    true,
    true,
    true,
    true,
    false,
  ]);
});
import {
  pdfRegions,
  pdfParagraphs,
  keepPdfOriginal,
  pdfContinuation,
  literalRow,
} from '@/utils/pdfBlocks';

it('separates monospaced examples and spaced cells from explanations', () => {
  const layer = document.createElement('div');
  layer.innerHTML =
    '<span>Use project() here.</span><br><span style="font-family:monospace">PRIVATE foo</span><br><span>A</span><span>B</span><span>C</span><br>';
  layer.querySelectorAll('span').forEach((el, i) => {
    el.getBoundingClientRect = () =>
      new DOMRect(i < 2 ? 5 : 5 + (i - 2) * 60, Math.min(i, 2) * 12, 30, 10);
  });
  const lines = pdfParagraphs(layer);
  expect(lines.map((_, i) => keepPdfOriginal(lines, i))).toEqual([false, true, true]);
  expect(literalRow('set(CMAKE_CXX_STANDARD 20)')).toBe(true);
  expect(literalRow('9.4. Target Properties . . . . . 102')).toBe(false);
  expect(literalRow('The set() command changes a variable.')).toBe(false);
  expect(literalRow('cmake_minimum_required() command. This should be the first line of')).toBe(
    false,
  );
  expect(literalRow('mkdir build')).toBe(true);
  expect(literalRow('XCODE_ATTRIBUTE_IPHONEOS_DEPLOYMENT_TARGET, 316')).toBe(true);
  expect(literalRow('CMAKE_BUILD_TYPE, 18, 45–47')).toBe(true);
  expect(literalRow('CMAKE_BUILD_TYPE controls the build mode.')).toBe(false);
});
it('uses both sides of a split word and ignores page numbers, code and completed sentences', async () => {
  const a = ['This is the configu-', '21'],
    b = ['22', 'ration step.'];
  expect(await pdfContinuation(a, 0, 0, async () => b)).toEqual({
    before: '',
    after: 'ration step.',
  });
  expect(await pdfContinuation(b, 1, 1, async () => a)).toEqual({ before: a[0], after: '' });
  const read = vi.fn(async () => ['set(NAME test)']);
  expect((await pdfContinuation(a, 0, 0, read)).after).toBe('');
  read.mockClear();
  await pdfContinuation(['Completed.'], 0, 1, read);
  expect(read).not.toHaveBeenCalled();
});

it('restores out-of-order chart labels and merged table cells between translated captions', () => {
  for (const zoom of [0.75, 2]) {
    const layer = document.createElement('div');
    layer.getBoundingClientRect = () => new DOMRect(0, 0, 600 * zoom, 800 * zoom);
    function row(text: string, y: number, size: number, x = 200) {
      const span = document.createElement('span');
      span.textContent = text;
      span.getBoundingClientRect = () => new DOMRect(x * zoom, y * zoom, 200 * zoom, size * zoom);
      layer.append(span, document.createElement('br'));
    }
    row('Figure 17. Efficiency', 100, 10);
    row('at 30 °C', 112, 10);
    row('Table 19. Thresholds', 320, 10);
    row('The supply must remain stable.', 50, 10);
    row('126/254DS12931 Rev 5', 395, 8);
    row('Rising edge', 360, 9);
    row('its value without current.', 371, 9);
    row('Symbol', 340, 9, 60);
    row('100', 130, 6, 70);
    row('VOS1', 220, 6);
    row('0.001', 292, 6);
    const lines = pdfParagraphs(layer);
    expect(lines.filter((_, i) => !keepPdfOriginal(lines, i))).toEqual([
      'The supply must remain stable.',
      'Figure 17. Efficiency',
      'at 30 °C',
      'Table 19. Thresholds',
      '126/254DS12931 Rev 5',
    ]);
    expect(
      pdfRegions(lines)
        .filter((r) => r.end > r.start)
        .map((r) => lines.slice(r.start, r.end)),
    ).toEqual([
      ['100', 'VOS1', '0.001'],
      ['Symbol', 'Rising edge', 'its value without current.'],
    ]);
  }
});

it('keeps parallel schematics together including rotated labels but excludes notes', () => {
  const layer = document.createElement('div');
  layer.getBoundingClientRect = () => new DOMRect(0, 0, 600, 800);
  function add(text: string, rect: DOMRect, vertical = false) {
    const span = document.createElement('span');
    span.textContent = text;
    if (vertical) span.style.setProperty('--rotate', '-90deg');
    span.getBoundingClientRect = () => rect;
    layer.append(span, document.createElement('br'));
  }
  add('Figure 11. Load', new DOMRect(60, 100, 120, 10));
  add('Figure 12. Voltage', new DOMRect(400, 100, 140, 10));
  add('1. Check the input voltage.', new DOMRect(60, 250, 180, 8));
  add('MCU pin', new DOMRect(400, 180, 45, 8));
  add('100 nF', new DOMRect(100, 140, 8, 35), true);
  const lines = pdfParagraphs(layer);
  expect(lines.filter((_, i) => keepPdfOriginal(lines, i))).toEqual(['100 nF', 'MCU pin']);
  expect(pdfRegions(lines).filter((r) => r.end > r.start)).toMatchObject([{ start: 1, end: 3 }]);
});

it('excludes footer logos and the number below the revision from diagram crops', () => {
  const layer = document.createElement('div');
  layer.getBoundingClientRect = () => new DOMRect(0, 0, 600, 800);
  for (const [text, y, size] of [
    ['Figure 19. Efficiency', 570, 10],
    ['SVOS3', 680, 6],
    ['0.001', 702, 6],
    ['DS12931 Rev 5 127/254', 720, 9],
    ['228', 742, 7],
  ] as const) {
    const span = document.createElement('span');
    span.textContent = text;
    span.getBoundingClientRect = () => new DOMRect(200, y, 200, size);
    layer.append(span, document.createElement('br'));
  }
  const lines = pdfParagraphs(layer);
  const areas = pdfRegions(lines).filter((r) => r.end > r.start);
  expect(areas).toHaveLength(1);
  expect(areas[0]!.bottom).toBeLessThan(0.895);
  expect(areas[0]!.bottom).toBeGreaterThanOrEqual(708 / 800);
});
it('translates a short unfinished clause once on the page that completes it', () => {
  const left = 'A supply remains active at 2 mJ. This allows external',
    right = 'components to discharge.';
  const first = pdfPromptText(left, { before: '', after: right });
  const next = pdfPromptText(right, { before: left, after: '' });
  expect(first.text).toBe('A supply remains active at 2 mJ.');
  expect(next.text).toBe('This allows external components to discharge.');
  expect(first.text + ' ' + next.text).toBe(left + ' ' + right);
  expect(pdfPromptText(left, { before: '', after: '' }).text).toBe(left);
});
