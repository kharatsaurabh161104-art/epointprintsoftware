import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Camera,
  ChevronLeft,
  ChevronRight,
  Crop,
  Download,
  FileDown,
  FlipHorizontal2,
  FlipVertical2,
  History,
  IdCard,
  ImageDown,
  Info,
  Moon,
  Printer,
  RotateCcw,
  RotateCw,
  Sun,
  Trash2,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import type {
  AppSettings,
  PanItemType,
  PassportBgColor,
  PassportEditParams,
  PassportHistoryRecord,
  PassportPaperSize,
  PassportPhotoItem,
  PassportSizeKey,
  PassportTheme,
  PrinterInfo,
} from '../types';
import {
  buildPassportLayout,
  createDefaultEditParams,
  hasAnyEdit,
  PAN_SIZE_SPECS,
  PASSPORT_PAPER_SPECS,
  PASSPORT_SIZE_SPECS,
  resolveQuantityForSize,
} from '../utils/passportLayout';
import {
  addPassportHistoryEntry,
  clearPassportHistory,
  deletePassportHistoryEntry,
  loadPassportHistory,
  loadPassportTheme,
  savePassportTheme,
} from '../utils/passportHistory';
import { loadHtmlImageCached, renderEditedPhotoCanvas } from '../utils/passportCanvas';
import { formatBytes, makeClientId } from '../utils/format';
import { DropZone } from '../components/DropZone';
import { ConfirmModal } from '../components/ConfirmModal';
import { PassportCropModal } from '../components/PassportCropModal';
import { PassportPrintPreviewModal } from '../components/PassportPrintPreviewModal';
import { PassportHistoryPanel } from '../components/PassportHistoryPanel';
import '../styles/passport.css';
import type { ToastType } from '../hooks/useToast';

interface PassportPhotoPrintingPageProps {
  logoDataUrl: string | null;
  printers: PrinterInfo[];
  appSettings: AppSettings;
  onPhotoCountChange?: (count: number) => void;
  onNotify: (type: ToastType, title: string, message?: string) => void;
  onGoToQueue: () => void;
}

type EditorMode = 'passport' | 'pancard';
type PreviewTab = 'single' | 'sheet';

