import { useCallback, useRef, useState } from 'react';
import type { EnhanceMode, ImagePrintSettings, ImageQueueItem, InspectedImage, NormalizedRect } from '../types';
import { makeClientId } from '../utils/format';

export interface BulkEnhanceProgress {
  active: boolean;
  done: number;
  total: number;
  label: string;
}

const DEFAULT_BTW_THRESHOLD = 70;

const MODE_LABELS: Record<EnhanceMode, string> = {
  original: 'Original',
  auto_enhance: 'Auto Enhance',
  magic_color: 'Magic Color',
  grayscale: 'Grayscale',
  bw: 'Black & White',
  black_to_white: 'Black to White',
};

export function useImageQueue(defaultPrinterName: () => string, defaultPaperSize = 'A4') {
  const [items, setItems] = useState<ImageQueueItem[]>([]);
  const [settings, setSettings] = useState<ImagePrintSettings>({
    printSides: 'single',
    duplexBinding: 'long_edge',
    printerName: '',
    paperSize: defaultPaperSize,
    orientation: 'auto',
    fitMode: 'contain',
    copies: 1,
  });
  const [uploadProgress, setUploadProgress] = useState<{ active: boolean; done: number; total: number; label: string }>({
    active: false,
    done: 0,
    total: 0,
    label: '',
  });
  const [enhanceProgress, setEnhanceProgress] = useState<BulkEnhanceProgress>({
    active: false,
    done: 0,
    total: 0,
    label: '',
  });

  const itemsRef = useRef<ImageQueueItem[]>([]);
  itemsRef.current = items;
  const seqRef = useRef<Map<string, number>>(new Map());

  const processSinglePreview = useCallback(
    async (
      id: string,
      filePath: string,
      mode: EnhanceMode,
      cropRect?: NormalizedRect | null,
      blackToWhiteThreshold?: number
    ) => {
      const token = (seqRef.current.get(id) ?? 0) + 1;
      seqRef.current.set(id, token);
      const hasCrop =
        Boolean(cropRect) &&
        !(cropRect!.x <= 0.002 && cropRect!.y <= 0.002 && cropRect!.w >= 0.996 && cropRect!.h >= 0.996);
      const threshold = Math.max(5, Math.min(230, Math.round(blackToWhiteThreshold ?? DEFAULT_BTW_THRESHOLD)));

      if (mode === 'original' && !hasCrop) {
        setItems((prev) =>
          prev.map((it) =>
            it.id === id
              ? {
                  ...it,
                  enhanceMode: 'original',
                  cropRect: null,
                  thumbnailDataUrl: it.originalThumbnailDataUrl,
                  enhancing: false,
                }
              : it
          )
        );
        return;
      }

      setItems((prev) =>
        prev.map((it) =>
          it.id === id
            ? {
                ...it,
                enhanceMode: mode,
                blackToWhiteThreshold: threshold,
                cropRect: hasCrop ? cropRect! : null,
                enhancing: true,
              }
            : it
        )
      );

      try {
        const res = await window.epoint.enhanceImagePreview(
          filePath,
          mode,
          440,
          hasCrop ? cropRect : null,
          mode === 'black_to_white' ? threshold : undefined
        );
        if (seqRef.current.get(id) !== token) return;
        setItems((prev) =>
          prev.map((it) =>
            it.id === id
              ? {
                  ...it,
                  enhanceMode: mode,
                  blackToWhiteThreshold: threshold,
                  cropRect: hasCrop ? cropRect! : null,
                  thumbnailDataUrl: res.thumbnailDataUrl,
                  enhancing: false,
                }
              : it
          )
        );
      } catch {
        if (seqRef.current.get(id) !== token) return;
        setItems((prev) =>
          prev.map((it) =>
            it.id === id ? { ...it, enhancing: false } : it
          )
        );
      }
    },
    []
  );

  const appendInspected = useCallback(
    (inspected: InspectedImage[]): { added: ImageQueueItem[]; rejected: InspectedImage[] } => {
      const added: ImageQueueItem[] = [];
      const rejected: InspectedImage[] = [];

      for (const img of inspected) {
        if (img.error || img.width <= 0 || img.height <= 0) {
          rejected.push(img);
          continue;
        }
        added.push({
          id: makeClientId(),
          path: img.path,
          fileName: img.fileName,
          fileSize: img.fileSize,
          width: img.width,
          height: img.height,
          format: img.format,
          detectedOrientation: img.detectedOrientation,
          hasAlpha: Boolean(img.hasAlpha),
          thumbnailDataUrl: img.thumbnailDataUrl,
          originalThumbnailDataUrl: img.thumbnailDataUrl,
          enhanceMode: 'original',
          enhancing: false,
        });
      }

      if (added.length > 0) {
        setItems((prev) => [...prev, ...added]);
        setSettings((prev) =>
          prev.printerName ? prev : { ...prev, printerName: defaultPrinterName() }
        );
      }

      return { added, rejected };
    },
    [defaultPrinterName]
  );

  const addFromPaths = useCallback(
    async (filePaths: string[]) => {
      if (filePaths.length === 0) return { added: [], rejected: [] };
      setUploadProgress({
        active: true,
        done: 0,
        total: filePaths.length,
        label: `Loading ${filePaths.length} image(s)...`,
      });
      try {
        const inspected: InspectedImage[] = [];
        for (let i = 0; i < filePaths.length; i++) {
          const [single] = await window.epoint.inspectImages([filePaths[i]]);
          if (single) inspected.push(single);
          setUploadProgress({
            active: true,
            done: i + 1,
            total: filePaths.length,
            label: `Loaded ${i + 1} of ${filePaths.length} image(s)...`,
          });
        }
        return appendInspected(inspected);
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
      const inspected = await window.epoint.pickImages();
      if (inspected.length === 0) return { added: [], rejected: [] };
      setUploadProgress({
        active: true,
        done: inspected.length,
        total: inspected.length,
        label: `Loaded ${inspected.length} image(s)`,
      });
      return appendInspected(inspected);
    } finally {
      window.setTimeout(() => {
        setUploadProgress({ active: false, done: 0, total: 0, label: '' });
      }, 400);
    }
  }, [appendInspected]);

  // Strictly updates ONLY the matching image's enhancement mode (preserving any crop & threshold, computed from ORIGINAL)
  const setItemEnhanceMode = useCallback(
    (id: string, mode: EnhanceMode) => {
      const target = itemsRef.current.find((it) => it.id === id);
      if (!target) return;
      void processSinglePreview(id, target.path, mode, target.cropRect ?? null, target.blackToWhiteThreshold);
    },
    [processSinglePreview]
  );

  // Strictly updates ONLY the matching image's Black to White darkness threshold
  const setItemThreshold = useCallback(
    (id: string, threshold: number) => {
      const target = itemsRef.current.find((it) => it.id === id);
      if (!target) return;
      const clamped = Math.max(5, Math.min(230, Math.round(threshold)));
      if (target.enhanceMode === 'black_to_white') {
        void processSinglePreview(id, target.path, 'black_to_white', target.cropRect ?? null, clamped);
      } else {
        setItems((prev) =>
          prev.map((it) => (it.id === id ? { ...it, blackToWhiteThreshold: clamped } : it))
        );
      }
    },
    [processSinglePreview]
  );

  // Strictly updates ONLY the matching image's crop rect (preserving enhancement mode & threshold, computed from ORIGINAL)
  const setItemCropRect = useCallback(
    (id: string, cropRect: NormalizedRect | null) => {
      const target = itemsRef.current.find((it) => it.id === id);
      if (!target) return;
      void processSinglePreview(id, target.path, target.enhanceMode, cropRect, target.blackToWhiteThreshold);
    },
    [processSinglePreview]
  );

  const applyEnhanceModeToAll = useCallback(
    async (mode: EnhanceMode) => {
      const snapshot = itemsRef.current;
      if (snapshot.length === 0) return;

      if (mode === 'original') {
        for (const it of snapshot) {
          if (it.cropRect) {
            void processSinglePreview(it.id, it.path, 'original', it.cropRect);
          } else {
            seqRef.current.set(it.id, (seqRef.current.get(it.id) ?? 0) + 1);
          }
        }
        setItems((prev) =>
          prev.map((it) =>
            it.cropRect
              ? { ...it, enhanceMode: 'original' }
              : {
                  ...it,
                  enhanceMode: 'original',
                  thumbnailDataUrl: it.originalThumbnailDataUrl,
                  enhancing: false,
                }
          )
        );
        return;
      }

      setEnhanceProgress({
        active: true,
        done: 0,
        total: snapshot.length,
        label: `Applying ${MODE_LABELS[mode]} (0/${snapshot.length})...`,
      });

      // Mark all queued items enhancing upfront for clear visual feedback
      setItems((prev) =>
        prev.map((it) => ({ ...it, enhanceMode: mode, enhancing: true }))
      );

      // Process sequentially to keep UI silky-smooth even on large 10-photo batches
      try {
        for (let i = 0; i < snapshot.length; i++) {
          const it = snapshot[i];
          await processSinglePreview(it.id, it.path, mode, it.cropRect ?? null, it.blackToWhiteThreshold);
          setEnhanceProgress({
            active: true,
            done: i + 1,
            total: snapshot.length,
            label: `Applying ${MODE_LABELS[mode]} (${i + 1}/${snapshot.length})...`,
          });
        }
      } finally {
        window.setTimeout(() => {
          setEnhanceProgress({ active: false, done: 0, total: 0, label: '' });
        }, 450);
      }
    },
    [processSinglePreview]
  );

  const resetAllToOriginal = useCallback(() => {
    void applyEnhanceModeToAll('original');
  }, [applyEnhanceModeToAll]);

  const updateSettings = useCallback((patch: Partial<ImagePrintSettings>) => {
    setSettings((prev) => ({ ...prev, ...patch }));
  }, []);

  const removeItem = useCallback((id: string) => {
    seqRef.current.delete(id);
    setItems((prev) => prev.filter((it) => it.id !== id));
  }, []);

  const clearAll = useCallback(() => {
    seqRef.current.clear();
    setEnhanceProgress({ active: false, done: 0, total: 0, label: '' });
    setItems([]);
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
    settings,
    uploadProgress,
    enhanceProgress,
    addFromPaths,
    addFromPicker,
    updateSettings,
    setItemEnhanceMode,
    setItemThreshold,
    setItemCropRect,
    applyEnhanceModeToAll,
    resetAllToOriginal,
    removeItem,
    clearAll,
    reorder,
    moveItem,
  };
}
