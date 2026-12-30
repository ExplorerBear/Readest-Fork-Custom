import { columnCuts, detectFractions, detectTables, detectDrawings } from './pdfSpatial';
// All coordinates are fractions of the rotated viewport. Only compact evidence
// survives a page visit. PDF.js retains ownership of fonts, operators and pages.
type Matrix = ArrayLike<number>;
type Page = {
  getViewport(options: { scale: number }): { width: number; height: number; transform: Matrix };
  getTextContent(): Promise<{
    items: Array<{
      str?: string;
      transform: Matrix;
      width: number;
      height: number;
      fontName: string;
    }>;
  }>;
  getOperatorList(): Promise<unknown>;
};
type Replay = (list: unknown, base: Matrix) => Iterable<[number, unknown[], { ctm: Matrix }]>;
export type InspectPdfPage = <T>(
  index: number,
  visit: (page: Page, replay: Replay, ops: Record<string, number>) => Promise<T>,
) => Promise<T>;
export type Bounds = { left: number; right: number; top: number; bottom: number };
type Mark = Bounds & { image?: boolean; fill?: boolean };
export type Run = Bounds & { text: string; size: number; vertical: boolean };
export type PdfBand = Bounds & { kind: 'figure' | 'table' | 'code' | 'formula' };
export type PdfAnalysis = {
  margins: Run[];
  bands: PdfBand[];
  columns?: number;
  cuts?: number[];
  width: number;
  height: number;
};
const folio =
  /^(?:page\s*)?[-–—]?\s*(?:\d{1,5}|[ivxlcdm]{1,8})\s*(?:(?:\/|of)\s*\d{1,5})?\s*[-–—]?$/i;
const title = /^(?:fig(?:ure)?\.?|table|listing|图|表)\s*[\dIVX]+(?:[.\-–]\d+)*[.:：\s]/i;
const mid = (b: Bounds) => (b.top + b.bottom) / 2;
const key = (s: string) =>
  s
    .replace(/\s+/g, ' ')
    .replace(/\b\d+\b/g, '#')
    .toLowerCase();
const edge = (r: Run) =>
  r.vertical ? r.left < 0.16 || r.right > 0.84 : mid(r) < 0.135 || mid(r) > 0.855;

