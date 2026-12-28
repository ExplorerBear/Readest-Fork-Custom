import { getPdfPageText } from './pdfText';

const preserved = new WeakMap<string[], Set<number>>();
const compact = (s: string) => s.replace(/\s/g, '');

export function literalRow(t: string) {
  if (!t || /(?:\.\s*){4,}\d/.test(t)) return false;
  // Index rows are literal lookup keys. Preserve their spelling and page references.
  if (/^[A-Z][A-Z0-9]*_[A-Z0-9_]+(?:,\s*\d+(?:[-–]\d+)?)+$/.test(t)) return true;
  if (
    /^(?:#(?:\s|$)|--\s|(?:mkdir|cd|pushd|popd|rmdir|ls|pwd|export|echo|rm|cp|mv|chmod|cmake|ctest|cpack|ninja|make)(?:$|\s+(?!.*[.!?]$)))/.test(
      t,
    )
  )
    return true;
  return (
    /^(?:#\s*(?:include|define|ifdef|endif|pragma)\b|\/\/|\/\*|[$>]\s+\w|(?:cmake|ninja|make|git|pip|python3?)\s+-|(?:const|let|var|int|double|void|bool|auto|class|struct|def|function|return)\s+[\w:*&]+.*[;{:]$)/.test(
      t,
    ) ||
    /^(?:[\w:.-]+\([^)]*\)\s*[;{]?|[\w.:-]+\s*=\s*.+;|[{}()[\];]+)$/.test(t) ||
    (/^(?:cmake_minimum_required|project|find_package|add_\w+|target_\w+|set|install|option|if|foreach|message|include)\s*\(/i.test(
      t,
    ) &&
      !t.includes(')') &&
      !/[.?!]$/.test(t)) ||
    /^\$\{[^}]+\}[\w./$}{-]*\)?$/.test(t) ||
    (t.split('|').length >= 4 && !/[.!?]$/.test(t)) ||
    /^(?:\S+\s+){0,3}(?:[-+]?\d+(?:\.\d+)?%?\s+){2,}[-+]?\d+(?:\.\d+)?%?$/.test(t) ||
    /^(?:[^→]+→){2,}[^→]+$/.test(t) ||
    /^(?:[\p{Extended_Pictographic}\p{Co}\u2600-\u27bf\s]|\ufe0f|\u200d)+$/u.test(t)
  );
}

type RowBox = { length: number; top: number; bottom: number };
export type PdfRegion = { start: number; end: number; top: number; bottom: number };
const regions = new WeakMap<string[], PdfRegion[]>();
export const pdfRegions = (lines: string[]) => regions.get(lines) ?? [];

// Cache recovery can replace the array and change paragraph boundaries.
// Preserve image anchors at their corresponding source-text offsets.
export function restorePdfRegions(lines: string[], originals: string[]) {
  const areas = regions.get(lines);
  if (!areas) return;
  const offsets = [0];
  for (const text of originals) offsets.push(offsets.at(-1)! + text.length + 1);
  regions.set(
    originals,
    areas.map((area) => {
      const offset = lines.slice(0, area.start).reduce((sum, t) => sum + t.length + 1, 0);
      const start = offsets.findIndex((n) => n >= offset);
      return { ...area, start, end: start };
    }),
  );
}
// Map measured printed rows to paragraphs, independent of the current zoom.
// Use only unambiguous horizontal bands: never capture neighbouring body text.
function measureRegions(lines: string[], rows: RowBox[]) {
  const boxes: RowBox[] = [];
  let row = 0;
  for (const text of lines) {
    let length = 0,
      top = 1,
      bottom = 0;
    const expected = compact(text).replace(/[-‐\u00ad]/g, '').length;
    while (row < rows.length && (length < expected || !bottom)) {
      const box = rows[row++]!;
      top = Math.min(top, box.top);
      bottom = Math.max(bottom, box.bottom);
      length += box.length;
    }
    if (length !== expected || bottom <= top || top < -0.02 || bottom > 1.02) return;
    boxes.push({ length, top, bottom });
  }
  if (row !== rows.length) return;
  const areas: PdfRegion[] = [];
  const floor = [0],
    ceiling: number[] = [...Array(lines.length), 1];
  boxes.forEach((b, i) => floor.push(Math.max(floor[i]!, b.bottom)));
  for (let i = boxes.length - 1; i >= 0; i--) ceiling[i] = Math.min(ceiling[i + 1]!, boxes[i]!.top);
  for (let start = 0; start <= lines.length; ) {
    const top = floor[start]!;
    const literal = start < lines.length && keepPdfOriginal(lines, start);
    const previous = start > 0 && keepPdfOriginal(lines, start - 1);
    const gapTop = top + (previous ? 0.022 : 0.002);
    const gapBottom = ceiling[start]! - (literal ? 0.022 : 0.002);
    if (gapBottom - gapTop > 0.019)
      areas.push({ start, end: start, top: gapTop, bottom: gapBottom });
    if (start === lines.length) break;
    if (!keepPdfOriginal(lines, start)) {
      start++;
      continue;
    }
    let end = start + 1;
    while (end < lines.length && keepPdfOriginal(lines, end)) end++;
    const a = Math.min(...boxes.slice(start, end).map((b) => b.top));
    const b = Math.max(...boxes.slice(start, end).map((b) => b.bottom));
    if (a >= top - 0.002 && b <= ceiling[end]! + 0.002)
      areas.push({
        start,
        end,
        top: Math.max(top + 0.001, a - 0.022),
        bottom: Math.min(ceiling[end]! - 0.001, b + 0.022),
      });
    start = end;
  }
  regions.set(lines, areas);
}

