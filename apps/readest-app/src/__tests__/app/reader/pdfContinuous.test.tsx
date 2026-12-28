// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from 'vitest';
import { render, cleanup, screen, fireEvent, waitFor } from '@testing-library/react';
import type { BookDoc, TOCItem } from '@/libs/document';
import { pdfChapters, detectedChapters, extractPdfPages } from '@/app/reader/utils/pdfContinuous';
import PdfBilingualReader from '@/app/reader/components/pdf/PdfBilingualReader';
import PdfPageFlow from '@/app/reader/components/pdf/PdfPageFlow';
it('inserts preserved lines between translated paragraphs without consuming translation indices', () => {
  const { container } = render(
    <PdfPageFlow
      source={{ readPage: () => null }}
      index={0}
      lines={['Start.', 'set(X 1)', 'project(App)', 'End.']}
    >
      {(_line, _i, j) => <p>{['开始', '结束'][j]}</p>}
    </PdfPageFlow>,
  );
  expect(Array.from(container.querySelectorAll('pre,p'), (el) => el.textContent)).toEqual([
    '开始',
    'set(X 1)\nproject(App)',
    '结束',
  ]);
});

vi.mock('@/context/EnvContext', () => ({ useEnv: () => ({ appService: {} }) }));
const translate = vi.hoisted(() => vi.fn());
vi.mock('@/hooks/useTranslator', () => ({
  useTranslator: () => ({
    translate,
    translator: { name: 'custom:local', supportsPdfTranslation: true },
  }),
}));
vi.mock('@/store/bookDataStore', () => ({ useBookDataStore: () => ({ hash: 'book' }) }));
vi.mock('@/store/readerStore', () => ({ useReaderStore: () => 'custom:local' }));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  translate.mockReset();
  localStorage.clear();
});

it('flattens nested PDF destinations and finds numbered headings without a TOC', () => {
  expect(
    pdfChapters([
      { index: 0, label: 'Book', subitems: [{ index: 3, label: 'Chapter' }] },
    ] as TOCItem[]),
  ).toEqual([
    { index: 0, label: 'Book', depth: 0 },
    { index: 3, label: 'Chapter', depth: 1 },
  ]);
  expect(
    detectedChapters(
      new Map([
        [8, ['* * * * * CHAPTER II. Another']],
        [1, ['CHAPTER I.', 'CHAPTER II.', 'CHAPTER I. One']],
        [0, ['preface']],
      ]),
    ),
  ).toEqual([
    { index: 1, label: 'CHAPTER I. One', depth: 0 },
    { index: 8, label: 'CHAPTER II. Another', depth: 0 },
  ]);
});

import { pdfContentsRows } from '@/app/reader/utils/pdfContentsRows';

it('pairs dotted contents entries with their translations and keeps repeated page numbers', () => {
  const en =
    '9.4. Target Properties . . . . 102 9.5. Source Properties ..... 102 10. Generator Expressions .... 108';
  const zh = '9.4. 目标属性......102 9.5. 源属性……102 10. 生成器表达式......108';
  expect(pdfContentsRows(en, zh)?.map((r) => [r.title, r.translation, r.page, r.depth])).toEqual([
    ['9.4. Target Properties', '目标属性', '102', 1],
    ['9.5. Source Properties', '源属性', '102', 1],
    ['10. Generator Expressions', '生成器表达式', '108', 0],
  ]);
  expect(pdfContentsRows(en)?.length).toBe(3);
  expect(pdfContentsRows(en, zh.replace('9.5.', '9.6.'))).toBeUndefined();
  expect(pdfContentsRows(en, zh.replace('108', '109'))).toBeUndefined();
  expect(pdfContentsRows('He paused ... 100 years later.')).toBeUndefined();
});

function fixture() {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response('.textLayer { position:absolute; }')),
  );
  const order: number[] = [];
  const book = {
    sections: Array.from({ length: 5 }, (_, i) => ({
      createDocument: async () => {
        order.push(i);
        const doc = document.implementation.createHTMLDocument('');
        doc.body.innerHTML = '<div class="textLayer"><span>Text ' + i + '</span></div>';
        return doc;
      },
    })),
  } as unknown as BookDoc;
  return { book, order };
}

