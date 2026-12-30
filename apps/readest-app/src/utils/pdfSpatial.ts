import type { Bounds, PdfBand, Run } from './pdfAnalysis';

const mid = (r: Bounds) => (r.top + r.bottom) / 2;
const width = (r: Bounds) => r.right - r.left;
const union = (a: Bounds, b: Bounds): Bounds => ({
  left: Math.min(a.left, b.left),
  right: Math.max(a.right, b.right),
  top: Math.min(a.top, b.top),
  bottom: Math.max(a.bottom, b.bottom),
});
const intersects = (a: Bounds, b: Bounds) =>
  a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
const heading = /^(?:fig(?:ure)?\.?|listing|table|chapter|表|图)\s*(?:\d|[ivxlcdm]+\b)/i;

// Look for vertical whitespace backed by repeated line endings and starts.
// Ignore the occasional spanning line. Require actual prose on each side.
export function columnCuts(body: Run[], bands: PdfBand[]) {
  const lines = body.filter(
    (r) =>
      !r.vertical &&
      r.text.length >= 16 &&
      width(r) > 0.115 &&
      !/(?:\.\s*){4,}/.test(r.text) &&
      !bands.some((b) => intersects(r, b)),
  );
  if (lines.length < 10) return [];
  const candidates: { x: number; score: number }[] = [];
  for (let i = 20; i <= 80; i++) {
    const x = i / 100;
    let left = 0,
      right = 0,
      cross = 0;
    for (const r of lines) {
      if (r.left >= x && r.left < x + 0.09) right++;
      else if (r.right <= x && r.right > x - 0.1) left++;
      else if (r.left < x - 0.004 && r.right > x + 0.004 && width(r) < 0.56) cross++;
    }
    if (Math.min(left, right) >= 4 && cross <= Math.min(left, right) * 0.3)
      candidates.push({
        x,
        score: Math.min(left, right) * 2 + left + right - cross * 4 - Math.abs(x - 0.5),
      });
  }
  const cuts: number[] = [];
  for (const c of candidates.sort((a, b) => b.score - a.score)) {
    if (cuts.every((x) => Math.abs(x - c.x) > 0.2)) cuts.push(c.x);
    if (cuts.length === 2) break;
  }
  return cuts.sort((a, b) => a - b);
}

function cellRows(runs: Run[]) {
  const rows: Run[][] = [];
  for (const r of runs.filter((r) => !r.vertical).sort((a, b) => mid(a) - mid(b))) {
    const row = rows.at(-1);
    if (row && Math.abs(mid(row[0]!) - mid(r)) < Math.min(row[0]!.size, r.size) * 0.45) row.push(r);
    else rows.push([r]);
  }
  return rows.map((row) => {
    const cells: Run[] = [];
    for (const r of row.sort((a, b) => a.left - b.left)) {
      const last = cells.at(-1);
      if (last && r.left - last.right < Math.max(0.012, r.size * 1.35)) {
        Object.assign(last, union(last, r));
        last.text += ' ' + r.text;
      } else cells.push({ ...r });
    }
    return cells;
  });
}

// Use independent cell anchors so right-aligned numbers can vary in length.
export function detectTables(body: Run[], bands: PdfBand[]) {
  const rows = cellRows(body);
  const aligned = (a: Run[], b: Run[]) =>
    a.filter((c) =>
      b.some(
        (d) =>
          Math.abs(c.left - d.left) < 0.009 ||
          Math.abs(c.right - d.right) < 0.009 ||
          Math.abs(c.left + c.right - d.left - d.right) < 0.015,
      ),
    ).length;
  const valid = (row: Run[]) =>
    row.length >= 2 &&
    row.every(
      (c) =>
        c.text.length < 50 &&
        !heading.test(c.text) &&
        !/(?:\.\s*){3,}|^[•–-]\s|[!?。]$/.test(c.text),
    );
  for (let i = 0; i < rows.length; i++) {
    const first = rows[i]!;
    if (!valid(first)) continue;
    const previous = rows[i - 1]?.[0];
    const caption =
      previous &&
      /^(?:table|表)\s*\d/i.test(previous.text) &&
      first[0]!.top - previous.bottom < 0.06;
    const required = first.length >= 3 ? 3 : 2;
    let j = i + 1;
    while (j < rows.length) {
      const row = rows[j]!;
      if (
        !valid(row) ||
        row[0]!.top - rows[j - 1]![0]!.bottom > first[0]!.size * 1.75 ||
        aligned(first, row) < required
      )
        break;
      j++;
    }
    if (j - i < (caption ? 3 : 4)) continue;
    const cells = rows.slice(i, j).flat();
    const numeric = cells.filter((c) =>
      /^(?:[±−+-]?[\d.]+(?:\s*[%µμ°a-zΩ]+)?|0x[\da-f]+|[A-Z]{1,6}\d+|[✓✗—-])$/i.test(c.text),
    ).length;
    if (
      !caption &&
      ((numeric < j - i &&
        (required === 2 || cells.some((c) => c.text.length > 18) || j - i < 4)) ||
        cells.some((c) => c.text.length > 32))
    )
      continue;
    const box = cells.reduce<Bounds>(union, cells[0]!);
    if (width(box) > 0.19 && !bands.some((b) => intersects(box, b)))
      bands.push({ ...box, kind: 'table' });
    i = j - 1;
  }
}

