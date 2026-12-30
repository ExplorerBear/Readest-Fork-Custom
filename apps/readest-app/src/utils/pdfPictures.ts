import { pdfRegions, type PdfRegion } from './pdfBlocks';

function crop(bitmap: ImageBitmap, region: PdfRegion) {
  const y = Math.max(0, Math.floor(region.top * bitmap.height));
  const x0 = Math.max(0, Math.floor((region.left ?? 0) * bitmap.width));
  const width = Math.min(bitmap.width, Math.ceil((region.right ?? 1) * bitmap.width)) - x0,
    height = Math.min(bitmap.height, Math.ceil(region.bottom * bitmap.height)) - y;
  if (height < 2 || width < 2) return;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  ctx.drawImage(bitmap, -x0, -y);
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

export type Picture = NonNullable<ReturnType<typeof crop>>;

export async function renderPdfRegions(
  lines: string[],
  thumbnail: () => Promise<Blob | null>,
  current = () => true,
) {
  const areas = pdfRegions(lines);
  if (!areas.length) return [];
  const blob = await thumbnail();
  if (!blob || !current()) return [];
  const bitmap = await createImageBitmap(blob);
  try {
    if (!current()) return [];
    return areas.map((area) => crop(bitmap, area)).filter((x): x is Picture => !!x);
  } finally {
    bitmap.close();
  }
}
