import { describe, it, expect } from 'vitest';
import { unzipSync, strFromU8 } from 'fflate';
import {
  bilingualMetadata,
  exportBilingualBook,
  type BilingualBook,
} from '@/services/pdfBilingualExport';
import { DocumentLoader } from '@/libs/document';

import { matchPdfPage } from '@/services/translators/cache';

it('restores exact cached PDF boundaries across viewport changes', () => {
  const cache = new Map([
    ['A', '甲'],
    ['A B', '乙'],
    ['B C', '丙'],
  ]);
  expect(matchPdfPage(['A B C A'], cache)).toEqual({
    originals: ['A', 'B C', 'A'],
    values: ['甲', '丙', '甲'],
  });
  expect(matchPdfPage(['A', 'B'], cache)?.values).toEqual(['乙']);
  expect(matchPdfPage(['A B D'], cache)).toBeUndefined();
  const tail = 'Limit the current. This permits external';
  expect(matchPdfPage([tail], new Map([[tail, 'old']]))).toBeUndefined();
});

const sample: BilingualBook = {
  title: 'A & B <bilingual>',
  author: 'A "B"',
  count: 3,
  chapters: [
    { index: 0, label: 'Intro & notes', depth: 0 },
    { index: 1, label: 'One', depth: 1 },
  ],
  labels: new Map([
    [0, 'iv'],
    [1, '1'],
  ]),
  pages: new Map([
    [0, ['Alice <script> & Bob', 'Short.']],
    [1, ['Two']],
    [2, []],
  ]),
  results: new Map([
    [0, ['爱丽丝 & 鲍勃', '短。']],
    [1, ['二']],
  ]),
};
describe('bilingual PDF exports', () => {
  it('uses front matter only when both bibliographic fields are present', () => {
    expect(
      bilingualMetadata(['Title: Alice', 'Author: Lewis Carroll'], 'sample', 'Creator'),
    ).toEqual({ title: 'Alice · 英汉对照', author: 'Lewis Carroll' });
    expect(bilingualMetadata(['Title: Heading'], 'Book', 'Writer')).toEqual({
      title: 'Book · 英汉对照',
      author: 'Writer',
    });
  });
  it('refuses missing pages and translations without scheduling a request', () => {
    expect(() => exportBilingualBook({ ...sample, results: new Map() }, 'epub')).toThrow();
    expect(() => exportBilingualBook({ ...sample, pages: new Map() }, 'html')).toThrow();
  });
  it('keeps mimetype first and uncompressed and emits well-formed EPUB resources', () => {
    const data = exportBilingualBook(sample, 'epub');
    const bytes = new Uint8Array(data);
    expect(strFromU8(bytes.subarray(30, 38))).toBe('mimetype');
    expect(new DataView(data).getUint16(8, true)).toBe(0);
    const files = unzipSync(bytes);
    expect(strFromU8(files['mimetype']!)).toBe('application/epub+zip');
    for (const [name, content] of Object.entries(files)) {
      if (!/\.(xhtml|opf|xml)$/.test(name)) continue;
      const doc = new DOMParser().parseFromString(strFromU8(content), 'application/xml');
      expect(doc.querySelector('parsererror'), name).toBeNull();
    }
  });
  it.each([
    'html',
    'epub',
  ] as const)('reimports %s with paired text, page labels and nested headings', async (format) => {
    const mime = format === 'html' ? 'text/html' : 'application/epub+zip';
    const file = new File([exportBilingualBook(sample, format)], 'test.' + format, { type: mime });
    const { book } = await new DocumentLoader(file).open();
    expect(book.toc?.[0]?.label).toBe('Intro & notes');
    expect(book.toc?.[0]?.subitems?.[0]?.label).toBe('One');
    expect(book.pageList?.map((p) => p.label)).toEqual(['iv', '1', '3']);
    const docs = await Promise.all(book.sections.map((s) => s.createDocument()));
    expect(
      docs.flatMap((doc) => Array.from(doc.querySelectorAll('.pdf-pair p'), (p) => p.textContent)),
    ).toEqual(['Alice <script> & Bob', '爱丽丝 & 鲍勃', 'Short.', '短。', 'Two', '二']);
    expect(docs.some((doc) => doc.querySelector('script'))).toBe(false);
    await book.destroy?.();
  });
});

it('inserts a chart once in both formats without emitting its labels as paragraphs', () => {
  const image = 'data:image/png;base64,iVBORw0KGgo=';
  const book: BilingualBook = {
    ...sample,
    count: 1,
    chapters: [],
    pages: new Map([[0, ['Caption', 'axis', 'legend', 'Notes.', 'set(X 1)', '  set(Y 2)']]]),
    results: new Map([[0, ['图题', 'axis', 'legend', '说明', 'set(X 1)', '  set(Y 2)']]]),
    pictures: new Map([[0, [{ url: image, region: { start: 1, end: 3, top: 0.2, bottom: 0.7 } }]]]),
  };
  const html = strFromU8(new Uint8Array(exportBilingualBook(book, 'html')));
  const archive = unzipSync(new Uint8Array(exportBilingualBook(book, 'epub')));
  const page = strFromU8(archive['EPUB/p1.xhtml']!);
  for (const output of [html, page]) {
    expect(output.match(/<img /g)).toHaveLength(1);
    expect(output).not.toMatch(/axis|legend/);
    expect(output).toMatch(/图题[\s\S]*<img [\s\S]*说明/);
    expect(output).toContain('<pre>set(X 1)\n  set(Y 2)</pre>');
  }
  expect(html).toContain(image);
  expect(page).toContain('src="p1-img0.png"');
  expect(archive['EPUB/p1-img0.png']).toHaveLength(8);
  expect(strFromU8(archive['EPUB/book.opf']!)).toContain(
    'href="p1-img0.png" media-type="image/png"',
  );
});
it('encodes pages in order and produces a valid stored EPUB header and HTML body', async () => {
  const { renderBilingualBook } = await import('@/services/pdfBilingualExport');
  for (const format of ['epub', 'html'] as const) {
    const order: number[] = [];
    const blob = await renderBilingualBook(sample, format, async (i) => {
      order.push(i);
      return [];
    });
    expect(order).toEqual([0, 1, 2]);
    const data = new Uint8Array(await blob.arrayBuffer());
    if (format === 'epub') {
      expect(strFromU8(data.slice(30, 58))).toBe('mimetypeapplication/epub+zip');
      const files = unzipSync(data);
      expect(strFromU8(files['EPUB/p1.xhtml']!)).toContain('爱丽丝');
      expect(files['EPUB/p3.xhtml']).toBeDefined();
    } else expect(strFromU8(data)).toContain('爱丽丝');
  }
});
it('handles partial Android writes in bounded chunks and fails on stalled writes', async () => {
  const { writePdfBlob } = await import('@/services/pdfBilingualExport');
  const input = new Blob([new Uint8Array(640001)]);
  let total = 0;
  await writePdfBlob(input, async (data) => {
    expect(data.length).toBeLessThanOrEqual(256 * 1024);
    const n = Math.min(10333, data.length);
    total += n;
    return n;
  });
  expect(total).toBe(input.size);
  await expect(writePdfBlob(input, async () => 0)).rejects.toThrow();
});