function project(m: Matrix, box: Matrix, w: number, h: number): Bounds {
  const [a, b, c, d, e, f] = Array.from(m) as [number, number, number, number, number, number];
  const x = box[0]!,
    y = box[1]!,
    r = box[2]!,
    t = box[3]!;
  return {
    left: (Math.min(a * x, a * r) + Math.min(c * y, c * t) + e) / w,
    right: (Math.max(a * x, a * r) + Math.max(c * y, c * t) + e) / w,
    top: (Math.min(b * x, b * r) + Math.min(d * y, d * t) + f) / h,
    bottom: (Math.max(b * x, b * r) + Math.max(d * y, d * t) + f) / h,
  };
}
async function readRuns(page: Page) {
  const { width, height, transform: m } = page.getViewport({ scale: 1 });
  const runs: Run[] = [];
  for (const item of (await page.getTextContent()).items) {
    if (!item.str?.trim()) continue;
    const t = item.transform;
    const vx = m[0]! * t[0]! + m[2]! * t[1]!,
      vy = m[1]! * t[0]! + m[3]! * t[1]!;
    const norm = Math.hypot(vx, vy) || 1;
    const x = m[0]! * t[4]! + m[2]! * t[5]! + m[4]!,
      y = m[1]! * t[4]! + m[3]! * t[5]! + m[5]!;
    const size = item.height || norm;
    const box = project(
      [vx / norm, vy / norm, -vy / norm, vx / norm, x, y],
      [0, -size * 0.8, item.width, size * 0.2],
      width,
      height,
    );
    runs.push({
      ...box,
      text: item.str.trim(),
      vertical: Math.abs(vy) > Math.abs(vx),
      size: size / height,
    });
  }
  return runs;
}
export function findMargins(runs: Run[], marks: Mark[], neighbors: Run[][]) {
  const rules = marks.filter((m) => m.right - m.left > 0.48 && m.bottom - m.top < 0.004);
  const sides = marks.filter((m) => m.bottom - m.top > 0.48 && m.right - m.left < 0.004);
  const top = Math.min(1, ...rules.filter((m) => m.top < 0.14).map((m) => m.top));
  const bottom = Math.max(0, ...rules.filter((m) => m.bottom > 0.85).map((m) => m.bottom));
  const contents = runs.filter((t) => /(?:[.·．]\s*){3,}/.test(t.text));
  const isContents = (r: Run) => contents.some((t) => Math.abs(mid(t) - mid(r)) < 0.005);
  const matched = new Set<Run>();
  for (const r of runs.filter(edge)) {
    const y = mid(r),
      x = (r.left + r.right) / 2;
    if (title.test(r.text) || isContents(r) || /^[,;:]/.test(r.text)) continue;
    // A table header often repeats at exactly the same height, but lies
    // inside the running rule. Do not count the first grid line as a header.
    const outside = r.vertical
      ? sides.some((l) =>
          x < 0.16 ? x < l.left + 0.01 && l.left < 0.15 : x > l.right - 0.01 && l.right > 0.85,
        )
      : (top < 1 && y < top && top - y < 0.04) ||
        (bottom > 0 && y > bottom - 0.017 && y < bottom + 0.045);
    if (
      !r.vertical &&
      ((y < 0.135 && top < 1 && y > top) || (y > 0.855 && bottom && y < bottom - 0.017))
    )
      continue;
    if (r.vertical && !outside) continue;
    const repeated = neighbors.filter((other) =>
      other.some(
        (t) =>
          t.vertical === r.vertical &&
          Math.abs(t.size - r.size) < 0.0015 &&
          Math.abs((r.vertical ? t.left : mid(t)) - (r.vertical ? r.left : y)) < 0.005 &&
          key(r.text) === key(t.text),
      ),
    ).length;
    const pageNumber =
      folio.test(r.text) &&
      r.size < 0.022 &&
      (outside || (repeated && (y < 0.08 || y > 0.92)) || (y > 0.96 && /^\d+$/.test(r.text)));
    if (
      pageNumber ||
      (repeated && outside && r.size < 0.022 && !/^\(\d+\)$/.test(r.text)) ||
      (r.vertical &&
        outside &&
        (x < 0.115 || x > 0.89) &&
        sides.some((l) => Math.abs(l.left - x) < 0.02 && l.bottom - l.top > 0.6) &&
        runs.some((t) => t.vertical && /\d+\/\d+/.test(t.text))) ||
      (repeated >= 2 &&
        !/^[A-Z_]+$/.test(r.text) &&
        !runs.some((t) => t !== r && Math.abs(mid(t) - y) < 0.005 && !folio.test(t.text)) &&
        !runs.some(
          (t) => t !== r && Math.abs(mid(t) - y) > 0.005 && Math.abs(mid(t) - y) < 1.5 * r.size,
        ) &&
        r.text.length >= 4 &&
        r.size < 0.019 &&
        (y < 0.09 || y > 0.92) &&
        !title.test(r.text) &&
        !/[.!?。]$/.test(r.text) &&
        !runs.some(
          (t) =>
            t !== r && Math.abs(mid(t) - y) < 0.004 && t.left > r.right + 0.025 && t.right < 0.82,
        ))
    )
      matched.add(r);
  }
  // A stable running title may share a baseline with a changing chapter name.
  for (const r of runs.filter(edge)) {
    if (matched.has(r) || r.size > 0.021 || title.test(r.text) || isContents(r)) continue;
    if (
      [...matched].some(
        (t) =>
          t.vertical === r.vertical &&
          (r.vertical
            ? Math.abs(t.left - r.left) < 0.006
            : Math.abs(mid(t) - mid(r)) < 0.004 &&
              (folio.test(t.text) || rules.some((l) => Math.abs(l.top - mid(r)) < 0.025))) &&
          Math.abs(t.size - r.size) < 0.003,
      )
    )
      matched.add(r);
  }
  return [...matched];
}