export function pdfParagraphs(layer: Element) {
  const page = layer.getBoundingClientRect();
  const rows: RowBox[] = [];
  const marked = new Set<string>();
  let commandDepth = 0;
  let tableBottom = -Infinity;
  const lines = getPdfPageText(layer, (spans) => {
    const text = spans
      .map((el) => el.textContent)
      .join('')
      .trim();
    if (!text) return false;
    // CMake lists often put one argument per printed line in a proportional font.
    const command =
      commandDepth > 0 ||
      (/^(?:add_\w+|target_\w+|set|install|find_package|project|message)\s*\(/i.test(text) &&
        !/\)\s+\w/.test(text));
    if (command) {
      const code = text.replace(/"[^"]*"|#.*/g, '');
      commandDepth = Math.max(
        0,
        commandDepth + (code.match(/\(/g)?.length ?? 0) - (code.match(/\)/g)?.length ?? 0),
      );
    }
    let top = Infinity,
      left = Infinity,
      bottom = -Infinity;
    let mono = 0,
      gaps = 0,
      right = 0;
    for (const el of spans) {
      const run = el.textContent?.trim();
      if (!run) continue;
      if (/monospace|courier|consolas|mono\b/i.test((el as HTMLElement).style?.fontFamily ?? ''))
        mono += run.length;
      const rect = el.getBoundingClientRect();
      left = Math.min(left, rect.left);
      top = Math.min(top, rect.top);
      bottom = Math.max(bottom, rect.bottom);
      if (right && rect.height && rect.left - right > rect.height * 1.6) gaps++;
      right = rect.right;
    }
    if (page.height && bottom > top)
      rows.push({
        length: compact(text).replace(/[-‐\u00ad]/g, '').length,
        top: (top - page.top) / page.height,
        bottom: (bottom - page.top) / page.height,
      });
    // Keep each printed TOC line independent of how the model formats leaders.
    if (/(?:[.·．]\s*){3,}\d+\s*$/.test(text)) return true;
    // Vertically merged cells leave single, centred values under a multi-column header.
    const short = text.split(/\s+/).length <= 9 && text.length < 90 && !/[.!?。]$/.test(text);
    const inset =
      page.width > 0 &&
      left > page.left + page.width * 0.105 &&
      right < page.right - page.width * 0.06;
    const table =
      short &&
      ((gaps >= 2 && /[\p{L}\d]/u.test(text)) ||
        (top >= tableBottom - 2 &&
          top - tableBottom < 2.5 * (bottom - top) &&
          (gaps > 0 || inset)));
    tableBottom = table ? bottom : -Infinity;
    if (
      !table &&
      !command &&
      !literalRow(text) &&
      // Whole books can be typeset in Courier. Font alone is never sufficient.
      !(
        mono >= text.length * 0.8 &&
        /^(?:(?:PRIVATE|PUBLIC|INTERFACE|COMMAND|DESTINATION|FILES|TARGETS)\s+|#[^#]|[\w./-]+\.(?:cpp|hpp|cmake|py|js|ts|c|h)$)|[{}]$|::|:=|=>|==|\$\{/.test(
          text,
        )
      ) &&
      !(page.height && top > page.top + 0.9 * page.height && /^\d{1,4}$/.test(text))
    )
      return false;
    marked.add(compact(text));
    return true;
  })
    .split(/\n+/)
    .map((s) => s.trim())
    .filter(Boolean);
  const indices = new Set<number>();
  lines.forEach((line, i) => {
    if (marked.has(compact(line)) || literalRow(line)) indices.add(i);
  });
  preserved.set(lines, indices);
  if (page.height) measureRegions(lines, rows);
  return lines;
}
export function keepPdfOriginal(lines: string[], i: number) {
  return preserved.get(lines)?.has(i) ?? literalRow(lines[i] ?? '');
}

type ReadPage = (index: number) => Promise<string[] | undefined>;
const margin = /^(?:page\s*)?[-–—]?\s*\d{1,5}\s*[-–—]?(?:\s*(?:of|\/)\s*\d+)?$/i;
const start = (t: string) => /^[a-z]/.test(t) && !/(?:\.\s*){3,}/.test(t);
const unfinished = (t: string) =>
  /[a-zA-Z,\u00ad‐-]$/.test(t) &&
  /[a-z]/.test(t) &&
  !/(?:\.\s*){3,}/.test(t) &&
  !/^(?:chapter|part|figure|table|section)\s+[\divx]+\b/i.test(t);
function edge(lines: string[], last: boolean) {
  let i = last ? lines.length - 1 : 0;
  while (lines[i] && margin.test(lines[i]!)) i += last ? -1 : 1;
  return i;
}
export async function pdfContinuation(lines: string[], i: number, page: number, read: ReadPage) {
  const text = lines[i]!;
  let before = '',
    after = '';
  if (page > 0 && i === edge(lines, false) && start(text)) {
    const prev = await read(page - 1);
    if (prev) {
      const j = edge(prev, true);
      if (prev[j] && !keepPdfOriginal(prev, j) && unfinished(prev[j]!))
        before = prev[j]!.slice(-180);
    }
  }
  if (i === edge(lines, true) && unfinished(text)) {
    const next = await read(page + 1);
    if (next) {
      const j = edge(next, false);
      if (next[j] && !keepPdfOriginal(next, j) && start(next[j]!)) after = next[j]!.slice(0, 180);
    }
  }
  return { before, after };
}
