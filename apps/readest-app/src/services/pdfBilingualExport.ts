import { strToU8, zipSync, type Zippable } from 'fflate';
import { keepPdfOriginal } from '@/utils/pdfBlocks';

export type BilingualFormat = 'epub' | 'html';
type Chapter = { index: number; label: string; depth: number };
export interface BilingualBook {
  title: string;
  author?: string;
  count: number;
  chapters: Chapter[];
  labels: Map<number, string>;
  pages: Map<number, string[]>;
  results: Map<number, string[]>;
  pictures?: Map<number, Array<Pick<import('@/utils/pdfPictures').Picture, 'region' | 'url'>>>;
}

// PDF metadata sometimes names the scanner or file creator. Prefer an
// explicit title/author pair in the front matter without changing cache keys.
export function bilingualMetadata(firstPage: string[] = [], title?: string, author?: string) {
  const front = firstPage.slice(0, 15).join('\n');
  const pair = /^Title:[ \t]+([^\r\n]{1,240})\r?\nAuthor:[ \t]+([^\r\n]{1,180})$/im.exec(front);
  return {
    title: (pair?.[1]?.trim() || title || 'PDF') + ' · 英汉对照',
    author: pair?.[2]?.trim() || author,
  };
}

// PDF text and model output are plain text, including strings resembling markup.
const xml = (s: string) =>
  s
    .replace(/[^\u0009\u000A\u000D\u0020-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/gu, '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');

const style = `
body{max-width:42em;margin:0 auto;padding:1.4em;font-family:serif;line-height:1.65;overflow-wrap:anywhere}
h1,h2,h3,h4,h5,h6{line-height:1.35;margin:1.6em 0 .8em}
nav,summary,.pdf-folio{font:0.92em/1.8 sans-serif}
nav ol{padding-left:1.5em}
a{color:inherit;text-decoration:underline;text-underline-offset:.2em}
.pdf-folio{border-top:1px solid currentColor;margin:2.4em 0 1em;padding-top:.6em;opacity:.75;break-after:avoid}
.pdf-pair{break-inside:avoid;page-break-inside:avoid;margin:1.2em 0}
.pdf-pair p{white-space:pre-wrap;text-indent:0;margin:.35em 0}
img{max-width:100%;height:auto;display:block;margin:1em auto}pre{overflow-x:auto;white-space:pre}\n.pdf-zh{border-left:.15em solid #729b93;padding-left:.8em;line-height:1.85}
@media screen{html{color-scheme:light dark}}
`;
const xhtml = (title: string, body: string) => `<?xml version="1.0" encoding="UTF-8"?>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" xml:lang="zh-Hans" lang="zh-Hans">
<head><title>${xml(title)}</title><link rel="stylesheet" type="text/css" href="book.css"/></head>
<body>${body}</body></html>`;

type Link = { href: string; text: string; children: Link[] };
function navigation(chapters: Chapter[], epub: boolean) {
  const root: Link[] = [];
  const stack: Link[][] = [root];
  chapters.forEach(({ index, label, depth }, i) => {
    stack.length = Math.min(stack.length, depth + 1);
    const link: Link = {
      text: label,
      href: (epub ? `p${index + 1}.xhtml` : '') + `#ch${i + 1}`,
      children: [],
    };
    stack.at(-1)!.push(link);
    stack.push(link.children);
  });
  const list = (links: Link[]): string =>
    `<ol>${links.map((l) => `<li><a href="${l.href}">${xml(l.text)}</a>${l.children.length ? list(l.children) : ''}</li>`).join('')}</ol>`;
  return list(root);
}

// Only consume the cache snapshot already displayed by the reader. No provider
// is passed to the serializer, and incomplete snapshots cannot be exported.
export function exportBilingualBook(book: BilingualBook, format: BilingualFormat): ArrayBuffer {
  const { count, pages, results, labels, chapters, title, author } = book;
  const epub = format === 'epub';
  if (!count || chapters.some((c) => !Number.isInteger(c.index) || c.index < 0 || c.index >= count))
    throw Error('Invalid PDF page');
  const toc = navigation(chapters, epub);
  const pageLinks: string[] = [];
  const manifest: string[] = [];
  const spine: string[] = [];
  const sections: string[] = [];
  const files: Zippable = {
    mimetype: [strToU8('application/epub+zip'), { level: 0 }],
    'META-INF/container.xml': strToU8(`<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="EPUB/book.opf" media-type="application/oebps-package+xml"/></rootfiles></container>`),
  };
  for (let index = 0; index < count; index++) {
    const n = index + 1;
    const source = pages.get(index);
    const translated = results.get(index);
    if (!source || source.some((_, i) => !translated?.[i]?.trim()))
      throw Error('Incomplete translation');
    const label = labels.get(index) || String(n);
    const folio = `PDF · 第 ${n} 页` + (label === String(n) ? '' : ` · 原书 ${label}`);
    const frag = `p${n}`;
    const filename = `${frag}.xhtml`;
    pageLinks.push(`<li><a href="${epub ? filename : ''}#${frag}">${xml(label)}</a></li>`);
    const headings = chapters
      .map((c, i) => {
        if (c.index !== index) return '';
        const h = Math.min(c.depth + 1, 6);
        return `<h${h} id="ch${i + 1}">${xml(c.label)}</h${h}>`;
      })
      .join('');
    const pictures = book.pictures?.get(index) ?? [];
    const parts: string[] = [];
    for (let i = 0; i <= source.length; ) {
      let end = i;
      for (const [j, { region, url }] of pictures.entries()) {
        if (region.start !== i || !url.startsWith('data:image/png;base64,')) continue;
        const id = frag + '-img' + j;
        const src = epub ? id + '.png' : url;
        if (epub) {
          const binary = atob(url.slice(url.indexOf(',') + 1));
          files['EPUB/' + src] = [Uint8Array.from(binary, (c) => c.charCodeAt(0)), { level: 0 }];
          manifest.push('<item id="' + id + '" href="' + src + '" media-type="image/png"/>');
        }
        parts.push('<img src="' + xml(src) + '" alt="PDF 原图 ' + n + '"/>');
        end = Math.max(end, region.end);
      }
      if (end > i) {
        i = end;
        continue;
      }
      if (i === source.length) break;
      if (keepPdfOriginal(source, i)) {
        const start = i++;
        while (
          i < source.length &&
          keepPdfOriginal(source, i) &&
          !pictures.some((p) => p.region.start === i)
        )
          i++;
        parts.push('<pre>' + xml(source.slice(start, i).join('\n')) + '</pre>');
      } else {
        const text = source[i]!;
        parts.push(
          `<section class="pdf-pair"><p class="pdf-en" lang="en"${epub ? ' xml:lang="en"' : ''}>${xml(text)}</p><p class="pdf-zh" lang="zh-Hans">${xml(translated![i]!)}</p></section>`,
        );
        i++;
      }
    }
    const pairs = parts.join('\n');
    const content = `${headings}<p id="${frag}" class="pdf-folio" title="${xml(label)}" role="doc-pagebreak"${epub ? ' epub:type="pagebreak"' : ''}>${xml(folio)}</p>\n${pairs}`;
    if (epub) {
      files[`EPUB/${filename}`] = strToU8(xhtml(folio, content));
      manifest.push(`<item id="${frag}" href="${filename}" media-type="application/xhtml+xml"/>`);
      spine.push(`<itemref idref="${frag}"/>`);
    } else sections.push(content);
  }
  const pageList = `<ol>${pageLinks.join('')}</ol>`;
  if (!epub) {
    const html = `<!doctype html><html lang="zh-Hans"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="author" content="${xml(author || '')}"><title>${xml(title)}</title><style>${style}summary{cursor:pointer}details ol{columns:4}nav{margin-bottom:2em}</style></head>
<body><header><h1>${xml(title)}</h1>${author ? `<p>${xml(author)}</p>` : ''}</header>
<nav aria-label="目录">${chapters.length ? '<h2>目录</h2>' + toc : ''}<details><summary>原书页码</summary>${pageList}</details></nav>
<main id="readest-bilingual-v1">${sections.join('\n')}</main></body></html>`;
    return new TextEncoder().encode(html).buffer;
  }
  files['EPUB/book.css'] = strToU8(style);
  files['EPUB/nav.xhtml'] = strToU8(
    xhtml(
      '目录',
      `<nav epub:type="toc"><h1>目录</h1>${chapters.length ? toc : pageList}</nav><nav epub:type="page-list"><h2>原书页码</h2>${pageList}</nav>`,
    ),
  );
  files['EPUB/book.opf'] = strToU8(`<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="uid">
<metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:identifier id="uid">urn:uuid:${crypto.randomUUID()}</dc:identifier>
<dc:title>${xml(title)}</dc:title>${author ? `<dc:creator>${xml(author)}</dc:creator>` : ''}
<dc:language>zh-Hans</dc:language><dc:language>en</dc:language>
<meta property="dcterms:modified">${new Date().toISOString().slice(0, 19)}Z</meta></metadata>
<manifest><item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>
<item id="style" href="book.css" media-type="text/css"/>${manifest.join('')}</manifest>
<spine>${spine.join('')}</spine></package>`);
  return zipSync(files).slice().buffer;
}