export function analyzeGeometry(
  width: number,
  height: number,
  runs: Run[],
  marks: Mark[],
  neighbors: Run[][],
): PdfAnalysis {
  const margins = findMargins(runs, marks, neighbors);
  const body = runs.filter((r) => !margins.includes(r));
  const bands: PdfBand[] = [];
  const titles = body
    .filter(
      (r) =>
        !r.vertical &&
        title.test(r.text) &&
        !/(?:\.\s*){3,}/.test(r.text) &&
        (/^(?:fig(?:ure)?\.?|table|listing)\s*\d+[.:]\s+/i.test(r.text) || /^[图表]/.test(r.text)),
    )
    .sort((a, b) => a.top - b.top);
  const shapes = marks.filter(
    (b) => b.right > b.left - 0.001 && b.bottom - b.top < 0.94 && b.right - b.left < 0.99,
  );
  const large = shapes.filter((b) => b.right - b.left > 0.24 && b.bottom - b.top > 0.024);
  for (const b of large) {
    if (
      b.image &&
      !body.some(
        (r) =>
          (r.left > b.right && mid(r) > b.top && mid(r) < b.bottom) ||
          (r.right < b.left && mid(r) > b.top && mid(r) < b.bottom),
      )
    )
      bands.push({ ...b, kind: 'figure' });
  }
  for (const t of titles) {
    if (titles.some((o) => o !== t && o.left < t.left && Math.abs(o.top - t.top) < 0.005)) continue;
    if (t.top < 0.15 && t.size < 0.01 && !t.text.includes(' ')) continue;
    const next = titles.find((o) => o.top > t.bottom + 0.005);
    const stop = Math.min(
      next?.top ?? 1,
      ...margins.filter((r) => !r.vertical && r.top > t.bottom).map((r) => r.top),
    );
    // Frames and grid cells extend well beyond the text baselines. Group
    // overlapping boxes vertically, stopping at adjacent captions or footnotes.
    const candidates = shapes
      .filter(
        (m) => m.top >= t.bottom - 0.004 && m.bottom <= stop + 0.002 && m.bottom - m.top > 0.003,
      )
      .sort((a, b) => a.top - b.top);
    const first = candidates.find((m) => m.top - t.bottom < 0.075);
    if (!first) continue;
    let bottom = first.bottom,
      left = first.left,
      right = first.right,
      count = 0;
    for (const m of candidates) {
      if (m.top > bottom + 0.012) break;
      count++;
      bottom = Math.max(bottom, m.bottom);
      left = Math.min(left, m.left);
      right = Math.max(right, m.right);
    }
    if (right - left < 0.28 || bottom - first.top < 0.025 || (count < 3 && right - left < 0.48))
      continue;
    const kind = /^listing/i.test(t.text)
      ? 'code'
      : /^(?:table|表)/i.test(t.text)
        ? 'table'
        : 'figure';
    if (
      body.some(
        (r) =>
          mid(r) > first.top &&
          mid(r) < bottom &&
          (r.right < left - 0.025 || r.left > right + 0.025) &&
          r.text.length > 34,
      )
    )
      continue;
    if (
      kind === 'figure' &&
      body.filter(
        (r) =>
          mid(r) > first.top && mid(r) < bottom && r.size >= t.size * 0.97 && r.text.length > 65,
      ).length >= 2
    )
      continue;
    bands.push({ kind, left, right, top: first.top, bottom });
  }
  // Broad shaded boxes with syntax evidence are selectable listings. Do not
  // turn every shaded note (or a code example) into an image.
  for (const box of large.filter((b) => b.fill && b.right - b.left > 0.55)) {
    if (bands.some((b) => b.top < box.bottom && b.bottom > box.top)) continue;
    const inside = body.filter((r) => mid(r) > box.top && mid(r) < box.bottom);
    if (
      inside.some((r) =>
        /^(?:# |\/\/|[$>]\s|\w+\s*\(|(?:public|private|class|def|function)\s)|[;{}]$/.test(r.text),
      ) &&
      !inside.some((r) => r.text.length > 85 && /[.!?]$/.test(r.text))
    )
      bands.push({ ...box, kind: 'code' });
  }
  // Only use a gutter when multiple long, independent lines end on both
  // sides of it. Tables and indented lists must not trigger column ordering.
  const prose = body.filter((r) => r.text.length > 18 && !r.vertical);
  detectTables(body, bands);
  const cuts = columnCuts(body, bands);
  const gutter =
    cuts[0] ??
    [0.5, 0.48, 0.52].find(
      (x) =>
        prose.filter((r) => r.right < x && r.left < 0.3).length >= 5 &&
        prose.filter((r) => r.left > x && r.right > 0.7).length >= 5 &&
        prose.filter((r) => r.left < x - 0.01 && r.right > x + 0.01).length <= 3,
    );
  if (gutter) {
    // A framed drawing can share its entire height with prose in the other column.
    // Require enclosed artwork and short labels confined to one side of the gutter.
    for (const rect of large) {
      if (!(rect.right < gutter || rect.left > gutter) || rect.bottom - rect.top < 0.05) continue;
      if (bands.some((b) => b.top < rect.bottom && b.bottom > rect.top)) continue;
      const interior = shapes.filter(
        (s) =>
          s.left > rect.left && s.right < rect.right && s.top > rect.top && s.bottom < rect.bottom,
      );
      const labels = body.filter(
        (r) => mid(r) > rect.top && mid(r) < rect.bottom && r.left < gutter === rect.left < gutter,
      );
      if (
        (rect.image || interior.length > 10) &&
        labels.length &&
        labels.every(
          (r) => r.text.length < 36 && r.left >= rect.left - 0.01 && r.right <= rect.right + 0.01,
        )
      )
        bands.push({ ...rect, kind: 'figure' });
    }
  }
  if (!bands.length && !gutter) {
    // Parallel connectors or table dividers sharing an edge, with several
    // intersecting rules. Avoid border decorations and isolated separators.
    const vertical = shapes.filter((r) => r.right - r.left < 0.005 && r.bottom - r.top > 0.045);
    const horizontal = shapes.filter((r) => r.bottom - r.top < 0.005 && r.right - r.left > 0.22);
    if (vertical.length >= 4 && horizontal.length >= 3) {
      const first = Math.min(...vertical.map((r) => r.top));
      const last = Math.max(...vertical.map((r) => r.bottom));
      const cross = horizontal.filter((r) => r.top >= first - 0.005 && r.bottom <= last + 0.005);
      if (
        cross.length >= 3 &&
        last - first > 0.12 &&
        vertical.filter((r) => r.top < first + 0.01).length >= 4
      ) {
        const inside = body.filter((r) => mid(r) > first - 0.022 && mid(r) < last);
        if (inside.length >= 6 && !inside.some((r) => r.text.length > 82 || title.test(r.text))) {
          // A connector ends at the last key, above its value list.
          let bottom = last;
          for (const row of body.filter((r) => r.top >= last).sort((a, b) => a.top - b.top)) {
            if (
              row.top - bottom > row.size * 1.5 ||
              row.text.length > 65 ||
              !/^[\w -]{1,24}\s*=\s*\S/.test(row.text)
            )
              break;
            bottom = row.bottom;
          }
          bands.push({
            kind: 'table',
            top: first - 0.022,
            bottom,
            left: Math.min(...cross.map((r) => r.left)),
            right: Math.max(...cross.map((r) => r.right)),
          });
        }
      }
    }
  }
  if (marks.length < 5000) {
    detectFractions(body, shapes, bands);
    detectDrawings(body, shapes, bands);
  }
  return {
    width,
    height,
    cuts: cuts.length ? cuts : undefined,
    bands,
    margins,
    columns: bands.some((b) => b.left < (gutter ?? 0) && b.right > (gutter ?? 1))
      ? undefined
      : gutter,
  };
}

type Book = { inspectPdfPage?: InspectPdfPage; sections: unknown[] };
type Cache = {
  layouts: Map<number, Promise<PdfAnalysis | undefined>>;
  edges: Map<number, Promise<Run[]>>;
};
const books = new WeakMap<Book, Cache>();
export function invalidatePdfLayout(book: Book, index: number) {
  const cached = books.get(book);
  cached?.layouts.delete(index);
  cached?.edges.delete(index);
}
export function analyzePdfPage(book: Book, index: number) {
  const inspect = book.inspectPdfPage;
  if (!inspect || !book.sections[index]) return;
  let cache = books.get(book);
  if (!cache) {
    cache = { layouts: new Map(), edges: new Map() };
    books.set(book, cache);
  }
  const { layouts, edges } = cache;
  if (!layouts.has(index)) {
    const task = inspect(index, async (page, replay, ops) => {
      const { width, height, transform } = page.getViewport({ scale: 1 });
      const runs = await readRuns(page);
      edges.set(index, Promise.resolve(runs.filter(edge)));
      const marks: Mark[] = [];
      for (const [fn, args, { ctm }] of replay(await page.getOperatorList(), transform)) {
        const image = fn === ops['paintImageXObject'] || fn === ops['paintInlineImageXObject'];
        const box = image
          ? [0, 0, 1, 1]
          : fn === ops['constructPath']
            ? (args[2] as Matrix)
            : undefined;
        if (!box || box.length !== 4) continue;
        const bounds = project(ctm, box, width, height);
        if (bounds.right - bounds.left > 0.006 || bounds.bottom - bounds.top > 0.006)
          marks.push({
            ...bounds,
            image,
            fill: args[0] === ops['fill'] || args[0] === ops['eoFill'],
          });
      }
      const neighbors: Run[][] = [];
      for (const i of [index - 2, index + 2, index - 1, index + 1]) {
        if (!book.sections[i]) continue;
        if (!edges.has(i))
          edges.set(
            i,
            inspect(i, async (p) => (await readRuns(p)).filter(edge)).catch(() => []),
          );
        neighbors.push(await edges.get(i)!);
      }
      while (edges.size > 32) edges.delete(edges.keys().next().value!);
      return analyzeGeometry(width, height, runs, marks, neighbors);
    }).catch(() => {
      layouts.delete(index);
      return undefined;
    });
    layouts.set(index, task);
    if (layouts.size > 24) layouts.delete(layouts.keys().next().value!);
  }
  return layouts.get(index);
}

// When the WebView cannot expose the operator stream, look for long rules
// on a small local preview. Only captioned pages need this extra render.
export async function recoverPdfLayout(
  layer: Element,
  preview: () => Promise<Blob | null | undefined>,
) {
  const page = layer.getBoundingClientRect();
  if (!page.width || !page.height) return;
  const spans = Array.from(layer.querySelectorAll('span'));
  const captioned = spans.some((s) => title.test(s.textContent?.trim() || ''));
  const runs: Run[] = [];
  for (const s of spans) {
    const text = s.textContent?.trim();
    if (!text) continue;
    const r = s.getBoundingClientRect();
    runs.push({
      text,
      vertical: false,
      size: r.height / page.height,
      top: (r.top - page.top) / page.height,
      bottom: (r.bottom - page.top) / page.height,
      left: (r.left - page.left) / page.width,
      right: (r.right - page.left) / page.width,
    });
  }
  const textOnly = analyzeGeometry(page.width, page.height, runs, [], []);
  const usable = textOnly.bands.length || textOnly.columns ? textOnly : undefined;
  if (
    !captioned &&
    !runs.some((r) => r.vertical) &&
    runs.filter((r) => r.text.length <= 14 && !/^\d+$/.test(r.text)).length < 6 &&
    !textOnly.columns
  )
    return usable;
  const blob = await preview();
  if (!blob) return usable;
  const bitmap = await createImageBitmap(blob);
  try {
    const canvas = document.createElement('canvas');
    const w = (canvas.width = bitmap.width),
      h = (canvas.height = bitmap.height);
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.drawImage(bitmap, 0, 0);
    const rgba = ctx.getImageData(0, 0, w, h).data;
    const marks: Mark[] = [];
    for (const vertical of [false, true]) {
      const length = vertical ? h : w;
      for (let i = 0; i < (vertical ? w : h); i++) {
        let start = 0;
        for (let j = 0; j <= length; j++) {
          const k = 4 * (vertical ? j * w + i : i * w + j);
          if (j < length && rgba[k + 3]! > 100 && rgba[k]! < 210) continue;
          if (j - start > length * (vertical ? 0.04 : 0.18))
            marks.push(
              vertical
                ? { left: i / w, right: (i + 1) / w, top: start / h, bottom: j / h }
                : { left: start / w, right: j / w, top: i / h, bottom: (i + 1) / h },
            );
          start = j + 1;
        }
      }
    }
    const result = analyzeGeometry(w, h, runs, marks, []);
    return result.bands.length || result.columns ? result : usable;
  } finally {
    bitmap.close();
  }
}
