import { useCallback, useRef, useState } from 'react';
import type { InspectedDocument, PdfQueueItem, PrintSides } from '../types';
import { makeClientId } from '../utils/format';
import { evictPdfDocument, renderPdfThumbnails } from '../utils/pdfPreview';

export interface PdfGlobalDefaults {
  printerName: string;
  printSides: PrintSides;
  copies: number;
  paperSize: string;
}

function copiesToPreset(copies: number): PdfQueueItem['copiesPreset'] {
  if (copies === 1) return '1';
  if (copies === 2) return '2';
  if (copies === 3) return '3';
  return 'custom';
}

function cleanupItemResources(item: PdfQueueItem): void {
  if (item.printablePath) evictPdfDocument(item.printablePath);
  if (item.tempDir) void window.epoint.cleanupTempDir(item.tempDir);
}

export function usePdfQueue(defaultPrinterName: () => string) {
  const [items, setItems] = useState<PdfQueueItem[]>([]);
  const [globalDefaults, setGlobalDefaults] = useState<PdfGlobalDefaults>({
    printerName: '',
    printSides: 'single',
    copies: 1,
    paperSize: 'A4',
  });
  const globalDefaultsRef = useRef<PdfGlobalDefaults>(globalDefaults);
  globalDefaultsRef.current = globalDefaults;

  const [uploadProgress, setUploadProgress] = useState<{ active: boolean; done: number; total: number; label: string }>({
    active: false,
    done: 0,
    total: 0,
    label: '',
  });

  const appendInspected = useCallback(
    (inspected: InspectedDocument[]): { added: PdfQueueItem[]; failed: InspectedDocument[] } => {
      const added: PdfQueueItem[] = [];
      const failed: InspectedDocument[] = [];
      const g = globalDefaultsRef.current;
      const initialPrinter = g.printerName || defaultPrinterName();
      const initialCopies = Math.max(1, Math.min(999, Math.round(g.copies || 1)));
      const initialPreset = copiesToPreset(initialCopies);
      const initialPaperSize = g.paperSize || 'A4';

      for (const doc of inspected) {
        const hasError = Boolean(doc.error) || !doc.printablePath || doc.pageCount <= 0;
        if (hasError) failed.push(doc);

        added.push({
          id: makeClientId(),
          path: doc.path,
          printablePath: doc.printablePath || '',
          tempDir: doc.tempDir ?? null,
          fileName: doc.fileName,
          fileSize: doc.fileSize,
          formatLabel: doc.formatLabel,
          category: doc.category,
          converterUsed: doc.converterUsed,
          conversionStatus: hasError ? 'error' : 'ready',
          conversionError: doc.error,
          conversionMissingEngine: doc.conversionMissingEngine,
          pageCount: hasError ? 0 : doc.pageCount,
          isEncrypted: doc.isEncrypted,
          selected: !hasError && !doc.isEncrypted,
          copies: initialCopies,
          copiesPreset: initialPreset,
          printSides: g.printSides,
          duplexBinding: 'long_edge',
          printerName: initialPrinter,
          pageMode: 'all',
          pageRange: '',
          paperSize: initialPaperSize,
          orientation: 'auto',
          thumbnails: [],
          thumbStatus: hasError || doc.isEncrypted ? 'error' : 'loading',
        });
      }

      if (added.length > 0) {
        setItems((prev) => [...prev, ...added]);

        // Render PDF.js thumbnails asynchronously from printablePath (converted PDF for Office/TXT/Images)
        void (async () => {
          for (const entry of added) {
            if (entry.conversionStatus !== 'ready' || entry.isEncrypted || !entry.printablePath) continue;
            try {
              const res = await renderPdfThumbnails(entry.printablePath, 4, 150);
              setItems((prev) =>
                prev.map((it) =>
                  it.id === entry.id
                    ? {
                        ...it,
                        pageCount: it.pageCount > 0 ? it.pageCount : res.pageCount,
                        thumbnails: res.thumbnails,
                        thumbStatus: 'ready',
                      }
                    : it
                )
              );
            } catch {
              setItems((prev) =>
                prev.map((it) =>
                  it.id === entry.id ? { ...it, thumbStatus: 'error' } : it
                )
              );
            }
          }
        })();
      }

      return { added, failed };
    },
    [defaultPrinterName]
  );

  const addFromPaths = useCallback(
    async (filePaths: string[]) => {
      if (filePaths.length === 0) return { added: [], rejected: [] as Array<{ fileName: string; error?: string }> };
      setUploadProgress({
        active: true,
        done: 0,
        total: filePaths.length,
        label: `Preparing ${filePaths.length} document(s)...`,
      });
      try {
        const inspected: InspectedDocument[] = [];
        const paper = globalDefaultsRef.current.paperSize || 'A4';
        for (let i = 0; i < filePaths.length; i++) {
          const name = filePaths[i].split(/[\\/]/).pop() || 'document';
          setUploadProgress({
            active: true,
            done: i,
            total: filePaths.length,
            label: `Converting / reading ${name} (${i + 1}/${filePaths.length})...`,
          });
          const [single] = await window.epoint.inspectDocuments([filePaths[i]], paper);
          if (single) inspected.push(single);
          setUploadProgress({
            active: true,
            done: i + 1,
            total: filePaths.length,
            label: `Loaded ${i + 1} of ${filePaths.length} document(s)`,
          });
        }
        const { added, failed } = appendInspected(inspected);
        return {
          added,
          rejected: failed.map((f) => ({ fileName: f.fileName, error: f.error })),
        };
      } finally {
        window.setTimeout(() => {
          setUploadProgress({ active: false, done: 0, total: 0, label: '' });
        }, 400);
      }
    },
    [appendInspected]
  );

  const addFromPicker = useCallback(async () => {
    setUploadProgress({ active: true, done: 0, total: 1, label: 'Opening Windows file picker...' });
    try {
      const paper = globalDefaultsRef.current.paperSize || 'A4';
      const inspected = await window.epoint.pickDocuments(paper);
      if (inspected.length === 0) return { added: [], rejected: [] as Array<{ fileName: string; error?: string }> };
      setUploadProgress({
        active: true,
        done: inspected.length,
        total: inspected.length,
        label: `Loaded ${inspected.length} document(s)`,
      });
      const { added, failed } = appendInspected(inspected);
      return {
        added,
        rejected: failed.map((f) => ({ fileName: f.fileName, error: f.error })),
      };
    } finally {
      window.setTimeout(() => {
        setUploadProgress({ active: false, done: 0, total: 0, label: '' });
      }, 400);
    }
  }, [appendInspected]);

  const updateItem = useCallback((id: string, patch: Partial<PdfQueueItem>) => {
    setItems((prev) => prev.map((it) => (it.id === id ? { ...it, ...patch } : it)));
  }, []);

  const applySettingsToAll = useCallback((next: PdfGlobalDefaults): number => {
    const safeCopies = Math.max(1, Math.min(999, Math.round(next.copies || 1)));
    const preset = copiesToPreset(safeCopies);
    const normalized: PdfGlobalDefaults = {
      printerName: next.printerName,
      printSides: next.printSides === 'duplex' ? 'duplex' : 'single',
      copies: safeCopies,
      paperSize: next.paperSize || 'A4',
    };
    globalDefaultsRef.current = normalized;
    setGlobalDefaults(normalized);

    let updatedCount = 0;
    setItems((prev) => {
      updatedCount = prev.length;
      return prev.map((it) => ({
        ...it,
        printerName: normalized.printerName || it.printerName,
        printSides: normalized.printSides,
        copies: normalized.copies,
        copiesPreset: preset,
        paperSize: normalized.paperSize,
      }));
    });
    return updatedCount;
  }, []);

  const removeItem = useCallback((id: string) => {
    setItems((prev) => {
      const target = prev.find((it) => it.id === id);
      if (target) cleanupItemResources(target);
      return prev.filter((it) => it.id !== id);
    });
  }, []);

  const removeSelected = useCallback(() => {
    setItems((prev) => {
      for (const it of prev) {
        if (it.selected) cleanupItemResources(it);
      }
      return prev.filter((it) => !it.selected);
    });
  }, []);

  const clearAll = useCallback(() => {
    setItems((prev) => {
      for (const it of prev) cleanupItemResources(it);
      return [];
    });
  }, []);

  const setAllSelected = useCallback((selected: boolean) => {
    setItems((prev) =>
      prev.map((it) => ({
        ...it,
        selected: selected && it.conversionStatus === 'ready' && !it.isEncrypted,
      }))
    );
  }, []);

  const reorder = useCallback((fromIndex: number, toIndex: number) => {
    setItems((prev) => {
      if (fromIndex === toIndex || fromIndex < 0 || toIndex < 0 || fromIndex >= prev.length || toIndex >= prev.length) {
        return prev;
      }
      const next = prev.slice();
      const [moved] = next.splice(fromIndex, 1);
      next.splice(toIndex, 0, moved);
      return next;
    });
  }, []);

  const moveItem = useCallback((id: string, direction: 'up' | 'down') => {
    setItems((prev) => {
      const idx = prev.findIndex((it) => it.id === id);
      if (idx === -1) return prev;
      const target = direction === 'up' ? idx - 1 : idx + 1;
      if (target < 0 || target >= prev.length) return prev;
      const next = prev.slice();
      const [moved] = next.splice(idx, 1);
      next.splice(target, 0, moved);
      return next;
    });
  }, []);

  return {
    items,
    globalDefaults,
    uploadProgress,
    addFromPaths,
    addFromPicker,
    updateItem,
    applySettingsToAll,
    removeItem,
    removeSelected,
    clearAll,
    setAllSelected,
    reorder,
    moveItem,
  };
}
