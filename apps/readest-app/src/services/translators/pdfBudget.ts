// HY-MT1.5 GGUF uses byte-level BPE. Each UTF-8 byte costs at most one
// token before merges. Reserve more than the literal HY chat delimiters.
export const DEFAULT_PDF_CONTEXT = 4096;
export const MIN_PDF_CONTEXT = 1024;
export function pdfBudget(tokens = DEFAULT_PDF_CONTEXT) {
  if (!Number.isSafeInteger(tokens) || tokens < MIN_PDF_CONTEXT)
    throw new Error('Invalid PDF context size');
  // Leave room for the default instructions on small local models.
  const output = Math.min(Math.floor((tokens * 7) / 16), tokens - 896);
  return { output, inputBytes: tokens - output - 256 };
}

// Translate a hyphenated word once, on the page where it finishes.
// Apply the same boundary rule from either side without changing stored originals.
export function pdfPromptText(text: string, context?: { before: string; after: string }) {
  let { before = '', after = '' } = context ?? {};
  const fragment = /\s([a-zA-Z]{2,40})[-\u00ad‐]$/;
  const head = fragment.exec(before);
  const tail = fragment.exec(text);
  if (head && /^[a-z]/.test(text)) {
    text = head[1] + text;
    before = before.slice(0, head.index).trimEnd();
  }
  if (tail && /^[a-z]/.test(after)) {
    after = tail[1] + after;
    text = text.replace(fragment, '').trimEnd();
  }
  return { text, before, after };
}

export function splitPdfPrompt(
  system: string,
  text: string,
  inputBytes = pdfBudget().inputBytes,
): string[] {
  const encoder = new TextEncoder();
  const limit = inputBytes - encoder.encode(system).length;
  if (limit < 128) throw new Error('PDF translation prompt too long');
  const parts: string[] = [];
  let rest = text;
  while (rest) {
    let bytes = 0;
    let end = 0;
    let sentence = 0;
    let space = 0;
    for (const char of rest) {
      const cp = char.codePointAt(0)!;
      bytes += cp < 128 ? 1 : cp < 2048 ? 2 : cp < 65536 ? 3 : 4;
      if (bytes > limit) break;
      end += char.length;
      if (/[.!?。！？]/u.test(char)) sentence = end;
      if (/\s/u.test(char)) space = end;
    }
    if (end < rest.length) {
      if (sentence >= end / 2) end = sentence;
      else if (space >= end / 2) end = space;
    }
    parts.push(rest.slice(0, end));
    rest = rest.slice(end);
  }
  return parts;
}

// Local, reversible placeholders for technical literals. Protect after splitting
// so a placeholder is never cut by the byte budget. Fall back to an unmodified
// request if the expanded prompt cannot fit or the model loses a marker.
const technical =
  /\x60[^\x60\n]+\x60|(?<![\w.])[+−-]?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?\s*(?:°[CF]|[pnumkMGµμ]?(?:Hz|Ω|[VAFWsH])|%)(?!\w)|\b(?:0[xX][\da-fA-F]+|0[bB][01]+|[A-Z]{2,}\d[\w.-]*\w|[A-Za-z]\w*_[A-Za-z0-9_]+|[A-Z][A-Z\d_]{1,}(?:-[A-Z]\d+)?|[A-Z][a-z]+-[A-Z]\d+)\b(?:\[\d+(?::\d+)?\])?|\((?:[pnumkMGµμ]?(?:Hz|Ω|[VAFWsH])|°[CF])\)|[α-ωΑ-Ω]/gu;
export function protectPdfTerms(text: string, room: number) {
  if (/QZ\d+Q/.test(text) || /^[A-Z\s.,!?]+$/.test(text)) return;
  const literals: string[] = [];
  const masked = text.replace(technical, (value) => {
    if (
      /^(?:THE|AND|OR|OF|IN|TO|ON|AT|IT|IS|AS|BY|IF|FOR|FROM|NOT|WITH|THIS|THAT|AN|NO|CHAPTER)$/.test(
        value,
      )
    )
      return value;
    return 'QZ' + (literals.push(value) - 1) + 'Q';
  });
  if (!literals.length || new TextEncoder().encode(masked).length > room) return;
  return {
    masked,
    missing(answer: string) {
      const compact = answer.replace(/\s/g, '');
      return [...new Set(literals.filter((value) => !compact.includes(value.replace(/\s/g, ''))))];
    },
    restore(answer: string) {
      const seen = new Set<number>();
      let valid = true;
      const result = answer.replace(/QZ(\d+)Q/g, (_, id: string) => {
        const i = Number(id);
        if (seen.has(i) || !literals[i]) valid = false;
        seen.add(i);
        return literals[i] ?? '';
      });
      if (valid && seen.size === literals.length) return result;
      return;
    },
  };
}