export function displayedMath(text: string) {
  const s = text.trim();
  if (s.length > 145 || /^(?:[•–-]\s|\d+\.\s|#)|[;。]$/.test(s)) return false;
  if (/^(?:∫|∑|√|Σ\s*\()/.test(s) && /[=×÷±^∂]/.test(s)) return true;
  const parts = s.split(/[=≈≡≤≥]/);
  const lhs = parts[0]?.trim() || '';
  // Some technical PDFs encode multiplication as an ASCII x. Require
  // a numeric coefficient and a symbolic operand, excluding hexadecimal.
  const product = parts[1]?.trim() ?? '';
  const asciiProduct =
    !/^0x/i.test(product) &&
    /^\d+(?:\.\d+)?\s*x\s*[A-Z][\w()[\]/]*(?:\s*x\s*[A-Z][\w()[\]/]*)*$/.test(product);
  return (
    parts.length === 2 &&
    /^[\p{L}Δ∆][\p{L}\d_/'()[\]., ]{0,23}$/u.test(lhs) &&
    !/\b[a-z]{5,}\b/.test(s) &&
    !/\s[a-z]{4,}\s/i.test(lhs) &&
    (asciiProduct || /[∑Σ∫√×÷±^∂]|[+\-−*/]\s*(?:[\d(α-ωA-Z])/u.test(parts[1]!))
  );
}

// Join touching strokes locally. Page decorations and isolated text underlines
// cannot seed a component. Limit work on path-heavy CAD drawings.
export function detectDrawings(body: Run[], marks: Bounds[], bands: PdfBand[]) {
  const parts: { box: Bounds; count: number }[] = [];
  for (const m of marks) {
    if (width(m) > 0.88 || m.bottom - m.top > 0.8 || bands.some((b) => intersects(m, b))) continue;
    if (parts.length > 256) break;
    let box = m,
      count = 1;
    for (let i = parts.length - 1; i >= 0; i--) {
      const p = parts[i]!;
      if (
        p.box.right + 0.006 < box.left ||
        box.right + 0.006 < p.box.left ||
        p.box.bottom + 0.005 < box.top ||
        box.bottom + 0.005 < p.box.top
      )
        continue;
      box = union(box, p.box);
      count += p.count;
      parts.splice(i, 1);
    }
    parts.push({ box, count });
  }
  for (const { box, count } of parts) {
    if (
      count < 4 ||
      width(box) < 0.16 ||
      box.bottom - box.top < 0.055 ||
      bands.some((b) => intersects(b, box))
    )
      continue;
    const labels = body.filter((r) => intersects(r, box));
    if (labels.some((l) => /^chapter\b/i.test(l.text))) continue;
    if (
      labels.length < 2 ||
      (count < 8 && (labels.length < 4 || labels.some((r) => r.text.length > 25))) ||
      labels.some(
        (r) =>
          r.text.length > 42 ||
          heading.test(r.text) ||
          r.left < box.left - 0.055 ||
          r.right > box.right + 0.055,
      )
    )
      continue;
    bands.push({ ...labels.reduce<Bounds>(union, box), kind: 'figure' });
  }
}

// A short isolated rule between stacked mathematical runs is a fraction bar.
// Keep explanations and numbered notes outside its crop.
export function detectFractions(body: Run[], marks: Bounds[], bands: PdfBand[]) {
  for (const m of marks) {
    if (
      m.bottom - m.top > 0.003 ||
      width(m) < 0.035 ||
      width(m) > 0.36 ||
      bands.some((b) => intersects(m, b))
    )
      continue;
    const stack = body.filter(
      (r) =>
        r.left >= m.left - 0.01 &&
        r.right <= m.right + 0.01 &&
        Math.abs(mid(r) - mid(m)) < 1.6 * r.size,
    );
    if (!stack.some((r) => mid(r) < m.top) || !stack.some((r) => mid(r) > m.bottom)) continue;
    const math = stack.map((r) => r.text).join(' ');
    if (!/[+−×÷√∑∫^=α-ω]/u.test(math) || /[a-z]{5,}/i.test(math)) continue;
    const box = stack.reduce<Bounds>(union, m);
    const line = body.filter((r) => mid(r) >= box.top && mid(r) <= box.bottom);
    if (line.some((r) => r.text.length > 30 || /[a-z]{6,}/i.test(r.text) || heading.test(r.text)))
      continue;
    const full = line.reduce<Bounds>(union, box);
    if (!bands.some((b) => intersects(full, b))) bands.push({ ...full, kind: 'formula' });
  }
}
