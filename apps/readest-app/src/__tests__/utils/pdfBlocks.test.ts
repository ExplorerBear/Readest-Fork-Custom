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
import { pdfParagraphs, keepPdfOriginal, pdfContinuation, literalRow } from '@/utils/pdfBlocks';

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
