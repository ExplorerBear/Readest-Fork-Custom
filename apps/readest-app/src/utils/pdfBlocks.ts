import { displayedMath } from './pdfSpatial';
import type { PdfAnalysis, PdfBand, Bounds } from './pdfAnalysis';
import { getPdfPageText } from './pdfText';

const preserved = new WeakMap<string[], Set<number>>();
const compact = (s: string) => s.replace(/\s/g, '');

const codeLine = (s: string) =>
  /^(?:#!\/|PS [^>]*>|\$[a-z_]\w*\s*=|(?:Get|Set|New|Write|Remove|Invoke|Select)-[A-Z]\w+\b|(?:sudo|bash|sh|clang\+\+|gcc|g\+\+|cargo|npm|pnpm|yarn|docker|apt|curl|wget|git|pip3?)\s+[\w./-]+(?:\s+[^.!?]*)?$)/.test(
    s,
  ) ||
  /^(?:from [.\w]+ import \w+|import [.\w]+(?: as \w+)?$|(?:async )?(?:def|class|for|if|elif|while|with|except)\s+.+:\s*(?:#.*)?$|(?:else|try|finally):$|(?:return|raise|yield)\s+[\w.[\]()+*/'" -]+$|(?:if|while|for|switch)\s*\(.+\)\s*\{?|(?:using|namespace|template|struct)\s+.+[;{])/.test(
    s,
  ) ||
  /^(?:"(?:[^"\\]|\\.)+"\s*:|[{}[\]],?$|<\/?[\w:.-]+(?:\s+[\w:.-]+=["'][^"']*["'])*\s*\/?>|<\?xml\b|<!--|---$|[\w.:-]+\s*=\s*(?:["'\d$[{(]|[\w.]+\()|[\w.-]+:\s+(?:true|false|null|[-+]?\d+(?:\.\d+)?|"[^"?!]*"|'[^'?!]*'|\[.*\]|\{.*\})$)/.test(
    s,
  ) ||
  /^(?:\[(?:DEBUG|INFO|WARN(?:ING)?|ERROR|FATAL|\s*\d+%)\]|\d{4}-\d\d-\d\d[T ]\d\d:\d\d:|(?:CMake (?:Error|Warning)|Traceback \(most recent call last\))|[\w./\\:-]+:\d+(?::\d+)?:\s*(?:fatal )?(?:error|warning|note):)/.test(
    s,
  );

