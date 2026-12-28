import { useEffect, useMemo, useState, type RefObject } from 'react';
import clsx from 'clsx';
import PdfBilingualReader from './PdfBilingualReader';
import PdfPageFlow from './PdfPageFlow';
import { pdfContentsRows } from '../../utils/pdfContentsRows';
import type { FoliateView } from '@/types/view';
import { useBookProgress } from '@/store/readerProgressStore';
import {
  renderedPdfSource,
  usePdfTranslation,
  type PdfPageSource,
} from '../../hooks/usePdfTranslation';

type LayoutProps = { columns: boolean; onColumns: (value: boolean) => void };

function PageTranslation({
  columns,
  onColumns,
  bookKey,
  index,
  source,
  onContinuous,
}: {
  bookKey: string;
  index: number;
  source: PdfPageSource;
  onContinuous: () => void;
} & LayoutProps) {
  const { available, paragraphs, display, total, second, failed, retry } = usePdfTranslation(
    bookKey,
    index,
    source,
    columns,
  );
  return (
    <section
      aria-label='PDF 中文译文'
      className={clsx(
        'bg-base-100 text-base-content border-base-300 absolute bottom-0 z-10 overflow-y-auto overscroll-contain px-5 pb-16 select-text',
        columns ? 'right-0 top-0 w-1/2 border-l' : 'inset-x-0 h-[34%] border-t',
      )}
      onWheel={(event) => event.stopPropagation()}
      onClick={(event) => event.stopPropagation()}
    >
      <header
        className='bg-base-100 sticky top-0 z-10 flex flex-wrap items-center justify-between gap-2 py-2 text-sm font-semibold'
        aria-live='polite'
      >
        <span>
          中文译文 · 第 {index + 1} 页{second && `、第 ${second.index + 1} 页`}
          {available && (total === undefined ? ' · …' : ` · ${paragraphs.length}/${total}`)}
        </span>
        <div className='flex flex-wrap gap-2'>
          <button className='btn btn-xs' onClick={() => onColumns(!columns)}>
            {columns ? '上下阅读' : '左右双栏'}
          </button>
          <button className='btn btn-xs' onClick={onContinuous}>
            连续双语
          </button>
        </div>
      </header>
      {!available && <p>请在翻译设置中选择已配置的 HY-MT（OpenAI 兼容）翻译服务。</p>}
      {display.map(({ index: page, lines }, n) => (
        <div key={page}>
          {n > 0 && <h3 className='mb-3 border-t pt-3 font-semibold'>第 {page + 1} 页</h3>}
          <PdfPageFlow lines={lines} source={source} index={page}>
            {(line, _i, j) => {
              const text = paragraphs[j + (n ? (second?.start ?? 0) : 0)];
              const rows = pdfContentsRows(line, text);
              if (rows)
                return rows.map((row, k) => (
                  <p
                    key={k}
                    className='mb-2 flex justify-between gap-2'
                    style={{ paddingInlineStart: row.depth + 'em' }}
                  >
                    <span>
                      {row.number && row.number + ' '}
                      {row.translation ?? '…'}
                    </span>
                    <span className='tabular-nums'>{row.page}</span>
                  </p>
                ));
              return (
                <p
                  className={clsx(
                    'mb-3 whitespace-pre-wrap break-words',
                    columns ? 'text-lg leading-loose' : 'leading-relaxed',
                  )}
                >
                  {text ?? '…'}
                </p>
              );
            }}
          </PdfPageFlow>
        </div>
      ))}
      {failed && (
        <button className='btn btn-sm' onClick={retry}>
          提取或翻译失败，点击重试
        </button>
      )}
    </section>
  );
}

export default function PdfTranslationPanel({
  bookKey,
  viewRef,
  columns,
  onColumns,
}: {
  bookKey: string;
  viewRef: RefObject<FoliateView | null>;
} & LayoutProps) {
  const index = useBookProgress(bookKey)?.index ?? 0;
  const [continuous, setContinuous] = useState(false);
  // Override automatic two-page spreads only while the translation occupies half the view.
  useEffect(() => {
    if (!columns) return;
    const renderer = viewRef.current?.renderer;
    if (!renderer) return;
    let previous = renderer.getAttribute('spread') ?? 'auto';
    const single = () => {
      previous = renderer.getAttribute('spread') ?? 'auto';
      if (previous !== 'none') {
        observer.disconnect();
        renderer.setAttribute('spread', 'none');
      }
      observer.observe(renderer, { attributes: true, attributeFilter: ['spread'] });
    };
    const observer = new MutationObserver(single);
    single();
    return () => {
      observer.disconnect();
      if (previous !== 'none') renderer.setAttribute('spread', previous);
    };
  }, [columns, viewRef, bookKey]);
  const pages = useMemo(() => new Map<number, string[]>(), [bookKey]);
  const source = useMemo(() => renderedPdfSource(viewRef, pages), [viewRef, pages]);
  if (continuous && viewRef.current?.book) {
    return (
      <PdfBilingualReader
        bookKey={bookKey}
        book={viewRef.current.book}
        initialIndex={index}
        source={source}
        pages={pages}
        onExit={(page) => {
          setContinuous(false);
          viewRef.current?.goTo(page);
        }}
      />
    );
  }
  return (
    <PageTranslation
      key={`${bookKey}/${index}/${columns}`}
      columns={columns}
      onColumns={onColumns}
      bookKey={bookKey}
      index={index}
      source={source}
      onContinuous={() => setContinuous(true)}
    />
  );
}
