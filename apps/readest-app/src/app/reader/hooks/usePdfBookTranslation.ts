import { useEffect, useRef, useState } from 'react';
import { usePdfTranslator, pageContext, type PdfPageSource } from './usePdfTranslation';
import { keepPdfOriginal, restorePdfRegions } from '@/utils/pdfBlocks';

type Mode = 'reading' | 'running' | 'paused';
type Task = { page: number; line: number; text: string };

export function nextPdfTask(
  pages: Map<number, string[]>,
  results: Map<number, string[]>,
  failures: Set<string>,
  current: number,
  whole: boolean,
): Task | undefined {
  const find = (page: number) => {
    const texts = pages.get(page);
    if (!texts) return;
    const saved = results.get(page);
    const line = texts.findIndex((_, i) => !saved?.[i] && !failures.has(`${page}/${i}`));
    if (line >= 0) return { page, line, text: texts[line]! };
    return;
  };
  const visible = find(current) ?? find(current + 1);
  if (visible || !whole) return visible;
  for (const page of pages.keys()) {
    const task = find(page);
    if (task) return task;
  }
  return;
}

type Worker = {
  wake: (index: number) => void;
  change: (mode: Mode, retry?: boolean) => void;
};

// One inference at a time. Extraction and cache reads can run independently.
// Successful cache writes are the checkpoints. Only the user's intent to
// translate the whole book needs a separate marker across reader sessions.
export function usePdfBookTranslation(
  bookKey: string,
  pages: Map<number, string[]>,
  index: number,
  extracted: number,
  source?: PdfPageSource,
) {
  const { available, provider, translate, jobKey } = usePdfTranslator(bookKey);
  const worker = useRef<Worker | null>(null);
  const [mode, setMode] = useState<Mode>('reading');
  const [results, setResults] = useState(new Map<number, string[]>());
  const [failures, setFailures] = useState(0);
  const [checked, setChecked] = useState(0);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const saved = new Map<number, string[]>();
    const failed = new Set<string>();
    const retried = new Set<string>();
    const scanned = new Set<number>();
    const lifetime = new AbortController();
    let active: AbortController | undefined;
    let current = 0;
    let checking = false;
    let consecutive = 0;
    let state: Mode = 'reading';
    try {
      if (localStorage.getItem(jobKey)) state = 'paused';
    } catch {
      /* cache still works */
    }
    setMode(state);
    setResults(new Map());
    setChecked(0);
    setFailures(0);
    setBusy(false);
    if (!available || !provider) return;
    const publish = (page: number, values: string[]) => {
      saved.set(page, values);
      setResults(new Map(saved));
    };
    const change = (next: Mode, retry = false) => {
      state = next;
      setMode(next);
      consecutive = 0;
      if (retry) {
        failed.clear();
        retried.clear();
        setFailures(0);
      }
      if (next === 'paused') active?.abort();
      try {
        if (next === 'reading') localStorage.removeItem(jobKey);
        else localStorage.setItem(jobKey, '1');
      } catch {
        /* private browsing */
      }
      pump();
    };
    const pump = () => {
      if (active || lifetime.signal.aborted || state === 'paused') return;
      const task = nextPdfTask(pages, saved, failed, current, state === 'running');
      if (!task && failed.size && state === 'running' && scanned.size === pages.size) {
        // Give transient failures one final pass. Persistent errors stay visible.
        for (const id of failed) {
          if (retried.has(id)) continue;
          retried.add(id);
          failed.delete(id);
        }
        setFailures(failed.size);
        if (nextPdfTask(pages, saved, failed, current, true)) pump();
        else change('paused');
        return;
      }
      if (!task || !scanned.has(task.page)) return;
      const { page, line, text } = task;
      active = new AbortController();
      const { signal } = active;
      setBusy(true);
      void translate([text], {
        pdf: {
          pageIndex: page,
          provider,
          signal,
          line,
          continuation: pageContext(source, pages.get(page)!, line, page, signal, pages),
        },
      })
        .then(([answer]) => {
          if (signal.aborted) return;
          if (!answer?.trim()) throw new Error('Empty PDF translation');
          const lines = [...(saved.get(page) ?? [])];
          lines[line] = answer;
          publish(page, lines);
          consecutive = 0;
        })
        .catch(() => {
          if (signal.aborted) return;
          failed.add(`${page}/${line}`);
          setFailures(failed.size);
          if (++consecutive >= 3 && state === 'running') change('paused');
        })
        .finally(() => {
          active = undefined;
          if (lifetime.signal.aborted) return;
          setBusy(false);
          pump();
        });
    };
    const check = async () => {
      if (checking) return;
      checking = true;
      const { signal } = lifetime;
      try {
        while (!signal.aborted) {
          const page = [current, current + 1, ...pages.keys()].find(
            (i) => pages.has(i) && !scanned.has(i),
          );
          if (page === undefined) return;
          const texts = pages.get(page)!;
          const values = texts.length
            ? await translate(texts, {
                pdf: {
                  pageIndex: page,
                  provider,
                  signal,
                  cacheOnly: true,
                  onMatchedPage: texts.some(
                    (t, i) => keepPdfOriginal(texts, i) || /(?:[.·．]\s*){3,}\d+\s*$/.test(t),
                  )
                    ? undefined
                    : (originals) => {
                        restorePdfRegions(texts, originals);
                        pages.set(page, originals);
                      },
                },
              }).catch(() => [])
            : [];
          if (signal.aborted) return;
          scanned.add(page);
          const lines = pages.get(page)!;
          const restored = lines.map((text, i) =>
            keepPdfOriginal(lines, i)
              ? text
              : values.length === lines.length
                ? (values[i] ?? '')
                : '',
          );
          if (restored.some(Boolean)) publish(page, restored);
          setChecked(scanned.size);
          pump();
        }
      } finally {
        checking = false;
      }
    };
    worker.current = {
      change,
      wake(i) {
        current = i;
        void check();
        pump();
      },
    };
    return () => {
      worker.current = null;
      lifetime.abort();
      active?.abort();
    };
  }, [available, provider, translate, jobKey, pages, source]);

  useEffect(() => {
    worker.current?.wake(index);
  }, [index, extracted, available, provider, translate, jobKey, pages, source]);

  let total = 0,
    translated = 0;
  for (const texts of pages.values()) total += texts.length;
  for (const lines of results.values()) translated += lines.filter(Boolean).length;
  return {
    available,
    results,
    total,
    translated,
    failures,
    mode,
    busy,
    checked,
    change: (next: Mode, retry = false) => worker.current?.change(next, retry),
  };
}
