import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import PdfExportButtons from './PdfExportButtons';
import PdfPageFlow from './PdfPageFlow';
import { pdfContentsRows } from '../../utils/pdfContentsRows';
import type { BookDoc } from '@/libs/document';
import type { PdfPageSource } from '../../hooks/usePdfTranslation';
import { usePdfBookTranslation } from '../../hooks/usePdfBookTranslation';
import { detectedChapters, extractPdfPages, pdfChapters } from '../../utils/pdfContinuous';

const Page = memo(function Page({
  source,
  index,
  label,
  heading,
  text,
  translations,
  failed,
}: {
  index: number;
  label?: string;
  heading?: string;
  text?: string[];
  translations?: string[];
  failed: boolean;
  source: PdfPageSource;
}) {
  return (
    <article
      data-pdf-page={index}
      className='mx-auto max-w-3xl border-b border-base-300 px-5 py-6'
      style={{ contain: 'layout paint' }}
    >
      <h2 className='mb-5 text-sm font-semibold opacity-70'>
        第 {index + 1} 页{label && label !== String(index + 1) && ` · 原书 ${label}`}
        {heading && ` · ${heading}`}
      </h2>
      {!text && <p className='min-h-40 opacity-60'>{failed ? '本页提取失败' : '正在提取原文…'}</p>}
      {text && (
        <PdfPageFlow lines={text} index={index} source={source}>
          {(line, i) => {
            const rows = pdfContentsRows(line, translations?.[i]);
            if (rows)
              return (
                <ul key={i} className='mb-4 list-none space-y-3 p-0'>
                  {rows.map(({ title, translation, page, depth }, j) => (
                    <li
                      key={j}
                      style={{ paddingInlineStart: depth + 'em' }}
                      className='break-words'
                    >
                      <div className='flex items-baseline gap-2'>
                        <span className='min-w-0 font-serif text-lg leading-snug'>{title}</span>
                        <span
                          aria-hidden='true'
                          className='min-w-3 flex-1 border-b border-dotted border-current opacity-30'
                        />
                        <span className='shrink-0 text-sm tabular-nums opacity-75'>{page}</span>
                      </div>
                      <p
                        lang='zh-Hans'
                        className='mt-1 border-l-2 border-primary/40 pl-3 text-base leading-relaxed opacity-85'
                      >
                        {translation || '…'}
                      </p>
                    </li>
                  ))}
                </ul>
              );
            return (
              <div key={i} className='mb-6 break-words text-lg leading-relaxed'>
                <p dir='auto' className='font-serif'>
                  {line}
                </p>
                <p
                  lang='zh-Hans'
                  className='mt-1.5 border-l-2 border-primary/40 pl-3 text-base leading-loose opacity-85'
                >
                  {translations?.[i] || '…'}
                </p>
              </div>
            );
          }}
        </PdfPageFlow>
      )}
    </article>
  );
});

