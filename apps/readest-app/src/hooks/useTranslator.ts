import { reviewPdfAnswer, shortPdfTail } from '@/services/translators/pdfBudget';
import { useState, useCallback, useEffect, useMemo } from 'react';
import { useAuth } from '@/context/AuthContext';
import {
  ErrorCodes,
  getTranslator,
  getTranslators,
  isTranslatorAvailable,
  TranslatorName,
} from '@/services/translators';
import {
  getCacheKey,
  getFromCache,
  storeInCache,
  UseTranslatorOptions,
} from '@/services/translators';
import {
  flushBookTranslations,
  holdBookTranslations,
  openBookTranslations,
  releaseBookTranslations,
} from '@/services/translators/bookSync';
import { polish, preprocess } from '@/services/translators';
import { readPdfCache, matchPdfPage } from '@/services/translators/cache';
import { eventDispatcher } from '@/utils/event';
import { getLocale } from '@/utils/misc';
import { useEnv } from '@/context/EnvContext';
import {
  ensureCustomTranslatorsLoaded,
  useCustomTranslatorStore,
} from '@/store/customTranslatorStore';
import { isCustomTranslatorName } from '@/services/translators/custom';
import { isCustomTranslatorAllowed } from '@/utils/access';
import { useTranslation } from './useTranslation';

// A translation popup remounts for every lookup. Warn once per session.
let cacheWarningShown = false;

