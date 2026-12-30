import { useEffect, useState, type RefObject } from 'react';
import { useTranslator } from '@/hooks/useTranslator';
import { useBookDataStore } from '@/store/bookDataStore';
import { useReaderStore } from '@/store/readerStore';
import type { FoliateView } from '@/types/view';
import { pdfParagraphs, keepPdfOriginal, pdfContinuation } from '@/utils/pdfBlocks';
import { extractPdfPages } from '../utils/pdfContinuous';

import {
  recoverPdfLayout,
  analyzePdfPage,
  invalidatePdfLayout,
  type PdfAnalysis,
} from '@/utils/pdfAnalysis';

export interface PdfPageSource {
  prepare?(index: number, signal?: AbortSignal): Promise<PdfAnalysis | undefined>;
  invalidate?(index: number): void;
  // null means the page isn't ready yet. An empty array means no text.
  readPage(index: number): string[] | null;
  companion?(index: number): number | undefined;
  thumbnail?(index: number): Promise<Blob | null>;
  contextPage?(index: number, signal: AbortSignal): Promise<string[] | undefined>;
}

export function pageContext(
  source: PdfPageSource | undefined,
  lines: string[],
  i: number,
  page: number,
  signal: AbortSignal,
  pages?: Map<number, string[]>,
) {
  return () =>
    pdfContinuation(lines, i, page, async (n) => {
      signal.throwIfAborted();
      return pages?.get(n) ?? (await source?.contextPage?.(n, signal));
    });
}

export function renderedPdfSource(
  view: RefObject<FoliateView | null>,
  pages = new Map<number, string[]>(),
): PdfPageSource {
  const ready = new Map<number, PdfAnalysis>();
  return {
    invalidate(index) {
      pages.delete(index);
      ready.delete(index);
      const book = view.current?.book;
      if (book) invalidatePdfLayout(book, index);
    },
    async prepare(index, signal) {
      const book = view.current?.book;
      if (!book || pages.has(index)) return;

      let layout = ready.get(index) ?? (await analyzePdfPage(book, index));
      const active = view.current?.renderer
        ?.getContents()
        .find((p) => p.index === index)
        ?.doc?.querySelector('.textLayer');
      if (!layout && active && !signal?.aborted && book.getPageThumbnail)
        layout = await recoverPdfLayout(active, async () =>
          book.getPageThumbnail?.(index, 1000),
        ).catch(() => undefined);
      if (layout && !signal?.aborted) {
        // For quarter-turned pages use the same normalized text layer as
        // continuous reading. Never change the active viewer's selection DOM.
        if (signal && Number(active?.getAttribute('data-main-rotation'))) {
          await extractPdfPages(
            book,
            { readPage: () => null },
            pages,
            () => index,
            signal,
            () => {},
            index,
          ).catch(() => undefined);
        }
        ready.set(index, layout);
        if (ready.size > 12) ready.delete(ready.keys().next().value!);
      }
      return layout;
    },
    async thumbnail(index) {
      return view.current?.book?.getPageThumbnail?.(index, 1600) ?? null;
    },
    async contextPage(index, signal) {
      const book = view.current?.book;
      if (!book?.sections[index]) return;
      await this.prepare?.(index, signal);
      const cached = this.readPage(index);
      if (cached) return cached;
      // Auxiliary extraction must not advance the continuous reader's progress.
      const temporary = new Map<number, string[]>();
      await extractPdfPages(
        book,
        this,
        temporary,
        () => index,
        signal,
        () => {},
        index,
      ).catch(() => undefined);
      return temporary.get(index);
    },
    companion(index) {
      const renderer = view.current?.renderer;
      if (!renderer || renderer.scrolled) return;
      return renderer
        .getContents()
        .find((page) => page.index != null && Math.abs(page.index - index) === 1)?.index;
    },
    readPage(index) {
      const existing = pages.get(index);
      if (existing) return existing;
      const doc = view.current?.renderer?.getContents().find((page) => page.index === index)?.doc;
      const layer = doc?.querySelector('.textLayer');
      // foliate appends this only after positioning and repairing line breaks.
      if (!doc || !layer?.querySelector('.endOfContent') || !layer.getBoundingClientRect().width)
        return null;
      const paragraphs = pdfParagraphs(layer, ready.get(index));
      pages.set(index, paragraphs);
      return paragraphs;
    },
  };
}