export default function PdfBilingualReader({
  bookKey,
  book,
  initialIndex,
  source,
  pages,
  onExit,
}: {
  bookKey: string;
  book: BookDoc;
  initialIndex: number;
  source: PdfPageSource;
  pages: Map<number, string[]>;
  onExit: (index: number) => void;
}) {
  const count = book.sections.length;
  const scroll = useRef<HTMLDivElement>(null);
  const at = useRef(initialIndex);
  const [index, setIndex] = useState(initialIndex);
  const [attempt, retry] = useState(0);
  const [errors, setErrors] = useState(new Set<number>());
  const [completed, update] = useState(pages.size);
  const { available, results, total, translated, failures, mode, checked, change, busy } =
    usePdfBookTranslation(bookKey, pages, index, completed, source);
  const done = completed + errors.size >= count;
  const chapters = useMemo(() => {
    const outline = pdfChapters(book.toc ?? []).filter((c) => c.index < count);
    return outline.length || !done ? outline : detectedChapters(pages);
  }, [book, count, pages, done]);
  const labels = useMemo(() => new Map(book.pageList?.map((p) => [p.index, p.label])), [book]);
  const headings = useMemo(() => new Map(chapters.map((c) => [c.index, c.label])), [chapters]);
  const chapter = chapters.findLastIndex((c) => c.index <= index);
  const select = (i: number) => {
    at.current = i;
    setIndex(i);
  };
  const jump = (i: number) => {
    if (!Number.isInteger(i) || i < 0 || i >= count) return;
    select(i);
    pinned.current = true;
    const box = scroll.current!;
    const page = box.children[i] as HTMLElement;
    box.scrollTop = page.offsetTop;
    box.focus({ preventScroll: true });
  };
  useLayoutEffect(() => {
    jump(at.current);
  }, []);

  // Pages before the target may still be placeholders when a jump is requested.
  // Track their actual layout until the reader scrolls away from the heading.
  const pinned = useRef(true);
  useLayoutEffect(() => {
    const box = scroll.current;
    if (box && pinned.current) box.scrollTop = (box.children[at.current] as HTMLElement).offsetTop;
  }, [completed, results]);

  useEffect(() => {
    const controller = new AbortController();
    setErrors(new Set());
    void extractPdfPages(
      book,
      source,
      pages,
      () => at.current,
      controller.signal,
      (i, error) => {
        if (error) setErrors((old) => new Set(old).add(i));
        else update(pages.size);
      },
    ).catch(() => {
      if (!controller.signal.aborted) setErrors(new Set([-1]));
    });
    return () => controller.abort();
  }, [book, pages, source, attempt]);

  const complete = completed === count && checked === count && translated === total;

  return (
    <section
      aria-label='连续双语阅读'
      className='bg-base-100 text-base-content absolute inset-0 z-30 flex flex-col select-text'
      onClick={(e) => e.stopPropagation()}
      onWheel={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === 'Escape') onExit(index);
      }}
    >
      <header className='border-base-300 flex flex-wrap items-center gap-2 border-b px-3 py-2 text-sm'>
        <button className='btn btn-sm' onClick={() => onExit(index)}>
          返回原页
        </button>
        {chapters.length > 0 && (
          <select
            aria-label='章节'
            className='select select-sm min-w-0 max-w-xs flex-1'
            value={chapter}
            onChange={(e) => {
              const item = chapters[Number(e.target.value)];
              if (item) jump(item.index);
            }}
          >
            <option value={-1} disabled>
              章节
            </option>
            {chapters.map((c, i) => (
              <option key={i} value={i}>
                {'　'.repeat(c.depth)}
                {c.label} · {c.index + 1}
              </option>
            ))}
          </select>
        )}
        <form
          className='flex items-center gap-1'
          onSubmit={(e) => {
            e.preventDefault();
            jump(Number(new FormData(e.currentTarget).get('page')) - 1);
          }}
        >
          <input
            key={index}
            className='input input-sm w-20'
            aria-label='页码'
            name='page'
            type='number'
            min={1}
            max={count}
            defaultValue={index + 1}
          />
          <span>/ {count}</span>
          <button type='submit' className='btn btn-sm btn-ghost'>
            跳转
          </button>
        </form>
        <span className='ml-auto text-xs opacity-70'>
          已提取 {completed}/{count}
        </span>
        {!available && <span>请选择 OpenAI 兼容翻译服务</span>}
        {errors.size > 0 && (
          <button className='btn btn-xs' onClick={() => retry((n) => n + 1)}>
            提取失败，重试
          </button>
        )}
      </header>
      {available && (
        <div
          className='border-base-300 flex flex-wrap items-center gap-3 border-b px-4 py-2 text-sm'
          data-pdf-job={complete ? 'complete' : mode}
        >
          <span>
            {complete
              ? '全书翻译完成'
              : mode === 'paused'
                ? '已暂停'
                : mode === 'running'
                  ? '整本翻译中'
                  : busy
                    ? '正在翻译阅读页'
                    : '按页翻译'}
          </span>
          <progress
            aria-label='整本翻译进度'
            className='progress progress-primary min-w-16 flex-1'
            value={translated}
            max={total || 1}
          />
          <span className='tabular-nums'>
            已处理 {translated}/{total} 段{' '}
            {completed === count && total > 0 && `· ${Math.floor((translated * 100) / total)}%`}
          </span>
          {checked < completed && (
            <span className='text-xs'>
              核对缓存 {checked}/{completed}
            </span>
          )}
          {complete && total > 0 && (
            <PdfExportButtons
              thumbnail={source.thumbnail}
              bookKey={bookKey}
              count={count}
              chapters={chapters}
              labels={labels}
              pages={pages}
              results={results}
            />
          )}
          {!complete && mode === 'running' && (
            <button className='btn btn-sm' onClick={() => change('paused')}>
              暂停
            </button>
          )}
          {!complete && mode !== 'running' && (
            <button className='btn btn-primary btn-sm' onClick={() => change('running', true)}>
              {mode === 'paused' ? '继续翻译' : '翻译整本'}
            </button>
          )}
          {failures > 0 && (
            <button
              className='btn btn-sm'
              onClick={() => change(mode === 'reading' ? 'reading' : 'running', true)}
            >
              重试失败段落（{failures}）
            </button>
          )}
        </div>
      )}
      <div
        ref={scroll}
        tabIndex={0}
        aria-label='双语正文'
        className='relative min-h-0 flex-1 overflow-y-auto overscroll-contain pb-[75vh] outline-none'
        onScroll={(e) => {
          const box = e.currentTarget;
          let low = 0,
            high = count;
          while (low + 1 < high) {
            const mid = (low + high) >> 1;
            if ((box.children[mid] as HTMLElement).offsetTop <= box.scrollTop + 12) low = mid;
            else high = mid;
          }
          pinned.current =
            Math.abs((box.children[low] as HTMLElement).offsetTop - box.scrollTop) < 2;
          if (low !== at.current) select(low);
        }}
      >
        {book.sections.map((_, i) => (
          <Page
            source={source}
            key={i}
            index={i}
            label={labels.get(i)}
            heading={headings.get(i)}
            text={pages.get(i)}
            translations={results.get(i)}
            failed={errors.has(i)}
          />
        ))}
      </div>
    </section>
  );
}