export function literalRow(t: string) {
  if (!t || /(?:\.\s*){4,}\d/.test(t)) return false;
  if (codeLine(t.trim())) return true;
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

export type PdfBlockKind =
  | 'paragraph'
  | 'caption'
  | 'code'
  | 'figure'
  | 'table'
  | 'formula'
  | 'literal';
type RowBox = Bounds & {
  length: number;
  kind?: PdfBlockKind;
  indent?: number;
  space?: number;
  band?: PdfBand;
};
const blocks = new WeakMap<string[], RowBox[]>();
export const pdfBlocks = (lines: string[]) => blocks.get(lines) ?? [];
export type PdfRegion = {
  left?: number;
  right?: number;
  start: number;
  end: number;
  top: number;
  bottom: number;
};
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
function measureRegions(
  lines: string[],
  rows: RowBox[],
  layout?: PdfAnalysis,
  edgeLimits = [0, 1],
) {
  const boxes: RowBox[] = [];
  let row = 0;
  for (const text of lines) {
    let length = 0,
      top = 1,
      bottom = 0;
    const first = row;
    const expected = compact(text).replace(/[-‐\u00ad]/g, '').length;
    while (row < rows.length && (length < expected || !bottom)) {
      const box = rows[row++]!;
      top = Math.min(top, box.top);
      bottom = Math.max(bottom, box.bottom);
      length += box.length;
    }
    if (length !== expected || bottom <= top || top < -0.02 || bottom > 1.02) return;
    const group = rows.slice(first, row);
    boxes.push({
      ...group[0]!,
      length,
      top,
      bottom,
      left: Math.min(...group.map((b) => b.left)),
      right: Math.max(...group.map((b) => b.right)),
    });
  }
  if (row !== rows.length) return;
  blocks.set(lines, boxes);
  const indices = preserved.get(lines)!;
  indices.clear();
  let base = Infinity;
  for (const [i, box] of boxes.entries()) {
    if (box.kind === 'code') {
      if (boxes[i - 1]?.kind !== 'code') base = Infinity;
      base = Math.min(base, box.left);
      const indent = Math.max(box.indent ?? 0, Math.round((box.left - base) / (box.space || 1)));
      if (indent > 0) lines[i] = ' '.repeat(Math.min(indent, 120)) + lines[i];
    }
    if (box.kind && box.kind !== 'paragraph' && box.kind !== 'caption') indices.add(i);
    else if (box.kind !== 'caption' && literalRow(lines[i]!)) indices.add(i);
  }
  const anchored = new Set(boxes.map((b) => b.band).filter(Boolean));
  const headers = layout?.margins.filter((m) => !m.vertical && m.bottom < 0.25) ?? [];
  const footers = layout?.margins.filter((m) => !m.vertical && m.top > 0.75) ?? [];
  // Datasheets often print a revision and page count beside a logo. A small
  // isolated number below the rule is part of that footer, not another diagram.
  const footer = lines.findIndex(
    (line, i) =>
      boxes[i]!.top > 0.85 &&
      /\b\d{1,5}\s*\/\s*\d{1,5}\b/.test(line) &&
      lines.slice(i + 1).every((t) => /^\d{1,5}$/.test(t)),
  );
  const limit = footer < 0 ? lines.length : footer;
  const areas: PdfRegion[] = [];
  const floor = [Math.max(edgeLimits[0]!, ...headers.map((r) => r.bottom + 0.01))],
    ceiling: number[] = [
      ...Array(lines.length),
      Math.min(edgeLimits[1]!, ...footers.map((r) => r.top - 0.009)),
    ];
  boxes.forEach((b, i) => floor.push(Math.max(floor[i]!, b.bottom)));
  for (let i = boxes.length - 1; i >= 0; i--) ceiling[i] = Math.min(ceiling[i + 1]!, boxes[i]!.top);
  for (let start = 0; start <= limit; ) {
    const top = floor[start]!;
    const literal = start < lines.length && keepPdfOriginal(lines, start);
    const previous = start > 0 && keepPdfOriginal(lines, start - 1);
    const gapTop = top + (previous ? 0.022 : 0.002);
    const gapBottom = ceiling[start]! - (literal ? 0.022 : 0.002);
    if (
      gapBottom - gapTop > 0.019 &&
      (!layout ||
        layout.bands.some(
          (b) => !anchored.has(b) && b.kind !== 'code' && b.bottom > gapTop && b.top < gapBottom,
        ) ||
        (!lines.length && !layout.margins.length))
    )
      areas.push({ start, end: start, top: gapTop, bottom: gapBottom });
    if (start === limit) break;
    if (!keepPdfOriginal(lines, start) || boxes[start]?.kind === 'code') {
      start++;
      continue;
    }
    let end = start + 1;
    while (
      end < limit &&
      keepPdfOriginal(lines, end) &&
      boxes[end]?.kind !== 'code' &&
      (!boxes[end]?.band || !boxes[start]?.band || boxes[end]?.band === boxes[start]?.band)
    )
      end++;
    const a = Math.min(...boxes.slice(start, end).map((b) => b.top));
    const b = Math.max(...boxes.slice(start, end).map((b) => b.bottom));
    const band = boxes[start]?.band;
    if (
      band &&
      (layout?.cuts ?? (layout?.columns ? [layout.columns] : [])).some(
        (x) => band.left > x || band.right < x,
      )
    ) {
      areas.push({
        start,
        end,
        top: band.top - 0.002,
        bottom: band.bottom + 0.002,
        left: band.left - 0.002,
        right: band.right + 0.002,
      });
    } else if (a >= top - 0.002 && b <= ceiling[end]! + 0.002)
      areas.push({
        start,
        end,
        top: Math.max(top + 0.0003, band ? Math.min(a, band.top) - 0.002 : a - 0.022),
        bottom: Math.min(
          end === footer ? Math.max(b, ceiling[end]! - 0.009) : ceiling[end]! - 0.001,
          band ? Math.max(b, band.bottom) + 0.002 : b + 0.022,
        ),
      });
    start = end;
  }
  const sides = layout?.margins.filter((m) => m.vertical) ?? [];
  for (const area of areas) {
    const band = boxes[area.start]?.band;
    if (!band || !sides.length || area.start === area.end) continue;
    const left = Math.min(...boxes.slice(area.start, area.end).map((b) => b.left));
    const right = Math.max(...boxes.slice(area.start, area.end).map((b) => b.right));
    area.left = Math.max(
      0,
      ...sides.filter((m) => m.right < left).map((m) => Math.min(left, m.right + 0.012)),
    );
    area.right = Math.min(
      1,
      ...sides.filter((m) => m.left > right).map((m) => Math.max(right, m.left - 0.012)),
    );
  }
  regions.set(
    lines,
    areas.filter((r) => r.bottom > r.top),
  );
}

const caption =
  /^(?:figure|fig\.|table|listing|图|表)\s*\d+(?:[-.]\d+)*[.:：]\s*(?!.*(?:\.\s*){3,})/i;

export function pdfParagraphs(layer: Element, layout?: PdfAnalysis) {
  const page = layer.getBoundingClientRect();
  const rows: RowBox[] = [];
  const omit = new Set<Element>();
  const edgeLimits = [0, 1];
  if (page.width && page.height) {
    // Mobile text autosizing can move glyph centers outside the PDF run.
    // Prefer the PDF.js percentage anchor for unrotated spans. Never match
    // a recurring string by value alone: it can also occur in a table.
    const edges = [];
    for (const span of layer.querySelectorAll('span')) {
      const text = compact(span.textContent ?? '');
      if (!text) continue;
      const rect = span.getBoundingClientRect();
      const x = ((rect.left + rect.right) / 2 - page.left) / page.width;
      const y = ((rect.top + rect.bottom) / 2 - page.top) / page.height;
      const anchor =
        !Number(layer.getAttribute('data-main-rotation')) && span.style.top.endsWith('%')
          ? parseFloat(span.style.top) / 100
          : y;
      if (
        layout?.margins.some(
          (m) =>
            compact(m.text) === text &&
            ((x >= m.left - 0.012 &&
              x <= m.right + 0.012 &&
              y >= m.top - 0.008 &&
              y <= m.bottom + 0.008) ||
              (!m.vertical &&
                Math.abs(m.top - anchor) < 0.012 &&
                x >= m.left - 0.04 &&
                x <= m.right + 0.04)),
        )
      ) {
        omit.add(span);
      }
      if ((anchor < 0.1 || anchor > 0.855) && rect.height < page.height * 0.025)
        edges.push({ span, text, x, y: anchor });
    }
    // Some WebViews supply a text layer without usable operator bounds.
    // Require a page/total pair and a separate revision on the same baseline
    // before considering isolated, opposing running heads.
    for (const f of edges) {
      if (f.y < 0.855 || !/^(?:page)?\d{1,5}\/\d{1,5}$/i.test(f.text)) continue;
      const rev = edges.find(
        (t) =>
          Math.abs(t.y - f.y) < 0.006 &&
          Math.abs(t.x - f.x) > 0.12 &&
          /^[\w.-]{2,24}rev(?:ision)?\.?\d+(?:\.\d+)*$/i.test(t.text),
      );
      if (!rev) continue;
      omit.add(f.span);
      omit.add(rev.span);
      const heads = edges.filter((t) => t.y < 0.09);
      if (
        heads.length === 2 &&
        Math.abs(heads[0]!.y - heads[1]!.y) < 0.005 &&
        Math.abs(heads[0]!.x - heads[1]!.x) > 0.45 &&
        heads.every(
          (t) =>
            t.text.length <= 65 &&
            !/^(?:figure|table|listing|chapter)\d/i.test(t.text) &&
            !/[.!?]$/.test(t.text),
        ) &&
        heads.some((t) => /^[A-Z]{2,}\d[\w.-]*$/.test(t.text))
      )
        for (const h of heads) omit.add(h.span);
      for (const t of edges)
        if (
          t.y > 0.89 &&
          Math.abs(f.y - t.y) < 0.03 &&
          (t.x < 0.08 || t.x > 0.92) &&
          /^\d{1,4}$/.test(t.text) &&
          (layout?.margins.some((m) => compact(m.text) === t.text && m.top > 0.89) ||
            (t.y > f.y && (t.x < 0.06 || t.x > 0.93)))
        )
          omit.add(t.span);
    }
  }
  // Exclude confirmed running matter from gap screenshots too, including
  // pages where DOM evidence was the only available margin information.
  if (!layout || !layout.margins.length)
    for (const span of omit) {
      const r = span.getBoundingClientRect();
      const top = (r.top - page.top) / page.height,
        bottom = (r.bottom - page.top) / page.height;
      if (bottom < 0.15) edgeLimits[0] = Math.max(edgeLimits[0]!, bottom + 0.01);
      if (top > 0.85) edgeLimits[1] = Math.min(edgeLimits[1]!, top - 0.01);
    }
  const configuration = new Set<Element>();
  // Bare keys also occur in front matter. Require indented child keys or a list.
  const spans = Array.from(layer.querySelectorAll('span')).filter((el) => el.textContent?.trim());
  for (let i = 0; i + 1 < spans.length; i++) {
    const parent = spans[i]!,
      child = spans[i + 1]!;
    if (
      !/^[\w.-]+:\s*$/.test(parent.textContent ?? '') ||
      !/^\s*(?:[\w.-]+:|-\s+\S)/.test(child.textContent ?? '')
    )
      continue;
    const a = parent.getBoundingClientRect(),
      b = child.getBoundingClientRect();
    if (b.left <= a.left || b.top <= a.top || b.top - a.top > a.height * 2) continue;
    configuration.add(parent);
    configuration.add(child);
    let last = b;
    for (let j = i + 2; j < spans.length; j++) {
      const item = spans[j]!;
      if (!/^\s*(?:[\w.-]+:|-\s+\S)/.test(item.textContent ?? '')) break;
      const rect = item.getBoundingClientRect();
      if (rect.left <= a.left || rect.top <= last.top || rect.top - last.top > last.height * 2)
        break;
      configuration.add(item);
      last = rect;
    }
  }
  const marked = new Set<string>();
  let commandDepth = 0;
  let tableBottom = -Infinity;
  let illustration:
    | { em: number; bottom: number; table: boolean; started?: boolean; wrapped: number }
    | undefined;
  const separate = (spans: Element[]) => {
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
    let em = 0,
      mono = 0,
      gaps = 0,
      right = 0;
    for (const el of spans) {
      const run = el.textContent?.trim();
      if (!run) continue;
      if (/monospace|courier|consolas|mono\b/i.test((el as HTMLElement).style?.fontFamily ?? ''))
        mono += run.length;
      const rect = el.getBoundingClientRect();
      const style = (el as HTMLElement).style;
      const rotated = /(?:^|rotate\()-?(?:90|270)deg/.test(
        style?.getPropertyValue('--rotate') || style?.transform || '',
      );
      em = Math.max(em, rotated ? rect.width : rect.height);
      left = Math.min(left, rect.left);
      top = Math.min(top, rect.top);
      bottom = Math.max(bottom, rect.bottom);
      if (right && rect.height && rect.left - right > rect.height * 1.6) gaps++;
      right = rect.right;
    }
    const box: RowBox | undefined =
      page.height && bottom > top
        ? {
            left: (left - page.left) / page.width,
            right: (right - page.left) / page.width,
            kind: 'paragraph',
            length: compact(text).replace(/[-‐\u00ad]/g, '').length,
            top: (top - page.top) / page.height,
            bottom: (bottom - page.top) / page.height,
          }
        : undefined;
    if (box) {
      rows.push(box);
      const y = (box.top + box.bottom) / 2;
      box.band = layout?.bands.find(
        (b) =>
          y >= b.top - 0.001 &&
          y <= b.bottom + 0.001 &&
          !(layout.cuts ?? (layout.columns ? [layout.columns] : [])).some(
            (x) =>
              (b.left >= x && box!.left < x && box!.right <= b.left) ||
              (b.right <= x && box!.left >= b.right && box!.right > x),
          ) &&
          box!.left < b.right + 0.012 &&
          box!.right > b.left - 0.012,
      );
    }
    const preserve = (kind: PdfBlockKind) => {
      marked.add(compact(text));
      if (box) {
        box.kind = kind;
        if (kind === 'code') {
          box.space = (em * 0.6) / page.width;
          const raw = spans.map((s) => s.textContent).join('');
          box.indent = raw.match(/^\s*/)?.[0].replace(/\t/g, '    ').length;
        }
      }
      return true;
    };
    if (
      em &&
      Math.abs(left + right - page.left - page.right) < page.width * 0.2 &&
      caption.test(text) &&
      (!rows.at(-2) || top - page.top - rows.at(-2)!.bottom * page.height > em * 0.35)
    ) {
      if (box) box.kind = 'caption';
      illustration = { em, bottom, wrapped: 0, table: /^table/i.test(text) };
      tableBottom = -Infinity;
      return true;
    }
    if (spans.some((s) => configuration.has(s)) && !box?.band) return preserve('code');
    if (box?.band && !caption.test(text)) {
      if (illustration) {
        illustration.bottom = bottom;
        illustration.started = true;
      }
      return preserve(box.band.kind);
    }
    if (!command && !mono && displayedMath(text)) return preserve('formula');
    if (illustration) {
      const { em: titleSize, bottom: last, table } = illustration;
      if (
        !illustration.started &&
        illustration.wrapped < 2 &&
        Math.abs(em - titleSize) < titleSize * 0.04 &&
        top - last < titleSize * 0.5 &&
        top >= last - titleSize * 0.4 &&
        Math.abs(left + right - page.left - page.right) < page.width * 0.2
      ) {
        illustration.bottom = bottom;
        if (box) box.kind = 'caption';
        illustration.wrapped++;
        return true;
      }
      // Smaller labels may be separated by the whole height of a circuit symbol.
      if (
        em > 0 &&
        em < titleSize * 0.96 &&
        top - last < titleSize * (table ? 3 : 12) &&
        top < page.top + page.height * 0.94 &&
        !/^(?:note\b|\d+\/\d+|\d+\.\s*[A-Z])/i.test(text) &&
        (!/[.!?。]$/.test(text) || (table && top - last < em * 0.5)) &&
        (table || text.length < 90)
      ) {
        // Include the frame above the first label, up to the bottom of the caption.
        if (!illustration.started && page.height && rows.length)
          rows.at(-1)!.top = Math.min(rows.at(-1)!.top, (last - page.top) / page.height);
        illustration.started = true;
        illustration.bottom = bottom;
        return preserve(table ? 'table' : 'figure');
      }
      illustration = undefined;
    }
    // Keep each printed TOC line independent of how the model formats leaders.
    if (/(?:[.·．]\s*){3,}\d+\s*$/.test(text)) return true;
    // Vertically merged cells leave single, centred values under a multi-column header.
    const short = text.split(/\s+/).length <= 9 && text.length < 90 && !/[.!?。]$/.test(text);
    const inset =
      page.width > 0 &&
      left > page.left + page.width * 0.105 &&
      right < page.right - page.width * 0.06;
    if (
      /^(?:[\wα-ωΑ-Ω]+(?:\([^)]*\))?\s*[=≈≤≥]\s*|[∑∫√∏])/.test(text) &&
      /[∑∫√∏±×÷α-ωΑ-Ω^]|[+\-*/]\s*[\d(]/.test(text) &&
      !/[.!?。;]$/.test(text) &&
      text.split(/\s+/).length < 18
    )
      return preserve('formula');
    if (
      mono >= text.length * 0.75 &&
      /^(?:[\w.-]+:\s+(?:\$\{.+\}|[./][\w./-]+\/[\w.-]+)|(?:[\w.:<>*&]+\s+){1,2}\w+\s*[;{]|[{}[\]],?|[a-z_]\w*\s*=\s*.+|[a-z_]\w*\(.*\)\s*;?)$/i.test(
        text,
      )
    )
      return preserve('code');
    const table =
      !layout?.columns &&
      !layout?.cuts?.length &&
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
    return preserve(
      table
        ? 'table'
        : command ||
            mono >= text.length * 0.8 ||
            codeLine(text) ||
            /^(?:#|\/\/|\/\*|\$ |-- |\w+\(|\w+\s*=|(?:const|let|int|double|void|bool|auto|class|struct|def|function|return)\s)/.test(
              text,
            )
          ? 'code'
          : 'literal',
    );
  };
  const lines = getPdfPageText(
    layer,
    separate,
    caption,
    omit,
    layout?.cuts ?? layout?.columns,
    !!layout?.bands.some((b) => b.kind !== 'code'),
  )
    .split(/\n+/)
    .map((s) => s.trim())
    .filter(Boolean);
  const indices = new Set<number>();
  lines.forEach((line, i) => {
    if (marked.has(compact(line)) || literalRow(line)) indices.add(i);
  });
  preserved.set(lines, indices);
  if (page.height) measureRegions(lines, rows, layout, edgeLimits);
  return lines;
}
export function keepPdfOriginal(lines: string[], i: number) {
  return preserved.get(lines)?.has(i) ?? literalRow(lines[i]?.trim() ?? '');
}

type ReadPage = (index: number) => Promise<string[] | undefined>;
const margin = /^(?:page\s*)?[-–—]?\s*\d{1,5}\s*[-–—]?(?:\s*(?:of|\/)\s*\d+)?$/i;
const start = (t: string) =>
  /^(?:[a-z]|[A-Z]{2,}\w*\b|\d+\s*(?:Hz|[kMG]Hz|[mµμ]?[VA])\b)/.test(t) && !/(?:\.\s*){3,}/.test(t);
const unfinished = (t: string) =>
  /[a-zA-Z,(\u00ad‐-]$/.test(t) &&
  /[a-z]/.test(t) &&
  !/(?:\.\s*){3,}/.test(t) &&
  !/^(?:chapter|part|figure|table|section)\s+[\divx]+\b/i.test(t);
function edge(lines: string[], last: boolean) {
  let i = last ? lines.length - 1 : 0;
  while (
    lines[i] &&
    (margin.test(lines[i]!) ||
      ['figure', 'table', 'formula', 'caption'].includes(pdfBlocks(lines)[i]?.kind ?? ''))
  )
    i += last ? -1 : 1;
  return i;
}
export async function pdfContinuation(lines: string[], i: number, page: number, read: ReadPage) {
  const text = lines[i]!;
  let before = '',
    after = '';
  if (keepPdfOriginal(lines, i) || pdfBlocks(lines)[i]?.kind === 'caption')
    return { before, after };
  const connects = (a: string, b: string) =>
    unfinished(a) &&
    start(b) &&
    (/^[a-z]/.test(b) || /(?:[,(\u00ad‐-]|\b(?:and|or|of|for|to|the|with|at|via|in|up))$/i.test(a));
  const neighbor = async (direction: number) => {
    for (let d = 1; d <= 2; d++) {
      const n = page + direction * d;
      if (n < 0) break;
      const other = await read(n);
      if (!other?.length) break;
      const j = edge(other, direction < 0);
      if (other[j]) return keepPdfOriginal(other, j) ? undefined : other[j];
      // Look past one all-graphic page only with positive layout evidence.
      if (!pdfBlocks(other).some((b) => b.kind === 'table' || b.kind === 'figure')) break;
    }
    return;
  };
  if (page > 0 && i === edge(lines, false) && start(text)) {
    const prev = await neighbor(-1);
    if (prev && connects(prev, text)) before = prev.slice(-180);
  }
  if (i === edge(lines, true) && unfinished(text)) {
    const next = await neighbor(1);
    if (next && connects(text, next)) after = next.slice(0, 180);
  }
  return { before, after };
}