export function usePdfTranslator(bookKey: string) {
  const book = useBookDataStore((s) => s.getBookData(bookKey)?.book);
  const provider = useReaderStore((s) => s.getViewSettings(bookKey)?.translationProvider);
  const promptId = useReaderStore((s) => s.getViewSettings(bookKey)?.translationPromptId);
  const { translate, translator } = useTranslator({
    provider,
    promptId,
    bookHash: book?.hash,
    bookTitle: book?.title,
    bookAuthor: book?.author,
    targetLang: 'zh-Hans',
    sourceLang: 'AUTO',
    enablePreprocessing: false,
    enablePolishing: false,
  });
  const available =
    !!provider && translator?.name === provider && translator.supportsPdfTranslation;
  const namespace =
    translator?.getCacheKey?.('AUTO', 'zh-Hans', {
      promptId,
      bookTitle: book?.title,
      bookAuthor: book?.author,
      pdfTranslation: true,
    }) ?? provider;
  return { available, provider, translate, jobKey: `pdf-v2:whole:${book?.hash}:${namespace}` };
}

export function usePdfTranslation(
  bookKey: string,
  pageIndex: number,
  source: PdfPageSource,
  currentOnly = false,
) {
  const { available, provider, translate } = usePdfTranslator(bookKey);
  const [paragraphs, setParagraphs] = useState<string[]>([]);
  const [display, setDisplay] = useState<{ index: number; lines: string[] }[]>([]);
  const [total, setTotal] = useState<number>();
  const [second, setSecond] = useState<{ index: number; start: number }>();
  const [failed, setFailed] = useState(false);
  const [attempt, retry] = useState(0);

  useEffect(() => {
    setParagraphs([]);
    setDisplay([]);
    setTotal(undefined);
    setSecond(undefined);
    setFailed(false);
    if (!available || !provider) return;
    const controller = new AbortController();
    const { signal } = controller;
    const deadline = Date.now() + 30000;
    const run = async () => {
      try {
        const other = currentOnly ? undefined : source.companion?.(pageIndex);
        await source.prepare?.(pageIndex, signal);
        if (other != null) await source.prepare?.(other, signal);
        if (signal.aborted) return;
        const texts = source.readPage(pageIndex);
        const adjacent = other == null ? [] : source.readPage(other);
        if (!texts || !adjacent) {
          if (Date.now() >= deadline) setFailed(true);
          else timer = setTimeout(run, 150);
          return;
        }
        const tasks = (lines: string[], index: number) =>
          lines.flatMap((text, i) =>
            keepPdfOriginal(lines, i) ? [] : [{ text, i, lines, index }],
          );
        setDisplay([
          { index: pageIndex, lines: texts },
          ...(other == null ? [] : [{ index: other, lines: adjacent }]),
        ]);
        const first = tasks(texts, pageIndex);
        const all = other == null ? first : first.concat(tasks(adjacent, other));
        setTotal(all.length);
        if (other != null) setSecond({ index: other, start: first.length });
        for (const { text, i, lines, index } of all) {
          const [result] = await translate([text], {
            pdf: {
              pageIndex: index,
              provider,
              signal,
              line: i,
              continuation: pageContext(source, lines, i, index, signal),
            },
          });
          if (signal.aborted) return;
          if (!result) throw new Error('Empty translation');
          setParagraphs((previous) => [...previous, result]);
        }
        if (currentOnly || other != null) return;
        // Warm only a neighbour already rendered by Foliate, without navigating.
        timer = setTimeout(async () => {
          try {
            const next = pageIndex + 1;
            await source.prepare?.(next, signal);
            for (const { text, i, lines } of tasks(source.readPage(next) ?? [], next)) {
              if (signal.aborted) return;
              await translate([text], {
                pdf: {
                  pageIndex: next,
                  provider,
                  signal,
                  line: i,
                  continuation: pageContext(source, lines, i, next, signal),
                },
              });
            }
          } catch {
            // Retry in the foreground when the reader reaches this page.
          }
        }, 800);
      } catch {
        if (!signal.aborted) setFailed(true);
      }
    };
    let timer = setTimeout(run, 300);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [pageIndex, source, translate, provider, available, attempt, currentOnly]);

  return {
    available,
    paragraphs,
    display,
    total,
    second,
    failed,
    retry: () => {
      source.invalidate?.(pageIndex);
      retry((n) => n + 1);
    },
  };
}
