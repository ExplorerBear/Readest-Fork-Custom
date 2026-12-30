import type { BookDoc, TOCItem } from '@/libs/document';
import type { PdfPageSource } from '../hooks/usePdfTranslation';
import { analyzePdfPage, recoverPdfLayout } from '@/utils/pdfAnalysis';
import { pdfParagraphs } from '@/utils/pdfBlocks';

export function pdfChapters(
  items: TOCItem[] = [],
  depth = 0,
): { label: string; index: number; depth: number }[] {
  return items.flatMap((item) => [
    ...(Number.isInteger(item.index) && item.index >= 0
      ? [{ index: item.index, label: item.label, depth }]
      : []),
    ...(item.subitems ? pdfChapters(item.subitems, depth + 1) : []),
  ]);
}

// For PDFs without bookmarks, accept explicit numbered chapter headings only.
// A contents page can list many chapters. Keep only the first heading there.
export function detectedChapters(pages: Map<number, string[]>) {
  const headings: { index: number; label: string; depth: number }[] = [];
  for (const [index, lines] of pages) {
    const matches = lines
      .map((line) => line.replace(/^[*·•\s]+/u, ''))
      .filter((line) => line.length <= 140 && /^chapter\s+(?:[ivxlcdm]+|\d+)\b/i.test(line));
    const first = matches[0];
    if (!first) continue;
    const label = matches.findLast((line) => line.startsWith(first.split('.')[0]! + '.')) ?? first;
    headings.push({ index, label, depth: 0 });
  }
  // A printed heading may wrap into two PDF paragraphs. Prefer its full
  // title from the contents when the text before the wrap matches exactly.
  const titles: string[] = [];
  for (const lines of pages.values()) {
    for (const line of lines) {
      const parts = line.split(/(?=\bchapter\s+(?:[ivxlcdm]+|\d+)\.)/i);
      if (parts.length > 1 && /^chapter\s/i.test(line)) titles.push(...parts.map((s) => s.trim()));
    }
  }
  for (const h of headings) {
    const full = titles.find((t) => t.startsWith(h.label + ' ') && t.length <= 140);
    if (full) h.label = full;
  }
  return headings.sort((a, b) => a.index - b.index);
}

// createDocument uses PDF.js TextLayer at scale 1 without rendering the bitmap.
// Measure a single page at a time, isolated from the app's typography and selection.
export async function extractPdfPages(
  book: BookDoc,
  source: PdfPageSource,
  pages: Map<number, string[]>,
  current: () => number,
  signal: AbortSignal,
  report: (index: number, failed: boolean) => void,
  onlyPage?: number,
) {
  const pending = new Set(
    (onlyPage === undefined ? book.sections.map((_, i) => i) : [onlyPage]).filter(
      (i) => !pages.has(i),
    ),
  );
  if (!pending.size) return;
  const host = document.createElement('div');
  host.setAttribute('aria-hidden', 'true');
  host.style.cssText =
    'position:fixed;left:-10000px;top:0;visibility:hidden;pointer-events:none;contain:strict';
  // PDF.js sizes its layers with CSS round(). Missing rounding increments
  // collapse the layer and all percentage-based word positions onto (0, 0).
  host.style.setProperty('--total-scale-factor', '1');
  host.style.setProperty('--user-unit', '1');
  host.style.setProperty('--scale-round-x', '1px');
  host.style.setProperty('--scale-round-y', '1px');
  // WebView 114 drops PDF.js CSS round() at computed-value time. An
  // absolutely positioned layer with inset:0 then inherits the host's box.
  const viewport = book.rendition?.viewport;
  if (viewport) {
    host.style.width = viewport.width + 'px';
    host.style.height = viewport.height + 'px';
  }
  const root = host.attachShadow({ mode: 'open' });
  const css = document.createElement('style');
  const response = await fetch('/vendor/pdfjs/text_layer_builder.css', { signal });
  if (!response.ok) throw new Error('Missing PDF text layer styles');
  css.textContent = await response.text();
  signal.throwIfAborted();
  root.append(css);
  document.body.append(host);
  try {
    while (pending.size && !signal.aborted) {
      const at = current();
      const index = pending.has(at)
        ? at
        : pending.has(at + 1)
          ? at + 1
          : pending.values().next().value!;
      pending.delete(index);
      try {
        const layout = await (source.prepare?.(index) ?? analyzePdfPage(book, index));
        if (signal.aborted) break;
        const rotated = layout && layout.width > layout.height;
        let text = rotated ? null : source.readPage(index);
        if (!text) {
          const doc = await book.sections[index]!.createDocument();
          if (signal.aborted) break;
          const layer = doc.querySelector('.textLayer');
          if (!layer) throw new Error('Missing text layer');
          root.append(layer);
          try {
            if (viewport && layer instanceof HTMLElement && !layer.getBoundingClientRect().height) {
              layer.style.width = viewport.width + 'px';
              layer.style.height = viewport.height + 'px';
            }
            // TextLayer positions spans in the unrotated page and delegates
            // the final quarter-turn to the viewer stylesheet.
            const rotation = Number(layer.getAttribute('data-main-rotation'));
            if (rotation && layer instanceof HTMLElement && layout) {
              const swap = rotation % 180 !== 0;
              layer.style.width = (swap ? layout.height : layout.width) + 'px';
              layer.style.height = (swap ? layout.width : layout.height) + 'px';
              layer.style.transform = 'rotate(' + rotation + 'deg)';
            }
            const analysis =
              layout ??
              (book.getPageThumbnail
                ? await recoverPdfLayout(layer, async () =>
                    book.getPageThumbnail?.(index, 1000),
                  ).catch(() => undefined)
                : undefined);
            text = pdfParagraphs(layer, analysis);
          } finally {
            layer.remove();
          }
        }
        pages.set(index, text);
        report(index, false);
      } catch {
        if (!signal.aborted) report(index, true);
      }
      // Give wheel events and paint a turn between pages, even on cached files.
      await new Promise((resolve) => setTimeout(resolve, 16));
    }
  } finally {
    host.remove();
  }
}