export const PassportPhotoPrintingPage: React.FC<PassportPhotoPrintingPageProps> = ({
  logoDataUrl,
  printers,
  appSettings,
  onPhotoCountChange,
  onNotify,
  onGoToQueue,
}) => {
  const [theme, setTheme] = useState<PassportTheme>(() => loadPassportTheme());
  const [mode, setMode] = useState<EditorMode>('passport');
  const [sizeKey, setSizeKey] = useState<PassportSizeKey>('30x37');
  const [paperSize, setPaperSize] = useState<PassportPaperSize>('A4');
  const [panType, setPanType] = useState<PanItemType>('photo');

  const [photos, setPhotos] = useState<PassportPhotoItem[]>([]);
  const [activePhotoId, setActivePhotoId] = useState<string | null>(null);
  const [uploadProgress, setUploadProgress] = useState({ active: false, done: 0, total: 0, label: '' });

  const [previewTab, setPreviewTab] = useState<PreviewTab>('single');
  const [sheetPreviewPage, setSheetPreviewPage] = useState(0);

  const [printerName, setPrinterName] = useState('');
  const [sheetCopies, setSheetCopies] = useState(1);

  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [cropOpen, setCropOpen] = useState(false);
  const [printPreviewOpen, setPrintPreviewOpen] = useState(false);
  const [infoOpen, setInfoOpen] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [confirmClearOpen, setConfirmClearOpen] = useState(false);
  const [dupModalMsg, setDupModalMsg] = useState<string | null>(null);
  const [history, setHistory] = useState<PassportHistoryRecord[]>(() => loadPassportHistory());

  const liveCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const sheetCanvasRef = useRef<HTMLCanvasElement | null>(null);

  // Assign default printer once available
  useEffect(() => {
    if (!printerName && printers.length > 0) {
      const preferred = appSettings.defaultImagePrinter;
      const found = preferred ? printers.find((p) => p.name === preferred) : null;
      const ready = printers.find((p) => !p.isOffline && !p.isInError && !p.isVirtual);
      const def = printers.find((p) => p.isDefault && !p.isOffline && !p.isInError);
      setPrinterName((found ?? def ?? ready ?? printers[0]).name);
    }
  }, [printers, printerName, appSettings.defaultImagePrinter]);

  // Keep sidebar badge count in sync
  useEffect(() => {
    onPhotoCountChange?.(photos.length);
  }, [photos.length, onPhotoCountChange]);

  const activePhoto = useMemo(
    () => photos.find((p) => p.id === activePhotoId) ?? photos[0] ?? null,
    [photos, activePhotoId]
  );

  const activeTarget = useMemo(() => {
    if (mode === 'pancard') {
      const spec = PAN_SIZE_SPECS[panType];
      return { widthMm: spec.widthMm, heightMm: spec.heightMm, label: spec.label };
    }
    const spec = PASSPORT_SIZE_SPECS[sizeKey];
    return { widthMm: spec.widthMm, heightMm: spec.heightMm, label: spec.label };
  }, [mode, sizeKey, panType]);

  const layoutPlan = useMemo(() => {
    if (mode !== 'passport' || photos.length === 0) return null;
    try {
      return buildPassportLayout(
        sizeKey,
        paperSize,
        photos.map((p) => ({
          id: p.id,
          filePath: p.filePath,
          fileName: p.fileName,
          quantity: p.quantity,
          edit: p.edit,
        }))
      );
    } catch {
      return null;
    }
  }, [mode, sizeKey, paperSize, photos]);

  // Clamp sheet preview page index when layout changes
  useEffect(() => {
    if (!layoutPlan) {
      setSheetPreviewPage(0);
    } else if (sheetPreviewPage >= layoutPlan.pageCount) {
      setSheetPreviewPage(Math.max(0, layoutPlan.pageCount - 1));
    }
  }, [layoutPlan?.pageCount, sheetPreviewPage]);

  const toggleTheme = () => {
    const next: PassportTheme = theme === 'light' ? 'dark' : 'light';
    setTheme(next);
    savePassportTheme(next);
  };

  const recordHistory = useCallback(
    (entry: Omit<PassportHistoryRecord, 'id' | 'dateTime'>) => {
      setHistory(addPassportHistoryEntry(entry));
    },
    []
  );

  /* ────── Upload Handling (Non-destructive from original paths) ────── */
  const ingestPaths = useCallback(
    async (paths: string[]) => {
      if (paths.length === 0) return;
      setUploadProgress({ active: true, done: 0, total: paths.length, label: 'Loading photographs...' });
      const added: PassportPhotoItem[] = [];
      const rejected: Array<{ fileName: string; error?: string }> = [];

      try {
        const inspected = await window.epoint.inspectImages(paths);
        for (let i = 0; i < inspected.length; i++) {
          const info = inspected[i];
          setUploadProgress({
            active: true,
            done: i + 1,
            total: inspected.length,
            label: `Preparing ${info.fileName}...`,
          });

          if (info.error) {
            rejected.push({ fileName: info.fileName, error: info.error });
            continue;
          }

          let previewDataUrl = info.thumbnailDataUrl;
          let hasAlpha = Boolean(info.hasAlpha);
          try {
            const loaded = await window.epoint.loadPassportPreviewImage(info.path, 1600);
            previewDataUrl = loaded.dataUrl;
            hasAlpha = loaded.hasAlpha;
          } catch {
            // fallback to inspected thumbnail if preview generation hits an unexpected warning
          }

          added.push({
            id: makeClientId(),
            filePath: info.path,
            fileName: info.fileName,
            fileSize: info.fileSize,
            width: info.width,
            height: info.height,
            format: info.format,
            hasAlpha,
            thumbnailDataUrl: info.thumbnailDataUrl,
            previewDataUrl,
            quantity: PASSPORT_SIZE_SPECS[sizeKey].quantities[0],
            edit: createDefaultEditParams(),
          });
        }
      } finally {
        setUploadProgress({ active: false, done: 0, total: 0, label: '' });
      }

      if (added.length > 0) {
        setPhotos((prev) => [...prev, ...added]);
        setActivePhotoId((prevId) => prevId ?? added[0].id);
        onNotify(
          'success',
          `Added ${added.length} photo${added.length === 1 ? '' : 's'}`,
          'Selection order preserved. Original files remain untouched.'
        );
      }
      if (rejected.length > 0) {
        onNotify(
          'error',
          `${rejected.length} file${rejected.length === 1 ? '' : 's'} skipped`,
          rejected[0].error || 'Only JPG, JPEG, and PNG images are supported.'
        );
      }
    },
    [sizeKey, onNotify]
  );

  const handlePicker = async () => {
    const picked = await window.epoint.pickImages();
    if (picked.length === 0) return;
    await ingestPaths(picked.filter((p) => !p.error).map((p) => p.path));
    const failed = picked.filter((p) => p.error);
    if (failed.length > 0) {
      onNotify('error', `${failed.length} invalid image(s)`, failed[0].error);
    }
  };

  const handleDropFiles = async (paths: string[], rejectedNames: string[]) => {
    if (rejectedNames.length > 0) {
      onNotify(
        'warning',
        'Unsupported files skipped',
        `Only JPG, JPEG, and PNG images are supported. Skipped ${rejectedNames.length} file(s).`
      );
    }
    await ingestPaths(paths);
  };

  const handleRemovePhoto = (id: string) => {
    setPhotos((prev) => {
      const next = prev.filter((p) => p.id !== id);
      if (activePhotoId === id) {
        setActivePhotoId(next[0]?.id ?? null);
      }
      return next;
    });
  };

  const handleClearAll = () => {
    setConfirmClearOpen(false);
    setPhotos([]);
    setActivePhotoId(null);
    setPreviewTab('single');
    onNotify('info', 'Photos cleared', 'Original files on disk were not modified.');
  };

  /* ────── Size Change with Safe Quantity Remapping ────── */
  const handleSizeChange = (nextSize: PassportSizeKey) => {
    setSizeKey(nextSize);
    let adjustedCount = 0;
    setPhotos((prev) =>
      prev.map((p) => {
        const mappedQty = resolveQuantityForSize(p.quantity, nextSize);
        if (mappedQty !== p.quantity) adjustedCount++;
        return {
          ...p,
          quantity: mappedQty,
          // Clear custom crop when aspect ratio changes so image never stretches
          edit: p.edit.hasCustomCrop ? { ...p.edit, hasCustomCrop: false } : p.edit,
        };
      })
    );
    if (adjustedCount > 0) {
      onNotify(
        'info',
        'Quantities updated for new size',
        `${adjustedCount} photo(s) adjusted safely to match ${PASSPORT_SIZE_SPECS[nextSize].label} options.`
      );
    }
  };

  const handleQuantityChange = (id: string, qty: number) => {
    setPhotos((prev) => prev.map((p) => (p.id === id ? { ...p, quantity: qty } : p)));
  };

  /* ────── Non-destructive Edit Helpers ────── */
  const patchActiveEdit = useCallback(
    (updater: (prev: PassportEditParams) => PassportEditParams) => {
      if (!activePhoto) return;
      const targetId = activePhoto.id;
      setPhotos((prev) =>
        prev.map((p) => (p.id === targetId ? { ...p, edit: updater(p.edit) } : p))
      );
    },
    [activePhoto]
  );

  const handleRotate = () => {
    patchActiveEdit((e) => ({
      ...e,
      rotation: (e.rotation + 90) % 360,
      hasCustomCrop: false,
    }));
  };

  const handleFlipH = () => {
    patchActiveEdit((e) => ({ ...e, flipH: !e.flipH, hasCustomCrop: false }));
  };

  const handleFlipV = () => {
    patchActiveEdit((e) => ({ ...e, flipV: !e.flipV, hasCustomCrop: false }));
  };

  const handleZoom = (delta: number) => {
    patchActiveEdit((e) => ({
      ...e,
      zoom: Math.max(1, Math.min(4, Number((e.zoom + delta).toFixed(2)))),
      hasCustomCrop: false,
    }));
  };

  const handleResetCrop = () => {
    patchActiveEdit((e) => ({
      ...e,
      cropX: 0,
      cropY: 0,
      cropW: 1,
      cropH: 1,
      hasCustomCrop: false,
      rotation: 0,
      flipH: false,
      flipV: false,
      zoom: 1,
    }));
  };

  const handleBrightness = (delta: number) => {
    patchActiveEdit((e) => ({
      ...e,
      brightness: Math.max(-100, Math.min(100, e.brightness + delta)),
    }));
  };

  const handleContrast = (delta: number) => {
    patchActiveEdit((e) => ({
      ...e,
      contrast: Math.max(-100, Math.min(100, e.contrast + delta)),
    }));
  };

  const handleSetBackground = (bg: PassportBgColor) => {
    patchActiveEdit((e) => ({ ...e, bgColor: bg }));
    if (activePhoto && !activePhoto.hasAlpha && bg !== 'none') {
      onNotify(
        'info',
        `${bg === 'white' ? 'White' : 'Blue'} background set`,
        'Background fill applies to transparent PNG areas without altering opaque subjects.'
      );
    }
  };

  const handleResetAll = () => {
    patchActiveEdit(() => createDefaultEditParams());
    onNotify('info', 'Adjustments reset', 'Restored original untouched photograph settings.');
  };

  /* ────── Live Single Photo Canvas Preview ────── */
  useEffect(() => {
    const canvas = liveCanvasRef.current;
    if (!canvas || !activePhoto || previewTab !== 'single') return;
    let cancelled = false;

    const maxPreviewSide = 440;
    const aspect = activeTarget.widthMm / Math.max(0.1, activeTarget.heightMm);
    const outW = aspect >= 1 ? maxPreviewSide : Math.round(maxPreviewSide * aspect);
    const outH = aspect >= 1 ? Math.round(maxPreviewSide / aspect) : maxPreviewSide;

    void loadHtmlImageCached(activePhoto.previewDataUrl)
      .then((img) => {
        if (cancelled || !liveCanvasRef.current) return;
        const rendered = renderEditedPhotoCanvas(
          img,
          activeTarget.widthMm,
          activeTarget.heightMm,
          activePhoto.edit,
          outW,
          outH,
          false
        );
        const dest = liveCanvasRef.current;
        dest.width = rendered.width;
        dest.height = rendered.height;
        const ctx = dest.getContext('2d');
        if (!ctx) return;
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';
        ctx.clearRect(0, 0, dest.width, dest.height);
        ctx.drawImage(rendered, 0, 0);
      })
      .catch(() => {
        // ignore transient preview error
      });

    return () => {
      cancelled = true;
    };
  }, [activePhoto, activeTarget.widthMm, activeTarget.heightMm, previewTab]);

  /* ────── Live Inline Sheet Canvas Preview (Passport Mode) ────── */
  useEffect(() => {
    if (mode !== 'passport' || previewTab !== 'sheet' || !layoutPlan) return;
    const canvas = sheetCanvasRef.current;
    const page = layoutPlan.pages[Math.min(sheetPreviewPage, layoutPlan.pageCount - 1)];
    if (!canvas || !page) return;

    let cancelled = false;
    const scale = layoutPlan.paperSize === '4R' ? 3.5 : 2.1;
    const sheetW = Math.round(layoutPlan.paperWidthMm * scale);
    const sheetH = Math.round(layoutPlan.paperHeightMm * scale);
    canvas.width = sheetW;
    canvas.height = sheetH;

    const draw = async () => {
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, sheetW, sheetH);

      ctx.save();
      ctx.strokeStyle = 'rgba(0, 87, 217, 0.28)';
      ctx.lineWidth = 1;
      ctx.setLineDash([4, 4]);
      const mx = layoutPlan.marginMm * scale;
      ctx.strokeRect(mx, mx, sheetW - mx * 2, sheetH - mx * 2);
      ctx.restore();

      const photoMap = new Map(photos.map((p) => [p.id, p]));
      const uniqueIds = Array.from(new Set(page.slots.map((s) => s.photoId)));
      const slotMap = new Map<string, HTMLCanvasElement>();

      const slotW = Math.max(20, Math.round(layoutPlan.sizeSpec.widthMm * scale * 1.4));
      const slotH = Math.max(20, Math.round(layoutPlan.sizeSpec.heightMm * scale * 1.4));

      for (const pid of uniqueIds) {
        const p = photoMap.get(pid);
        if (!p) continue;
        try {
          const img = await loadHtmlImageCached(p.previewDataUrl);
          if (cancelled) return;
          slotMap.set(
            pid,
            renderEditedPhotoCanvas(
              img,
              layoutPlan.sizeSpec.widthMm,
              layoutPlan.sizeSpec.heightMm,
              p.edit,
              slotW,
              slotH,
              layoutPlan.rotated
            )
          );
        } catch {
          // ignore
        }
      }

      if (cancelled) return;
      for (const slot of page.slots) {
        const x = slot.xMm * scale;
        const y = slot.yMm * scale;
        const w = slot.widthMm * scale;
        const h = slot.heightMm * scale;
        const rc = slotMap.get(slot.photoId);
        if (rc) ctx.drawImage(rc, x, y, w, h);
        ctx.strokeStyle = '#262626';
        ctx.lineWidth = 0.8;
        ctx.strokeRect(x, y, w, h);
      }
    };

    void draw();
    return () => {
      cancelled = true;
    };
  }, [mode, previewTab, layoutPlan, sheetPreviewPage, photos]);

  const qualityLabel =
    appSettings.printQuality === 'standard'
      ? 'Standard Quality'
      : appSettings.printQuality === 'high'
        ? 'High Quality'
        : 'Maximum Quality';

  /* ────── Build Sheet Request Payload ────── */
  const buildSheetPayload = () => ({
    sizeKey,
    paperSize,
    photos: photos.map((p) => ({
      id: p.id,
      filePath: p.filePath,
      fileName: p.fileName,
      quantity: p.quantity,
      edit: p.edit,
    })),
    printQuality: appSettings.printQuality,
    drawBorder: true,
  });

  /* ────── Passport Mode Outputs (EXACTLY 4) ────── */
  const handleDirectPrint = async (forceDuplicate = false) => {
    if (!photos.length || !layoutPlan) {
      onNotify('error', 'No photos uploaded', 'Upload at least one photo before printing.');
      return;
    }
    if (!printerName) {
      onNotify('error', 'No printer selected', 'Select an installed Windows printer first.');
      return;
    }

    setBusyAction('print');
    try {
      const res = await window.epoint.submitPassportJob({
        ...buildSheetPayload(),
        printerName,
        copies: sheetCopies,
        forceDuplicate,
      });

      if (res.duplicateWarning && !forceDuplicate) {
        setDupModalMsg(`${res.message}\n\nSubmit this exact passport photo sheet again?`);
        return;
      }

      if (res.job.status === 'failed') {
        recordHistory({
          photoSize: PASSPORT_SIZE_SPECS[sizeKey].label,
          paperSize: PASSPORT_PAPER_SPECS[paperSize].id,
          uploadedPhotos: photos.length,
          totalOutputPhotos: layoutPlan.totalPhotos,
          pages: layoutPlan.pageCount,
          outputType: 'Direct Print',
          status: 'Failed',
        });
        onNotify('error', 'Passport print failed', res.job.errorMessage || 'Check printer connection.');
      } else {
        setPrintPreviewOpen(false);
        recordHistory({
          photoSize: PASSPORT_SIZE_SPECS[sizeKey].label,
          paperSize: PASSPORT_PAPER_SPECS[paperSize].id,
          uploadedPhotos: photos.length,
          totalOutputPhotos: layoutPlan.totalPhotos,
          pages: layoutPlan.pageCount,
          outputType: 'Direct Print',
          status: res.job.status === 'completed' ? 'Completed' : 'Submitted',
        });
        onNotify(
          'success',
          `Passport sheet sent (${res.job.shortId})`,
          `${layoutPlan.totalPhotos} photo(s) across ${layoutPlan.pageCount} ${paperSize} page(s) queued as Passport Photo.`
        );
        onGoToQueue();
      }
    } catch (err) {
      onNotify('error', 'Direct print error', err instanceof Error ? err.message : 'Unable to print.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleDownloadSingleImage = async () => {
    if (!activePhoto) {
      onNotify('error', 'No photo selected', 'Upload and select a photo first.');
      return;
    }
    setBusyAction('single');
    try {
      const res = await window.epoint.exportPassportSingleJpg({
        filePath: activePhoto.filePath,
        fileName: activePhoto.fileName,
        sizeKey,
        edit: activePhoto.edit,
        printQuality: appSettings.printQuality,
      });
      if (res.cancelled) return;
      if (res.saved) {
        recordHistory({
          photoSize: PASSPORT_SIZE_SPECS[sizeKey].label,
          paperSize: 'Single JPG',
          uploadedPhotos: 1,
          totalOutputPhotos: 1,
          pages: 1,
          outputType: 'Single Image JPG',
          status: 'Completed',
        });
        onNotify(
          'success',
          'Single image saved',
          `${res.widthPx}×${res.heightPx} px @ ${res.dpi} DPI (${formatBytes(res.byteSizes[0] ?? 0)})`
        );
        if (res.warnings && res.warnings.length > 0) {
          onNotify('warning', 'Source quality notice', res.warnings[0]);
        }
      } else if (res.warning) {
        onNotify('warning', 'Export warning', res.warning);
      }
    } catch (err) {
      onNotify('error', 'Single image export failed', err instanceof Error ? err.message : undefined);
    } finally {
      setBusyAction(null);
    }
  };

  const handleDownloadPdf = async () => {
    if (!photos.length || !layoutPlan) {
      onNotify('error', 'No photos uploaded', 'Upload at least one photo first.');
      return;
    }
    setBusyAction('pdf');
    try {
      const res = await window.epoint.exportPassportSheetPdf(buildSheetPayload());
      if (res.cancelled) return;
      if (res.saved) {
        recordHistory({
          photoSize: PASSPORT_SIZE_SPECS[sizeKey].label,
          paperSize: PASSPORT_PAPER_SPECS[paperSize].id,
          uploadedPhotos: photos.length,
          totalOutputPhotos: res.totalPhotos,
          pages: res.pages,
          outputType: 'PDF Sheet',
          status: 'Completed',
        });
        onNotify(
          'success',
          'Passport PDF saved',
          `${res.totalPhotos} photo(s) · ${res.pages} ${paperSize} page(s) · Lossless PNG${res.dpi ? ` (~${res.dpi} DPI)` : ''} · ${formatBytes(res.byteSizes[0] ?? 0)}`
        );
        if (res.warnings && res.warnings.length > 0) {
          onNotify('warning', 'Source quality notice', res.warnings[0]);
        }
      }
    } catch (err) {
      onNotify('error', 'PDF export failed', err instanceof Error ? err.message : undefined);
    } finally {
      setBusyAction(null);
    }
  };

  const handleDownloadJpgSheet = async () => {
    if (!photos.length || !layoutPlan) {
      onNotify('error', 'No photos uploaded', 'Upload at least one photo first.');
      return;
    }
    setBusyAction('jpg_sheet');
    try {
      const res = await window.epoint.exportPassportSheetJpg(buildSheetPayload());
      if (res.cancelled) return;
      if (res.saved) {
        recordHistory({
          photoSize: PASSPORT_SIZE_SPECS[sizeKey].label,
          paperSize: PASSPORT_PAPER_SPECS[paperSize].id,
          uploadedPhotos: photos.length,
          totalOutputPhotos: res.totalPhotos,
          pages: res.pages,
          outputType: 'JPG Sheet',
          status: 'Completed',
        });
        onNotify(
          'success',
          `Saved ${res.pages} JPG sheet${res.pages === 1 ? '' : 's'}`,
          `${res.totalPhotos} photo(s) · ${res.widthPx}×${res.heightPx} px @ ${res.dpi} DPI`
        );
        if (res.warnings && res.warnings.length > 0) {
          onNotify('warning', 'Quality notice', res.warnings[0]);
        }
      }
    } catch (err) {
      onNotify('error', 'JPG sheet export failed', err instanceof Error ? err.message : undefined);
    } finally {
      setBusyAction(null);
    }
  };

  /* ────── PAN Card Mode Outputs (STRICTLY ONLY 2) ────── */
  const handleDownloadPan = async (targetPanType: PanItemType) => {
    if (!activePhoto) {
      onNotify('error', 'No photo uploaded', 'Upload a photo or signature image first.');
      return;
    }
    const spec = PAN_SIZE_SPECS[targetPanType];
    const safeEdit =
      targetPanType !== panType && activePhoto.edit.hasCustomCrop
        ? { ...activePhoto.edit, hasCustomCrop: false }
        : activePhoto.edit;
    if (targetPanType !== panType && activePhoto.edit.hasCustomCrop) {
      setPhotos((prev) =>
        prev.map((p) => (p.id === activePhoto.id ? { ...p, edit: safeEdit } : p))
      );
    }
    setPanType(targetPanType);
    setBusyAction(`pan_${targetPanType}`);
    try {
      const res = await window.epoint.exportPassportPanJpg({
        filePath: activePhoto.filePath,
        fileName: activePhoto.fileName,
        panType: targetPanType,
        edit: safeEdit,
        maxBytes: spec.maxBytes,
      });

      if (res.cancelled) return;

      if (!res.saved) {
        recordHistory({
          photoSize: spec.label,
          paperSize: 'PAN JPG',
          uploadedPhotos: 1,
          totalOutputPhotos: 1,
          pages: 1,
          outputType: targetPanType === 'photo' ? 'PAN Photo JPG' : 'PAN Signature JPG',
          status: 'Warning',
        });
        onNotify('warning', `${spec.label} size limit warning`, res.warning || 'Could not meet file size limit.');
        return;
      }

      const kbText = ((res.byteSizes[0] ?? 0) / 1000).toFixed(1);
      recordHistory({
        photoSize: spec.label,
        paperSize: 'PAN JPG',
        uploadedPhotos: 1,
        totalOutputPhotos: 1,
        pages: 1,
        outputType: targetPanType === 'photo' ? 'PAN Photo JPG' : 'PAN Signature JPG',
        status: 'Completed',
      });
      onNotify(
        'success',
        `${targetPanType === 'photo' ? 'PAN Photo' : 'PAN Signature'} saved`,
        `${kbText} KB (${spec.maxLabel}) · ${res.widthPx}×${res.heightPx} px @ ${res.dpi} DPI`
      );
    } catch (err) {
      onNotify('error', 'PAN export failed', err instanceof Error ? err.message : undefined);
    } finally {
      setBusyAction(null);
    }
  };

  const sizeOptions = PASSPORT_SIZE_SPECS[sizeKey].quantities;
  const totalCopies = photos.reduce((sum, p) => sum + p.quantity, 0);

  return (
    <div className="pp-root" data-pp-theme={theme}>
      {/* Module Header with real ePoint Logo */}
      <div className="pp-header">
        <div className="pp-brand-row">
          {logoDataUrl && (
            <img src={logoDataUrl} alt="ePoint Smart Print Portal" className="pp-logo" />
          )}
          <div>
            <div className="pp-brand-pill">ePoint Smart Print Portal</div>
            <h2 className="pp-title">ePoint Passport Photo Printing</h2>
            <div className="pp-subtitle">
              Passport sheets (A4 &amp; 4R · {qualityLabel}) · PAN Photo &amp; Signature · Direct Windows Printing
            </div>
          </div>
        </div>

        <div className="pp-header-actions">
          <button type="button" className="btn btn-secondary btn-sm" onClick={toggleTheme}>
            {theme === 'light' ? <Moon size={14} /> : <Sun size={14} />}
            {theme === 'light' ? 'Dark' : 'Light'}
          </button>
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => setInfoOpen(true)}>
            <Info size={14} /> Rate Chart &amp; Guide
          </button>
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => setHistoryOpen(true)}>
            <History size={14} /> History ({history.length})
          </button>
        </div>
      </div>

      {/* Main Two-Column Editor */}
      <div className="pp-workspace-grid">
        {/* LEFT COLUMN: Controls */}
        <div className="pp-controls-col">
          {/* 1. Mode Selection */}
          <div className="pp-card">
            <div className="pp-card-head">
              <h3 className="pp-card-title">
                <IdCard size={15} /> Mode
              </h3>
            </div>
            <div className="pp-mode-tabs">
              <button
                type="button"
                className={`pp-mode-tab ${mode === 'passport' ? 'active' : ''}`}
                onClick={() => {
                  if (mode !== 'passport') {
                    setMode('passport');
                    setPhotos((prev) =>
                      prev.map((p) => (p.edit.hasCustomCrop ? { ...p, edit: { ...p.edit, hasCustomCrop: false } } : p))
                    );
                  }
                }}
              >
                <span className="pp-mode-tab-name">Passport Photo</span>
                <span className="pp-mode-tab-desc">3×3.7 · 3.5×4.5 · 2×2 in</span>
              </button>
              <button
                type="button"
                className={`pp-mode-tab ${mode === 'pancard' ? 'active' : ''}`}
                onClick={() => {
                  if (mode !== 'pancard') {
                    setMode('pancard');
                    setPreviewTab('single');
                    setPhotos((prev) =>
                      prev.map((p) => (p.edit.hasCustomCrop ? { ...p, edit: { ...p.edit, hasCustomCrop: false } } : p))
                    );
                  }
                }}
              >
                <span className="pp-mode-tab-name">PAN Card</span>
                <span className="pp-mode-tab-desc">Photo / Signature JPG</span>
              </button>
            </div>
          </div>

          {/* 2. Upload Photos */}
          <div className="pp-card">
            <div className="pp-card-head">
              <h3 className="pp-card-title">
                <Camera size={15} /> Upload Photos ({photos.length})
              </h3>
              {photos.length > 0 && (
                <button
                  type="button"
                  className="btn btn-danger btn-sm"
                  disabled={busyAction !== null}
                  onClick={() => {
                    if (appSettings.confirmBeforeClearQueue) {
                      setConfirmClearOpen(true);
                    } else {
                      handleClearAll();
                    }
                  }}
                >
                  <Trash2 size={13} /> Clear All
                </button>
              )}
            </div>

            <DropZone
              title="Drag & drop JPG, JPEG, or PNG"
              hint="Selection order is preserved. Originals are never modified."
              buttonLabel="Browse"
              acceptExtensions={['.jpg', '.jpeg', '.png']}
              compact
              progress={uploadProgress}
              onPick={() => void handlePicker()}
              onDropFiles={(paths, rejected) => void handleDropFiles(paths, rejected)}
            />

            {photos.length > 0 && (
              <div className="pp-thumb-grid">
                {photos.map((photo, idx) => (
                  <div
                    key={photo.id}
                    className={`pp-thumb-item ${activePhoto?.id === photo.id ? 'active' : ''}`}
                  >
                    <div className="pp-thumb-media" onClick={() => setActivePhotoId(photo.id)}>
                      <img src={photo.thumbnailDataUrl} alt={photo.fileName} />
                      <span className="pp-thumb-order-badge">#{idx + 1}</span>
                      <button
                        type="button"
                        className="pp-thumb-del"
                        title="Remove photo"
                        onClick={(ev) => {
                          ev.stopPropagation();
                          handleRemovePhoto(photo.id);
                        }}
                      >
                        <X size={11} />
                      </button>
                    </div>
                    <div className="pp-thumb-name" title={photo.fileName}>
                      {photo.fileName}
                    </div>
                    {mode === 'passport' && (
                      <div className="pp-qty-row">
                        <span>Qty:</span>
                        <select
                          aria-label={`Quantity for photo ${idx + 1}`}
                          className="pp-qty-select"
                          value={photo.quantity}
                          onChange={(e) => handleQuantityChange(photo.id, Number(e.target.value))}
                        >
                          {sizeOptions.map((q) => (
                            <option key={q} value={q}>
                              {q}
                            </option>
                          ))}
                        </select>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* 3. Size & Paper (Passport) OR PAN Type */}
          {mode === 'passport' ? (
            <div className="pp-card">
              <div className="pp-card-head">
                <h3 className="pp-card-title">Photo &amp; Paper Size</h3>
              </div>

              <div className="grid-2" style={{ gap: 10 }}>
                <div>
                  <label className="pp-label" htmlFor="pp-size-select">
                    Photo Size
                  </label>
                  <select
                    id="pp-size-select"
                    className="select"
                    value={sizeKey}
                    onChange={(e) => handleSizeChange(e.target.value as PassportSizeKey)}
                  >
                    <option value="30x37">3 × 3.7 cm</option>
                    <option value="35x45">3.5 × 4.5 cm</option>
                    <option value="51x51">2 × 2 inches</option>
                  </select>
                </div>

                <div>
                  <label className="pp-label" htmlFor="pp-paper-select">
                    Paper Size
                  </label>
                  <select
                    id="pp-paper-select"
                    className="select"
                    value={paperSize}
                    onChange={(e) => setPaperSize(e.target.value as PassportPaperSize)}
                  >
                    <option value="A4">A4 (210 × 297 mm)</option>
                    <option value="4R">4R (4 × 6 in)</option>
                  </select>
                </div>
              </div>

              {layoutPlan && (
                <div className="pp-edit-summary">
                  <span>
                    <strong>{layoutPlan.cols} × {layoutPlan.rows}</strong> = {layoutPlan.perPage}/page
                  </span>
                  <span>
                    Total: <strong>{layoutPlan.totalPhotos}</strong> photos
                  </span>
                  <span>
                    Pages: <strong>{layoutPlan.pageCount}</strong>
                  </span>
                  <span>
                    Margin {layoutPlan.marginMm} mm · Gap {layoutPlan.gapMm} mm
                  </span>
                </div>
              )}
            </div>
          ) : (
            <div className="pp-card">
              <div className="pp-card-head">
                <h3 className="pp-card-title">PAN Card Specification</h3>
              </div>
              <div className="pp-pan-options">
                <button
                  type="button"
                  className={`pp-pan-option ${panType === 'photo' ? 'active' : ''}`}
                  onClick={() => {
                    if (panType !== 'photo') {
                      setPanType('photo');
                      setPhotos((prev) =>
                        prev.map((p) => (p.edit.hasCustomCrop ? { ...p, edit: { ...p.edit, hasCustomCrop: false } } : p))
                      );
                    }
                  }}
                >
                  <div>
                    <div className="fw-bold">PAN Photo</div>
                    <div className="muted" style={{ fontSize: 11.5 }}>2.5 × 3.5 cm · JPEG</div>
                  </div>
                  <span className="badge badge-success">≤ 18 KB</span>
                </button>
                <button
                  type="button"
                  className={`pp-pan-option ${panType === 'signature' ? 'active' : ''}`}
                  onClick={() => {
                    if (panType !== 'signature') {
                      setPanType('signature');
                      setPhotos((prev) =>
                        prev.map((p) => (p.edit.hasCustomCrop ? { ...p, edit: { ...p.edit, hasCustomCrop: false } } : p))
                      );
                    }
                  }}
                >
                  <div>
                    <div className="fw-bold">PAN Signature</div>
                    <div className="muted" style={{ fontSize: 11.5 }}>4.5 × 2 cm · JPEG</div>
                  </div>
                  <span className="badge badge-success">≤ 9 KB</span>
                </button>
              </div>
            </div>
          )}

          {/* 4. Crop & Transform */}
          <div className="pp-card">
            <div className="pp-card-head">
              <h3 className="pp-card-title">
                <Crop size={15} /> Crop &amp; Transform
              </h3>
            </div>

            <button
              type="button"
              className="btn btn-primary btn-sm"
              disabled={!activePhoto}
              onClick={() => setCropOpen(true)}
            >
              <Crop size={14} /> Open Crop Tool
            </button>

            <div className="pp-tool-grid-3">
              <button type="button" className="btn btn-secondary btn-sm" disabled={!activePhoto} onClick={handleRotate}>
                <RotateCw size={13} /> Rotate
              </button>
              <button type="button" className="btn btn-secondary btn-sm" disabled={!activePhoto} onClick={handleFlipH}>
                <FlipHorizontal2 size={13} /> Flip H
              </button>
              <button type="button" className="btn btn-secondary btn-sm" disabled={!activePhoto} onClick={handleFlipV}>
                <FlipVertical2 size={13} /> Flip V
              </button>
              <button type="button" className="btn btn-secondary btn-sm" disabled={!activePhoto} onClick={() => handleZoom(0.15)}>
                <ZoomIn size={13} /> Zoom +
              </button>
              <button type="button" className="btn btn-secondary btn-sm" disabled={!activePhoto} onClick={() => handleZoom(-0.15)}>
                <ZoomOut size={13} /> Zoom −
              </button>
              <button type="button" className="btn btn-secondary btn-sm" disabled={!activePhoto} onClick={handleResetCrop}>
                <RotateCcw size={13} /> Reset Crop
              </button>
            </div>
          </div>

          {/* 5. Adjustments */}
          <div className="pp-card">
            <div className="pp-card-head">
              <h3 className="pp-card-title">Adjustments</h3>
              {activePhoto && hasAnyEdit(activePhoto.edit) && (
                <span className="badge badge-info">Edited</span>
              )}
            </div>

            <div className="pp-tool-grid-2">
              <button type="button" className="btn btn-secondary btn-sm" disabled={!activePhoto} onClick={() => handleBrightness(20)}>
                Bright (+20)
              </button>
              <button type="button" className="btn btn-secondary btn-sm" disabled={!activePhoto} onClick={() => handleBrightness(-20)}>
                Dark (−20)
              </button>
              <button type="button" className="btn btn-secondary btn-sm" disabled={!activePhoto} onClick={() => handleContrast(20)}>
                Contrast +
              </button>
              <button type="button" className="btn btn-secondary btn-sm" disabled={!activePhoto} onClick={() => handleContrast(-20)}>
                Contrast −
              </button>
              <button
                type="button"
                className={`btn btn-sm ${activePhoto?.edit.bgColor === 'white' ? 'btn-primary' : 'btn-secondary'}`}
                disabled={!activePhoto}
                onClick={() => handleSetBackground('white')}
              >
                <span className="pp-bg-swatch white" /> White BG
              </button>
              <button
                type="button"
                className={`btn btn-sm ${activePhoto?.edit.bgColor === 'blue' ? 'btn-primary' : 'btn-secondary'}`}
                disabled={!activePhoto}
                onClick={() => handleSetBackground('blue')}
              >
                <span className="pp-bg-swatch blue" /> Blue BG
              </button>
            </div>

            <button
              type="button"
              className="btn btn-ghost btn-sm"
              disabled={!activePhoto || !hasAnyEdit(activePhoto.edit)}
              onClick={handleResetAll}
            >
              <RotateCcw size={13} /> Reset All Adjustments
            </button>

            {activePhoto && (
              <div className="pp-edit-summary">
                <span>Rot: {activePhoto.edit.rotation}°</span>
                <span>Zoom: {activePhoto.edit.zoom.toFixed(2)}×</span>
                <span>Bright: {activePhoto.edit.brightness > 0 ? `+${activePhoto.edit.brightness}` : activePhoto.edit.brightness}</span>
                <span>Contrast: {activePhoto.edit.contrast > 0 ? `+${activePhoto.edit.contrast}` : activePhoto.edit.contrast}</span>
                <span>BG: {activePhoto.edit.bgColor === 'none' ? 'Auto' : activePhoto.edit.bgColor}</span>
              </div>
            )}
          </div>

          {/* 6. Output Options — STRICT MODE RULES */}
          <div className="pp-card">
            <div className="pp-card-head">
              <h3 className="pp-card-title">
                {mode === 'passport' ? 'Output Options' : 'PAN Card Outputs'}
              </h3>
            </div>

            {mode === 'passport' ? (
              <div className="pp-output-stack">
                <button
                  type="button"
                  className="btn btn-primary btn-lg"
                  disabled={!photos.length || !layoutPlan || busyAction !== null}
                  onClick={() => setPrintPreviewOpen(true)}
                >
                  <Printer size={16} />
                  {busyAction === 'print' ? 'Submitting to Printer...' : 'Direct Print'}
                </button>
                <button
                  type="button"
                  className="btn btn-secondary"
                  disabled={!activePhoto || busyAction !== null}
                  onClick={() => void handleDownloadSingleImage()}
                >
                  <Download size={15} />
                  {busyAction === 'single' ? 'Exporting Single JPG...' : 'Download Single Image'}
                </button>
                <button
                  type="button"
                  className="btn btn-secondary"
                  disabled={!photos.length || !layoutPlan || busyAction !== null}
                  onClick={() => void handleDownloadPdf()}
                >
                  <FileDown size={15} />
                  {busyAction === 'pdf' ? 'Generating PDF...' : 'Download PDF'}
                </button>
                <button
                  type="button"
                  className="btn btn-secondary"
                  disabled={!photos.length || !layoutPlan || busyAction !== null}
                  onClick={() => void handleDownloadJpgSheet()}
                >
                  <ImageDown size={15} />
                  {busyAction === 'jpg_sheet' ? 'Generating JPG Sheet...' : 'Download JPG Sheet'}
                </button>
              </div>
            ) : (
              <div className="pp-output-stack">
                <button
                  type="button"
                  className="btn btn-primary btn-lg"
                  disabled={!activePhoto || busyAction !== null}
                  onClick={() => void handleDownloadPan('photo')}
                >
                  <Download size={15} />
                  {busyAction === 'pan_photo' ? 'Compressing PAN Photo...' : 'Download Photo JPG'}
                </button>
                <button
                  type="button"
                  className="btn btn-secondary btn-lg"
                  disabled={!activePhoto || busyAction !== null}
                  onClick={() => void handleDownloadPan('signature')}
                >
                  <Download size={15} />
                  {busyAction === 'pan_signature' ? 'Compressing PAN Signature...' : 'Download Signature JPG'}
                </button>
                <div className="muted" style={{ fontSize: 11, textAlign: 'center' }}>
                  Photo: 2.5 × 3.5 cm (≤ 18 KB) · Signature: 4.5 × 2 cm (≤ 9 KB) · JPEG only
                </div>
              </div>
            )}
          </div>
        </div>

        {/* RIGHT COLUMN: Live Preview / Sheet Preview */}
        <div className="pp-preview-col">
          <div className="row-between" style={{ gap: 10, flexWrap: 'wrap' }}>
            <div className="segmented">
              <button
                type="button"
                className={previewTab === 'single' ? 'active' : ''}
                onClick={() => setPreviewTab('single')}
              >
                Live Preview
              </button>
              {mode === 'passport' && (
                <button
                  type="button"
                  className={previewTab === 'sheet' ? 'active' : ''}
                  disabled={!layoutPlan}
                  onClick={() => setPreviewTab('sheet')}
                >
                  Sheet Layout ({layoutPlan?.pageCount ?? 0})
                </button>
              )}
            </div>

            <div className="muted" style={{ fontSize: 12, fontWeight: 600 }}>
              {activeTarget.label}
              {mode === 'passport' && layoutPlan
                ? ` · ${paperSize} · ${totalCopies} total ${totalCopies === 1 ? 'copy' : 'copies'}`
                : mode === 'pancard'
                  ? ` · ${PAN_SIZE_SPECS[panType].maxLabel}`
                  : ''}
            </div>
          </div>

          <div className="pp-preview-stage">
            {!activePhoto ? (
              <div className="empty-state" style={{ border: 'none', background: 'transparent' }}>
                <div className="empty-state-icon">
                  <Camera size={28} />
                </div>
                <h3 className="empty-state-title">Upload a photo to see live preview</h3>
                <p className="empty-state-desc">
                  Drag and drop JPG, JPEG, or PNG images on the left, or click Browse.
                </p>
                <button type="button" className="btn btn-primary" onClick={() => void handlePicker()}>
                  Choose Photos
                </button>
              </div>
            ) : previewTab === 'single' || mode === 'pancard' ? (
              <canvas ref={liveCanvasRef} className="pp-live-canvas" />
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 12, width: '100%' }}>
                <canvas
                  ref={sheetCanvasRef}
                  className="pp-live-canvas"
                  style={{ maxHeight: 490 }}
                />
                {layoutPlan && layoutPlan.pageCount > 1 && (
                  <div className="pp-page-pager">
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      disabled={sheetPreviewPage === 0}
                      onClick={() => setSheetPreviewPage((i) => Math.max(0, i - 1))}
                    >
                      <ChevronLeft size={14} /> Prev
                    </button>
                    <span className="fw-bold" style={{ fontSize: 12 }}>
                      Page {sheetPreviewPage + 1} of {layoutPlan.pageCount}
                    </span>
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      disabled={sheetPreviewPage >= layoutPlan.pageCount - 1}
                      onClick={() => setSheetPreviewPage((i) => Math.min(layoutPlan.pageCount - 1, i + 1))}
                    >
                      Next <ChevronRight size={14} />
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>

          {activePhoto && (
            <div className="pp-preview-meta-bar">
              <span>
                <strong>Selected:</strong> {activePhoto.fileName} ({activePhoto.width}×{activePhoto.height} px ·{' '}
                {activePhoto.format})
              </span>
              <span>
                {mode === 'passport' && layoutPlan
                  ? `${layoutPlan.paperSpec.label} · ${qualityLabel} · ${layoutPlan.totalPhotos} photo(s) · ${layoutPlan.pageCount} page(s)`
                  : mode === 'pancard'
                    ? `${PAN_SIZE_SPECS[panType].label} · ${PAN_SIZE_SPECS[panType].maxLabel}`
                    : ''}
              </span>
            </div>
          )}
        </div>
      </div>

      {/* Crop Modal */}
      <PassportCropModal
        open={cropOpen}
        photo={activePhoto}
        targetWidthMm={activeTarget.widthMm}
        targetHeightMm={activeTarget.heightMm}
        targetLabel={activeTarget.label}
        onApply={(patch) => patchActiveEdit((e) => ({ ...e, ...patch }))}
        onClose={() => setCropOpen(false)}
      />

      {/* Accurate Direct Print Preview Modal */}
      <PassportPrintPreviewModal
        open={printPreviewOpen}
        layout={layoutPlan}
        photos={photos}
        printers={printers}
        printerName={printerName}
        copies={sheetCopies}
        printing={busyAction === 'print'}
        onChangePrinter={setPrinterName}
        onChangeCopies={setSheetCopies}
        onConfirmPrint={() => void handleDirectPrint(false)}
        onClose={() => setPrintPreviewOpen(false)}
      />

      {/* History Modal */}
      <PassportHistoryPanel
        open={historyOpen}
        logoDataUrl={logoDataUrl}
        entries={history}
        onDelete={(id) => setHistory(deletePassportHistoryEntry(id))}
        onClearAll={() => {
          setHistory(clearPassportHistory());
          onNotify('info', 'Passport history cleared');
        }}
        onClose={() => setHistoryOpen(false)}
      />

      {/* Info & Rate Chart Modal (ePoint branded) */}
      {infoOpen && (
        <div className="modal-backdrop" onClick={() => setInfoOpen(false)}>
          <div className="modal-box" style={{ maxWidth: 680 }} onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <div className="row" style={{ gap: 10 }}>
                {logoDataUrl && (
                  <img src={logoDataUrl} alt="ePoint" style={{ width: 30, height: 30, objectFit: 'contain' }} />
                )}
                <div>
                  <h3 className="modal-title">ePoint Rate Chart &amp; Usage Guide</h3>
                  <div className="muted" style={{ fontSize: 12 }}>Passport Photo Printing Reference</div>
                </div>
              </div>
              <button type="button" className="btn btn-ghost btn-icon" onClick={() => setInfoOpen(false)}>
                <X size={16} />
              </button>
            </div>

            <div className="modal-body" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
              <div className="pp-rate-grid">
                <div className="pp-rate-card">
                  <div className="pp-rate-head">3 × 3.7 cm</div>
                  <table className="data-table">
                    <thead><tr><th>Price</th><th>Copies</th></tr></thead>
                    <tbody>
                      <tr><td className="fw-bold" style={{ color: 'var(--success)' }}>₹50</td><td>6</td></tr>
                      <tr><td className="fw-bold" style={{ color: 'var(--success)' }}>₹80</td><td>12</td></tr>
                      <tr><td className="fw-bold" style={{ color: 'var(--success)' }}>₹100</td><td>18</td></tr>
                      <tr><td className="fw-bold" style={{ color: 'var(--success)' }}>₹150</td><td>42</td></tr>
                    </tbody>
                  </table>
                </div>

                <div className="pp-rate-card">
                  <div className="pp-rate-head">3.5 × 4.5 cm</div>
                  <table className="data-table">
                    <thead><tr><th>Price</th><th>Copies</th></tr></thead>
                    <tbody>
                      <tr><td className="fw-bold" style={{ color: 'var(--success)' }}>₹50</td><td>4 / 8</td></tr>
                      <tr><td className="fw-bold" style={{ color: 'var(--success)' }}>₹100</td><td>16</td></tr>
                      <tr><td className="fw-bold" style={{ color: 'var(--success)' }}>₹150</td><td>28</td></tr>
                    </tbody>
                  </table>
                </div>

                <div className="pp-rate-card">
                  <div className="pp-rate-head">2 × 2 inches</div>
                  <table className="data-table">
                    <thead><tr><th>Price</th><th>Copies</th></tr></thead>
                    <tbody>
                      <tr><td className="fw-bold" style={{ color: 'var(--success)' }}>₹80</td><td>6</td></tr>
                      <tr><td className="fw-bold" style={{ color: 'var(--success)' }}>₹150</td><td>15</td></tr>
                    </tbody>
                  </table>
                </div>
              </div>

              <div className="alert alert-info" style={{ fontSize: 12 }}>
                <ol style={{ margin: 0, paddingLeft: 18, lineHeight: 1.7 }}>
                  <li>Choose <strong>Passport Photo</strong> or <strong>PAN Card</strong> mode.</li>
                  <li>Upload one or more photos (drag &amp; drop or Browse). Order (#1, #2, #3...) is preserved.</li>
                  <li>Select photo size &amp; paper size (<strong>A4</strong> or <strong>4R</strong>), then set each photo&apos;s individual quantity (including <strong>2</strong>).</li>
                  <li>Crop, rotate, flip, zoom, and adjust brightness, contrast, or background non-destructively.</li>
                  <li>In Passport mode, use <strong>Direct Print</strong> (with Print Preview), <strong>Download Single Image</strong>, <strong>Download PDF</strong>, or <strong>Download JPG Sheet</strong>.</li>
                  <li>In PAN Card mode, export <strong>Download Photo JPG</strong> (≤ 18 KB) or <strong>Download Signature JPG</strong> (≤ 9 KB).</li>
                </ol>
              </div>
            </div>

            <div className="modal-footer">
              <button type="button" className="btn btn-primary" onClick={() => setInfoOpen(false)}>
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Clear All Confirmation */}
      <ConfirmModal
        open={confirmClearOpen}
        title="Clear All Passport Photos"
        message={`Remove all ${photos.length} photo(s) from the Passport Photo Printing editor? Original files on disk remain untouched.`}
        confirmLabel="Clear All"
        danger
        onConfirm={handleClearAll}
        onCancel={() => setConfirmClearOpen(false)}
      />

      {/* Duplicate Print Guard Confirmation */}
      <ConfirmModal
        open={dupModalMsg !== null}
        title="Duplicate Passport Print Job"
        message={dupModalMsg ?? ''}
        confirmLabel="Print Again"
        onConfirm={() => {
          setDupModalMsg(null);
          void handleDirectPrint(true);
        }}
        onCancel={() => setDupModalMsg(null)}
      />
    </div>
  );
};
