// Preserve legacy cache entries that contain multiple titles in one paragraph.
export function singleContentsEntry(text: string) {
  const rows = entries(text);
  if (rows?.length !== 1) return;
  return rows[0];
}
function entries(text: string) {
  const rows: { title: string; page: string; number?: string }[] = [];
  let start = 0;
  for (const match of text.matchAll(/(?:[.．·。]\s*){3,}|(?:…\s*){2,}/gu)) {
    const after = match.index! + match[0].length;
    const page = /^(\d{1,6}|[ivxlcdm]+)(?=\s|$)/i.exec(text.slice(after))?.[1];
    if (!page) continue;
    const title = text.slice(start, match.index).trim();
    if (!title) return;
    rows.push({
      title,
      page,
      number: /^(\d+(?:[.．]\d+)*)(?=[.．、\s]|[\u3400-\u9fff])/
        .exec(title)?.[1]
        ?.replaceAll('．', '.'),
    });
    start = after + page.length;
  }
  if (rows.length && !text.slice(start).trim()) return rows;
  return undefined;
}

export function pdfContentsRows(source: string, translation?: string) {
  if (!/[.．·。…]/.test(source)) return;
  const originals = entries(source);
  if (!originals) return;
  const translated = translation ? entries(translation) : undefined;
  // Never silently shift titles if a translator skipped or reordered an entry.
  if (translation && (!translated || translated.length !== originals.length)) return;
  const result = [];
  for (const [i, row] of originals.entries()) {
    const zh = translated?.[i];
    if (zh && (zh.page !== row.page || (zh.number && row.number && zh.number !== row.number)))
      return;
    const title =
      zh?.number && zh.number === row.number
        ? zh.title.replace(/^\d+(?:[.．]\d+)*[.．、]?\s*/, '')
        : zh?.title;
    result.push({
      ...row,
      translation: title || zh?.title,
      depth: Math.min(3, (row.number?.split('.').length ?? 1) - 1),
    });
  }
  return result;
}
