// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from 'vitest';
import { renderHook, act, waitFor, cleanup } from '@testing-library/react';
import { usePdfBookTranslation, nextPdfTask } from '@/app/reader/hooks/usePdfBookTranslation';

const translate = vi.hoisted(() => vi.fn());
vi.mock('@/app/reader/hooks/usePdfTranslation', () => ({
  pageContext: () => async () => ({ before: '', after: '' }),
  usePdfTranslator: () => ({
    available: true,
    provider: 'custom:local',
    jobKey: 'test-job',
    translate,
  }),
}));
afterEach(() => {
  cleanup();
  translate.mockReset();
  localStorage.clear();
});
it('treats preserved code as complete without sending it to inference', async () => {
  const mixed = new Map([[0, ['project(Example)', 'Some prose.', '10 20 30']]]);
  const sent: string[] = [];
  translate.mockImplementation(async (input: string[], { pdf }) => {
    if (pdf.cacheOnly) return input.map(() => '');
    sent.push(...input);
    return ['正文'];
  });
  const { result } = renderHook(() => usePdfBookTranslation('key', mixed, 0, 1));
  await waitFor(() => expect(result.current.translated).toBe(3));
  expect(sent).toEqual(['Some prose.']);
  expect(result.current.results.get(0)).toEqual(['project(Example)', '正文', '10 20 30']);
});

const pages = new Map([
  [0, ['one', 'two']],
  [1, ['three']],
  [2, ['four']],
  [3, ['five']],
]);
it('prioritizes current page, then its neighbour, skips failures and remains opt-in', () => {
  const saved = new Map([[2, ['四']]]);
  const failed = new Set(['0/0']);
  expect(nextPdfTask(pages, saved, failed, 3, true)?.text).toBe('five');
  expect(nextPdfTask(pages, saved, failed, 2, true)?.text).toBe('five');
  saved.set(3, ['五']);
  expect(nextPdfTask(pages, saved, failed, 2, false)).toBeUndefined();
  expect(nextPdfTask(pages, saved, failed, 2, true)?.text).toBe('two');
});

it('checks saved translations while paused, aborts in flight, and resumes missing segments only', async () => {
  localStorage.setItem('test-job', '1');
  const sent: string[] = [];
  let suspended = true;
  translate.mockImplementation(async (input: string[], { pdf }) => {
    if (pdf.cacheOnly) return input.map((x) => (x === 'one' ? '一' : ''));
    sent.push(input[0]!);
    if (suspended)
      return new Promise((_, reject) =>
        pdf.signal.addEventListener('abort', () => reject(Error('cancel'))),
      );
    return ['译' + input[0]];
  });
  const hook = renderHook(() => usePdfBookTranslation('key', pages, 0, 4));
  await waitFor(() => expect(hook.result.current.checked).toBe(4));
  expect(hook.result.current.translated).toBe(1);
  expect(sent).toEqual([]);
  act(() => hook.result.current.change('running'));
  expect(sent).toEqual(['two']);
  await act(async () => hook.result.current.change('paused'));
  expect(hook.result.current.failures).toBe(0);
  suspended = false;
  act(() => hook.result.current.change('running'));
  await waitFor(() => expect(hook.result.current.translated).toBe(5));
  expect(sent).toEqual(['two', 'two', 'three', 'four', 'five']);
  hook.unmount();
  const reopened = renderHook(() => usePdfBookTranslation('key', pages, 0, 4));
  await waitFor(() => expect(reopened.result.current.checked).toBe(4));
  expect(reopened.result.current.mode).toBe('paused');
  expect(sent.length).toBe(5);
});

it('retries isolated failures once at the end without looping on permanent errors', async () => {
  localStorage.setItem('test-job', '1');
  const calls: string[] = [];
  translate.mockImplementation(async ([text], { pdf }) => {
    if (pdf.cacheOnly) return [];
    calls.push(text);
    if (text === 'two' || (text === 'one' && calls.length === 1)) throw Error('transient');
    return ['译'];
  });
  const { result } = renderHook(() => usePdfBookTranslation('key', pages, 0, 4));
  await waitFor(() => expect(result.current.checked).toBe(4));
  act(() => result.current.change('running'));
  await waitFor(() => expect(result.current.translated).toBe(4));
  expect(result.current.mode).toBe('paused');
  expect(result.current.failures).toBe(1);
  expect(calls.filter((t) => t === 'two')).toHaveLength(2);
});
it('stops after repeated errors and retries without losing successful lines', async () => {
  localStorage.setItem('test-job', '1');
  let offline = true;
  const sent: string[] = [];
  translate.mockImplementation(async ([text]: string[], { pdf }) => {
    if (pdf.cacheOnly) return [];
    sent.push(text!);
    if (offline && text !== 'one') throw Error('offline');
    return ['译'];
  });
  const { result } = renderHook(() => usePdfBookTranslation('key', pages, 0, 4));
  await waitFor(() => expect(result.current.checked).toBe(4));
  act(() => result.current.change('running'));
  await waitFor(() => expect(result.current.failures).toBe(3));
  expect(result.current.mode).toBe('paused');
  offline = false;
  act(() => result.current.change('running', true));
  await waitFor(() => expect(result.current.translated).toBe(5));
  expect(result.current.failures).toBe(0);
  expect(sent.filter((x) => x === 'one')).toHaveLength(1);
});
