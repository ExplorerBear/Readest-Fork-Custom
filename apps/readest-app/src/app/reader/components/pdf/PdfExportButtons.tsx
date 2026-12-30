import { useState } from 'react';
import { useEnv } from '@/context/EnvContext';
import { useBookDataStore } from '@/store/bookDataStore';
import { makeSafeFilename } from '@/utils/misc';
import type { BilingualBook, BilingualFormat } from '@/services/pdfBilingualExport';

export default function PdfExportButtons({
  bookKey,
  thumbnail,
  ...snapshot
}: Omit<BilingualBook, 'title' | 'author'> & {
  bookKey: string;
  thumbnail?: (index: number) => Promise<Blob | null>;
}) {
  const { appService } = useEnv();
  const book = useBookDataStore((s) => s.getBookData(bookKey)?.book);
  const [saving, setSaving] = useState<BilingualFormat>();
  const [message, setMessage] = useState('');
  const save = async (format: BilingualFormat) => {
    if (!appService || saving) return;
    setSaving(format);
    setMessage('');
    try {
      const { renderBilingualBook, saveAndroidPdfExport, bilingualMetadata } = await import(
        '@/services/pdfBilingualExport'
      );
      const { title, author } = bilingualMetadata(snapshot.pages.get(0), book?.title, book?.author);
      const { renderPdfRegions } = await import('@/utils/pdfPictures');
      const data = await renderBilingualBook(
        { ...snapshot, title, author },
        format,
        (index, lines) =>
          thumbnail ? renderPdfRegions(lines, () => thumbnail(index)) : Promise.resolve([]),
        (n) => setMessage('生成页面 ' + n + ' / ' + snapshot.count),
      );
      const filename = makeSafeFilename(title) + '.' + format;
      setMessage('选择保存位置');
      const ok = appService.isAndroidApp
        ? await saveAndroidPdfExport(filename, data, format, (n) => setMessage('写入 ' + n + '%'))
        : await appService.saveFile(filename, await data.arrayBuffer(), { mimeType: data.type });
      setMessage(ok ? format.toUpperCase() + ' 已导出' : '未保存文件');
    } catch (error) {
      console.error('Failed to export PDF translations', error);
      setMessage('导出失败，请检查译文和保存位置');
    } finally {
      setSaving(undefined);
    }
  };
  return (
    <>
      {(['epub', 'html'] as const).map((format) => (
        <button
          key={format}
          className='btn btn-sm'
          disabled={!!saving}
          onClick={() => void save(format)}
        >
          {saving === format ? '生成中…' : '导出 ' + format.toUpperCase()}
        </button>
      ))}
      {message && (
        <span role='status' className='text-xs'>
          {message}
        </span>
      )}
    </>
  );
}