it('supplies a fallback PDF page box on older WebViews without CSS round()', async () => {
  const { book } = fixture();
  book.rendition = { ...book.rendition, viewport: { width: 612, height: 792 } };
  const doc = document.implementation.createHTMLDocument('');
  const layer = doc.createElement('div');
  layer.className = 'textLayer';
  doc.body.append(layer);
  book.sections[0]!.createDocument = async () => doc;
  await extractPdfPages(
    book,
    { readPage: () => null },
    new Map(),
    () => 0,
    new AbortController().signal,
    () => {},
    0,
  );
  expect(layer.style.height).toBe('792px');
  expect(layer.style.width).toBe('612px');
});

it('prioritizes a jump, reuses mode A pages and continues past an unreadable page', async () => {
  const { book, order } = fixture();
  const pages = new Map([[0, ['cached']]]);
  const report = vi.fn();
  await extractPdfPages(
    book,
    {
      readPage(i) {
        if (i === 4) throw Error('bad page');
        return null;
      },
    },
    pages,
    () => 3,
    new AbortController().signal,
    report,
  );
  expect(order).toEqual([3, 1, 2]);
  expect(pages.get(3)).toEqual(['Text 3']);
  expect(pages.get(0)).toEqual(['cached']);
  expect(report).toHaveBeenCalledWith(4, true);
  expect(pages.size).toBe(4);
});

it('renders each cached contents translation directly below its title without inference', async () => {
  const { book } = fixture();
  const pages = new Map([[1, ['10. Modules . . . 117 10.1. Other Modules . . . 125']]]);
  translate.mockImplementation(async (_input, { pdf }) =>
    pdf.pageIndex === 1 ? ['10. 模块......117 10.1. 其他模块......125'] : [],
  );
  render(
    <PdfBilingualReader
      bookKey='book'
      book={book}
      initialIndex={1}
      source={{ readPage: () => null }}
      pages={pages}
      onExit={vi.fn()}
    />,
  );
  const row = (await screen.findByText('其他模块')).closest('li');
  expect(row?.textContent).toBe('10.1. Other Modules125其他模块');
  expect(screen.getByText('模块').closest('li')?.textContent).toBe('10. Modules117模块');
  expect(
    translate.mock.calls.filter(([, o]) => o.pdf.pageIndex === 1).every(([, o]) => o.pdf.cacheOnly),
  ).toBe(true);
});

it('stops the background reader when leaving mode B', async () => {
  const { book, order } = fixture();
  const controller = new AbortController();
  await extractPdfPages(
    book,
    { readPage: () => null },
    new Map(),
    () => 2,
    controller.signal,
    () => controller.abort(),
  );
  expect(order).toEqual([2]);
});

it('shows source followed by translation and reuses the physical page cache namespace', async () => {
  const { book } = fixture();
  book.pageList = [{ index: 1, label: 'iv' } as TOCItem];
  const pages = new Map([[1, ['Original']]]);
  const exit = vi.fn();
  translate.mockImplementation(async ([line]: string[], { pdf }) =>
    pdf.cacheOnly ? [] : ['译文 ' + line],
  );
  render(
    <PdfBilingualReader
      bookKey='book'
      book={book}
      initialIndex={1}
      source={{ readPage: () => null }}
      pages={pages}
      onExit={exit}
    />,
  );
  await waitFor(() => expect(screen.getByText('译文 Original')).toBeTruthy());
  expect(screen.getByText('Original').nextElementSibling?.textContent).toBe('译文 Original');
  expect(screen.getByText(/原书 iv/)).toBeTruthy();
  expect(translate.mock.calls[0]?.[1].pdf).toMatchObject({
    pageIndex: 1,
    provider: 'custom:local',
  });
  expect(
    translate.mock.calls.every(([input, options]) => options.pdf.cacheOnly || input.length === 1),
  ).toBe(true);
  fireEvent.click(screen.getByText('返回原页'));
  expect(exit).toHaveBeenCalledWith(1);
});
