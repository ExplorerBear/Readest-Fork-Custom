import { Fragment, useEffect, useRef, useState, type ReactNode } from 'react';
import { keepPdfOriginal, pdfRegions } from '@/utils/pdfBlocks';
import type { PdfPageSource } from '../../hooks/usePdfTranslation';

import { renderPdfRegions, type Picture } from '@/utils/pdfPictures';

function ZoomImage({ url, alt }: { url: string; alt: string }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type='button'
        className='block w-full cursor-zoom-in'
        aria-label='放大查看 PDF 原图'
        onClick={() => {
          setOpen(true);
          dialog.current?.showModal();
        }}
      >
        <img className='block w-full' src={url} alt={alt} />
      </button>
      <dialog
        onClose={() => setOpen(false)}
        ref={dialog}
        className='m-auto max-h-[95dvh] max-w-[96vw] overflow-auto bg-white p-2 text-black backdrop:bg-black/60'
      >
        <button
          type='button'
          className='sticky left-0 top-0 rounded border bg-white px-3 py-2'
          onClick={() => dialog.current?.close()}
        >
          关闭
        </button>
        {open && <img className='max-w-none' src={url} alt={alt} />}
      </dialog>
    </>
  );
}
export default function PdfPageFlow({
  lines,
  index,
  source,
  children,
}: {
  lines: string[];
  index: number;
  source: PdfPageSource;
  children: (text: string, i: number, translatedIndex: number) => ReactNode;
}) {
  const root = useRef<HTMLDivElement>(null);
  const [pictures, setPictures] = useState<Picture[]>([]);
  useEffect(() => {
    setPictures([]);
    const areas = pdfRegions(lines);
    if (
      !areas.length ||
      !source.thumbnail ||
      !root.current ||
      typeof IntersectionObserver === 'undefined'
    )
      return;
    let generation = 0;
    const load = async (id: number) => {
      const found = await renderPdfRegions(
        lines,
        () => source.thumbnail!(index),
        () => id === generation,
      );
      if (id === generation) {
        setPictures(found);
      }
    };
    const observer = new IntersectionObserver(
      ([entry]) => {
        generation++;
        const id = generation;
        if (entry?.isIntersecting)
          void load(id).catch(() => {
            if (generation === id) setPictures([]);
          });
        // Release offscreen pixels but preserve measured space so scrolling stays stable.
        else setPictures((old) => old.map((pic) => ({ ...pic, url: '' })));
      },
      { rootMargin: '300px' },
    );
    observer.observe(root.current);
    return () => {
      generation++;
      observer.disconnect();
    };
  }, [lines, index, source]);
  const flow: ReactNode[] = [];
  let translatedIndex = 0;
  for (let i = 0; i <= lines.length; i++) {
    const at = pictures.filter((pic) => pic.region.start === i);
    for (const { url, width, region, aspectRatio } of at) {
      flow.push(
        <div
          key={'image' + i + '/' + region.end}
          className='my-3 max-w-full'
          style={{ width, aspectRatio }}
        >
          {url && (
            <ZoomImage
              url={url}
              alt={region.end === i ? 'PDF 原图' : lines.slice(i, region.end).join('\n')}
            />
          )}
        </div>,
      );
    }
    if (i === lines.length) break;
    const original = at.find((pic) => pic.region.end > i);
    if (original) {
      i = original.region.end - 1;
      continue;
    }
    if (keepPdfOriginal(lines, i)) {
      const start = i;
      while (
        i + 1 < lines.length &&
        keepPdfOriginal(lines, i + 1) &&
        !pictures.some((p) => p.region.start === i + 1)
      )
        i++;
      flow.push(
        <pre
          key={start}
          className='bg-base-200 my-3 select-text whitespace-pre overflow-x-auto px-3 py-2 text-sm'
        >
          {lines.slice(start, i + 1).join('\n')}
        </pre>,
      );
    } else flow.push(<Fragment key={i}>{children(lines[i]!, i, translatedIndex++)}</Fragment>);
  }
  return (
    <div ref={root} className='min-h-px'>
      {flow}
    </div>
  );
}