export function useTranslator({
  provider = 'deepl',
  sourceLang = 'AUTO',
  targetLang = 'EN',
  enablePolishing = true,
  enablePreprocessing = true,
  promptId,
  bookTitle,
  bookAuthor,
  bookHash,
}: UseTranslatorOptions = {}) {
  const _ = useTranslation();
  const { token } = useAuth();
  const { envConfig } = useEnv();
  const [loading, setLoading] = useState(false);
  const [selectedProvider, setSelectedProvider] = useState(provider);
  const [translator, setTransltor] = useState(() => getTranslator(provider));
  const customTranslators = useCustomTranslatorStore((s) => s.translators);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const translators = useMemo(() => getTranslators(), [customTranslators]);

  useEffect(() => {
    ensureCustomTranslatorsLoaded(envConfig);
  }, [envConfig]);

  useEffect(() => {
    setLoading(false);
  }, [provider, sourceLang, targetLang]);

  useEffect(() => {
    if (!bookHash) return;
    holdBookTranslations(bookHash);
    const flushWhenHidden = () => {
      if (document.visibilityState === 'hidden') void flushBookTranslations(bookHash);
    };
    document.addEventListener('visibilitychange', flushWhenHidden);
    return () => {
      document.removeEventListener('visibilitychange', flushWhenHidden);
      void releaseBookTranslations(bookHash);
    };
  }, [bookHash]);

  useEffect(() => {
    const hasPremium = isCustomTranslatorAllowed(token);
    const availableTranslators = translators.filter((t) =>
      isTranslatorAvailable(t, !!token, hasPremium),
    );
    const selectedTranslator =
      availableTranslators.find((t) => t.name === provider) || availableTranslators[0]!;
    const selectedProviderName = selectedTranslator.name as TranslatorName;
    setTransltor(selectedTranslator);
    setSelectedProvider(selectedProviderName);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [provider, translators, token]);

  const translate = useCallback(
    async (
      input: string[],
      options?: {
        source?: string;
        target?: string;
        useCache?: boolean;
        pdf?: {
          pageIndex: number;
          signal: AbortSignal;
          provider: string;
          cacheOnly?: boolean;
          line?: number;
          continuation?: () => Promise<{ before: string; after: string }>;
          onMatchedPage?: (texts: string[]) => void;
        };
      },
    ): Promise<string[]> => {
      const sourceLanguage = options?.source || sourceLang;
      const targetLanguage = options?.target || targetLang || getLocale();
      const useCache = options?.useCache ?? false;
      const pdf = options?.pdf;
      const context = { promptId, bookTitle, bookAuthor, ...(pdf && { pdfTranslation: true }) };
      const activeTranslator = translators.find((t) => t.name === selectedProvider);
      if (
        pdf &&
        (!activeTranslator?.supportsPdfTranslation ||
          selectedProvider !== pdf.provider ||
          !bookHash)
      ) {
        throw new Error('PDF translation requires the selected OpenAI-compatible translator');
      }
      const namespace =
        activeTranslator?.getCacheKey?.(sourceLanguage, targetLanguage, context) ??
        selectedProvider;
      // The existing persistent cache and book sync now index each PDF
      // paragraph by book, physical page, model, prompt, languages and text.
      const cacheProvider = pdf ? `${namespace}#pdf-v2/${bookHash}/${pdf.pageIndex}` : namespace;
      const textsToTranslate = enablePreprocessing ? preprocess(input) : input;

      if (textsToTranslate.length === 0 || textsToTranslate.every((t) => !t?.trim())) {
        return textsToTranslate;
      }

      const textsNeedingTranslation: string[] = [];
      const indicesNeedingTranslation: number[] = [];
      const book = bookHash
        ? openBookTranslations(await envConfig.getAppService(), bookHash)
        : undefined;
      // Only refresh old sentence continuations, keeping the book's other cache entries.
      const first =
        pdf &&
        pdf.pageIndex > 0 &&
        (pdf.cacheOnly || pdf.line === 0) &&
        /^[a-z]/.test(input[0] ?? '')
          ? input[0]
          : undefined;
      const cacheText = (text: string) =>
        first && text === first
          ? '[continuation-v5] ' + text
          : pdf && shortPdfTail(text)
            ? '[clause-v2] ' + text
            : text;
      const keyOf = (text: string) =>
        getCacheKey(cacheText(text), sourceLanguage, targetLanguage, cacheProvider);

      // Rebuild PDF progress from the actual saved paragraphs. A cache miss
      // must never start inference while a whole-book job is paused.
      if (pdf?.cacheOnly) {
        // One indexed read per physical page, not one IDB connection per paragraph.
        const cached = await readPdfCache(cacheProvider, sourceLanguage, targetLanguage).catch(
          () => undefined,
        );
        const values = await Promise.all(
          textsToTranslate.map(async (text) => {
            pdf.signal.throwIfAborted();
            return (
              (cached
                ? cached.get(cacheText(text))
                : await getFromCache(
                    cacheText(text),
                    sourceLanguage,
                    targetLanguage,
                    cacheProvider,
                  )) ||
              (await book?.get(keyOf(text))) ||
              ''
            );
          }),
        );
        if (!first && cached && pdf.onMatchedPage && values.some((v) => !v)) {
          const match = matchPdfPage(input, cached);
          pdf.signal.throwIfAborted();
          if (match && match.originals.length <= input.length) {
            pdf.onMatchedPage(match.originals);
            return match.values.map((v, i) => reviewPdfAnswer(match.originals[i]!, v));
          }
        }
        return values.map((v, i) => reviewPdfAnswer(textsToTranslate[i]!, v));
      }

      const cacheTranslation = async (text: string, translation: string) => {
        const saved = await storeInCache(
          cacheText(text),
          translation,
          sourceLanguage,
          targetLanguage,
          cacheProvider,
        );
        if (saved === false && !cacheWarningShown) {
          cacheWarningShown = true;
          eventDispatcher.dispatch('toast', {
            message: _('Could not save translations to the local cache.'),
            type: 'warning',
          });
        }
      };

      await Promise.all(
        textsToTranslate.map(async (text, index) => {
          if (!text?.trim()) return;

          const cachedTranslation = await getFromCache(
            cacheText(text),
            sourceLanguage,
            targetLanguage,
            cacheProvider,
          );
          if (cachedTranslation) {
            book?.add(keyOf(text), cachedTranslation);
            return;
          }
          // Translated on another device: kept in the cache like any other.
          const synced = await book?.get(keyOf(text));
          if (synced) {
            await cacheTranslation(text, synced);
            return;
          }

          textsNeedingTranslation.push(text);
          indicesNeedingTranslation.push(index);
        }),
      );

      if (textsNeedingTranslation.length === 0) {
        const results = await Promise.all(
          textsToTranslate.map((text) =>
            getFromCache(cacheText(text), sourceLanguage, targetLanguage, cacheProvider).then(
              (cached) => cached || text,
            ),
          ),
        );

        if (pdf) return results.map((v, i) => reviewPdfAnswer(textsToTranslate[i]!, v));
        return enablePolishing ? polish(results, targetLanguage) : results;
      }

      setLoading(true);

      try {
        if (!activeTranslator) {
          throw new Error(`No translator found for provider: ${selectedProvider}`);
        }
        const nearby = await pdf?.continuation?.();
        let previousTranslation: string | undefined;
        if (pdf && nearby?.before) {
          const prev = await readPdfCache(
            `${namespace}#pdf-v2/${bookHash}/${pdf.pageIndex - 1}`,
            sourceLanguage,
            targetLanguage,
          ).catch(() => undefined);
          const matches = Array.from(prev ?? []).filter(([source]) =>
            source.endsWith(nearby.before),
          );
          if (matches.length === 1)
            previousTranslation = matches[0]![1]
              .split(/[。！？]/)
              .at(-1)
              ?.trim()
              .slice(-60);
        }
        const translatedTexts = await activeTranslator.translate(
          textsNeedingTranslation,
          sourceLanguage,
          targetLanguage,
          token,
          useCache,
          pdf?.signal,
          nearby ? { ...context, pdfContext: { ...nearby, previousTranslation } } : context,
        );

        await Promise.all(
          textsNeedingTranslation.map(async (text, index) => {
            book?.add(keyOf(text), translatedTexts[index] || '');
            return cacheTranslation(text, translatedTexts[index] || '');
          }),
        );

        const results = [...textsToTranslate];
        indicesNeedingTranslation.forEach((originalIndex, translationIndex) => {
          results[originalIndex] = translatedTexts[translationIndex] || '';
        });

        await Promise.all(
          results.map(async (_, index) => {
            if (!indicesNeedingTranslation.includes(index)) {
              const originalText = textsToTranslate[index];
              if (!originalText?.trim()) return;

              const cachedTranslation = await getFromCache(
                cacheText(originalText),
                sourceLanguage,
                targetLanguage,
                cacheProvider,
              );

              if (cachedTranslation) {
                results[index] = cachedTranslation;
              }
            }
          }),
        );

        setLoading(false);
        if (pdf) return results.map((v, i) => reviewPdfAnswer(textsToTranslate[i]!, v));
        return enablePolishing ? polish(results, targetLanguage) : results;
      } catch (err) {
        if (!pdf && err instanceof Error && err.message.includes(ErrorCodes.DAILY_QUOTA_EXCEEDED)) {
          eventDispatcher.dispatch('toast', {
            timeout: 5000,
            message: _(
              'Daily translation quota reached. Upgrade your plan to continue using AI translations.',
            ),
            type: 'error',
          });
          setSelectedProvider('azure');
        }
        if (
          err instanceof Error &&
          err.message === ErrorCodes.UNAUTHORIZED &&
          isCustomTranslatorName(selectedProvider)
        ) {
          eventDispatcher.dispatch('toast', {
            timeout: 5000,
            message: _('Check the API key for {{name}}', { name: activeTranslator?.label }),
            type: 'error',
          });
        }
        setLoading(false);
        throw err instanceof Error ? err : new Error(String(err));
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [
      selectedProvider,
      sourceLang,
      targetLang,
      translators,
      token,
      promptId,
      bookTitle,
      bookAuthor,
      bookHash,
      enablePreprocessing,
      enablePolishing,
      envConfig,
    ],
  );

  return {
    translate,
    translator,
    translators,
    loading,
  };
}
