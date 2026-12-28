// @vitest-environment happy-dom
import { act, renderHook } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { renderedPdfSource, usePdfTranslation } from '@/app/reader/hooks/usePdfTranslation';
import type { FoliateView } from '@/types/view';

it('reads only a completed text layer without changing the page DOM', () => {
  const doc = document.implementation.createHTMLDocument('');
  doc.body.innerHTML = '<div class="textLayer"><span role="presentation">Hello world</span></div>';
  const layer = doc.body.firstElementChild!;
  layer.getBoundingClientRect = () => new DOMRect(0, 0, 400, 600);
  layer.firstElementChild!.getBoundingClientRect = () => new DOMRect(0, 0, 100, 12);
  const source = renderedPdfSource({
    current: { renderer: { getContents: () => [{ index: 3, doc }] } } as unknown as FoliateView,
  });
  expect(source.readPage(3)).toBeNull();
  layer.appendChild(doc.createElement('div')).className = 'endOfContent';
  const original = layer.innerHTML;
  expect(source.readPage(2)).toBeNull();
  expect(source.readPage(3)).toEqual(['Hello world']);
  expect(layer.innerHTML).toBe(original);
});

const translate = vi.hoisted(() => vi.fn());
vi.mock('@/hooks/useTranslator', () => ({
  useTranslator: () => ({
    translate,
    translator: { name: 'custom:local', supportsPdfTranslation: true },
  }),
}));
vi.mock('@/store/bookDataStore', () => ({ useBookDataStore: () => ({ hash: 'book' }) }));
vi.mock('@/store/readerStore', () => ({ useReaderStore: () => 'custom:local' }));

it('translates both pages in a spread with distinct physical cache indices', async () => {
  vi.useFakeTimers();
  translate.mockReset().mockResolvedValueOnce(['左']).mockResolvedValueOnce(['右']);
  const source = { readPage: (index: number) => [String(index)], companion: () => 2 };
  const hook = renderHook(() => usePdfTranslation('book', 1, source));
  try {
    await act(() => vi.advanceTimersByTimeAsync(1500));
    expect(hook.result.current.paragraphs).toEqual(['左', '右']);
    expect(hook.result.current.second).toEqual({ index: 2, start: 1 });
    expect(translate.mock.calls.map(([, options]) => options.pdf.pageIndex)).toEqual([1, 2]);
  } finally {
    hook.unmount();
    translate.mockReset();
    vi.useRealTimers();
  }
});

it('limits side-by-side translation to the current page even with a rendered neighbour', async () => {
  vi.useFakeTimers();
  translate.mockReset().mockResolvedValue(['本页']);
  const source = { readPage: vi.fn((index: number) => [String(index)]), companion: () => 2 };
  const hook = renderHook((index: number) => usePdfTranslation('book', index, source, true), {
    initialProps: 1,
  });
  try {
    await act(() => vi.advanceTimersByTimeAsync(2000));
    expect(hook.result.current.paragraphs).toEqual(['本页']);
    expect(hook.result.current.second).toBeUndefined();
    hook.rerender(3);
    expect(hook.result.current.paragraphs).toEqual([]);
    await act(() => vi.advanceTimersByTimeAsync(2000));
    expect(source.readPage.mock.calls).toEqual([[1], [3]]);
    expect(translate.mock.calls.map(([, o]) => o.pdf.pageIndex)).toEqual([1, 3]);
  } finally {
    hook.unmount();
    translate.mockReset();
    vi.useRealTimers();
  }
});

it('waits for the layer, aborts on page change and ignores late results', async () => {
  vi.useFakeTimers();
  const source = {
    readPage: vi
      .fn()
      .mockReturnValueOnce(null)
      .mockReturnValueOnce(['old', 'skip'])
      .mockReturnValue(['one', 'two']),
  };
  let resolve!: (value: string[]) => void;
  translate
    .mockReturnValueOnce(
      new Promise<string[]>((done) => {
        resolve = done;
      }),
    )
    .mockResolvedValueOnce(['一'])
    .mockResolvedValueOnce(['二']);
  const hook = renderHook((index) => usePdfTranslation('book', index, source), { initialProps: 1 });
  try {
    await act(() => vi.advanceTimersByTimeAsync(500));
    const signal = translate.mock.calls[0]![1].pdf.signal;
    hook.rerender(2);
    expect(signal.aborted).toBe(true);
    await act(() => vi.advanceTimersByTimeAsync(400));
    await act(async () => resolve(['旧']));
    expect(hook.result.current.paragraphs).toEqual(['一', '二']);
    expect(translate.mock.calls.map(([texts]) => texts)).toEqual([['old'], ['one'], ['two']]);
    await act(() => vi.advanceTimersByTimeAsync(900));
    expect(translate.mock.calls.at(-1)?.[1].pdf.pageIndex).toBe(3);
    expect(hook.result.current.paragraphs).toEqual(['一', '二']);
  } finally {
    hook.unmount();
    vi.useRealTimers();
  }
});
