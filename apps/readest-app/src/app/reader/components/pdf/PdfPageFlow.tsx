import { Fragment, useEffect, useRef, useState, type ReactNode } from 'react';
import { keepPdfOriginal, pdfRegions, type PdfRegion } from '@/utils/pdfBlocks';
import type { PdfPageSource } from '../../hooks/usePdfTranslation';

function crop(bitmap: ImageBitmap, region: PdfRegion) {
  const y = Math.max(0, Math.floor(region.top * bitmap.height));
  const width = bitmap.width,
    height = Math.min(bitmap.height, Math.ceil(region.bottom * bitmap.height)) - y;
  if (height < 2) return;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  ctx.drawImage(bitmap, 0, -y);
  const data = ctx.getImageData(0, 0, width, height).data;
  let left = width,
    right = 0,
    top = height,
    bottom = 0,
    ink = 0;
  for (let i = 0; i < data.length; i += 4) {
    if (data[i]! > 222 && data[i + 1]! > 222 && data[i + 2]! > 222) continue;
    const x = (i / 4) % width,
      row = Math.floor(i / 4 / width);
    left = Math.min(left, x);
    right = Math.max(right, x);
    top = Math.min(top, row);
    bottom = Math.max(bottom, row);
    ink++;
  }
  // Ignore empty margins, rules and JPEG speckles between paragraphs.
  if (ink < 40 || (region.start === region.end && (bottom - top < 12 || right - left < 10))) return;
  const out = document.createElement('canvas');
  out.width = right - left + 13;
  out.height = bottom - top + 13;
  const dest = out.getContext('2d');
  if (!dest) return;
  dest.fillStyle = '#fff';
  dest.fillRect(0, 0, out.width, out.height);
  dest.drawImage(canvas, 6 - left, 6 - top);
  return {
    url: out.toDataURL('image/png'),
    // A narrow translation pane should not shrink 12pt code to a few pixels.
    // Scale the 1600px preview independently of the PDF zoom, capped by the pane.
    width: `min(100%, max(${(out.width / width) * 100}%, ${out.width * (region.start === region.end ? 0.48 : 0.68)}px))`,
    aspectRatio: out.width / out.height,
    region,
  };
}

type Picture = NonNullable<ReturnType<typeof crop>>;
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
    const areas = pdfRegions(lines);
    if (
      !areas.length ||
      !source.thumbnail ||
      !root.current ||
      typeof IntersectionObserver === 'undefined'
    )
      return;
    setPictures([]);
    let generation = 0;
    let empty = false;
    const load = async (id: number) => {
      const blob = await source.thumbnail!(index);
      if (!blob || id !== generation) return;
      const bitmap = await createImageBitmap(blob);
      try {
        if (id === generation) {
          const found = areas.map((area) => crop(bitmap, area)).filter((x): x is Picture => !!x);
          empty = !found.length;
          setPictures(found);
        }
      } finally {
        bitmap.close();
      }
    };
    const observer = new IntersectionObserver(
      ([entry]) => {
        generation++;
        if (empty) return;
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
            <img
              className='block w-full'
              src={url}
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
        <pre key={start} className='bg-base-200 my-3 overflow-x-auto px-3 py-2 text-sm'>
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
