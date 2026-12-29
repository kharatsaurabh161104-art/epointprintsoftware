import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowDown,
  ArrowLeft,
  ArrowLeftRight,
  ArrowUp,
  CheckCircle2,
  Crop,
  Eye,
  EyeOff,
  FileDown,
  FileUp,
  IdCard,
  ImageDown,
  Lock,
  Play,
  Plus,
  Printer,
  RefreshCw,
  ShieldCheck,
  Trash2,
  Unlock,
} from 'lucide-react';
import type {
  AppSettings,
  CardFitMode,
  CardPaperSize,
  NormalizedRect,
  PanCardItem,
  PanCardSizeMode,
  PrinterInfo,
  PrintSides,
} from '../types';
import {
  buildPanLayout,
  PAN_CR80_HEIGHT_MM,
  PAN_CR80_WIDTH_MM,
  PAN_PAPER_SPECS,
} from '../utils/panLayout';
import {
  checkPanPasswordInput,
  PanUnlockError,
  probeOrExtractPanPdf,
  unlockAndExtractPanPdf,
} from '../utils/panPdf';
import { loadCardImageDataUrl } from '../utils/aadhaarPdf';
import { formatBytes, makeClientId } from '../utils/format';
import { DropZone } from './DropZone';
import { ConfirmModal } from './ConfirmModal';
import { PanCropModal } from './PanCropModal';
import { PanPrintPreviewModal } from './PanPrintPreviewModal';
import type { ToastType } from '../hooks/useToast';

interface PanCardWorkspaceProps {
  logoDataUrl: string | null;
  cards: PanCardItem[];
  onChangeCards: React.Dispatch<React.SetStateAction<PanCardItem[]>>;
  printers: PrinterInfo[];
  appSettings: AppSettings;
  onBack: () => void;
  onNotify: (type: ToastType, title: string, message?: string) => void;
  onGoToQueue: () => void;
}

export const PanCardWorkspace: React.FC<PanCardWorkspaceProps> = ({
  logoDataUrl,
  cards,
  onChangeCards,
  printers,
  appSettings,
  onBack,
  onNotify,
  onGoToQueue,
}) => {
  const [paperSize, setPaperSize] = useState<CardPaperSize>('A4');
  const [printSides, setPrintSides] = useState<PrintSides>('single');
  const [fitMode, setFitMode] = useState<CardFitMode>('contain');
  const [cardSizeMode, setCardSizeMode] = useState<PanCardSizeMode>('cr80');
  const [marginMm, setMarginMm] = useState<number>(PAN_PAPER_SPECS.A4.defaultMarginMm);
  const [gapMm, setGapMm] = useState<number>(PAN_PAPER_SPECS.A4.defaultGapMm);
  const [printerName, setPrinterName] = useState('');
  const [copies, setCopies] = useState(1);

  const [visiblePwdMap, setVisiblePwdMap] = useState<Record<string, boolean>>({});
  const [uploadProgress, setUploadProgress] = useState({ active: false, done: 0, total: 0, label: '' });
  const [processingAll, setProcessingAll] = useState(false);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [cropCardId, setCropCardId] = useState<string | null>(null);
  const [confirmClearOpen, setConfirmClearOpen] = useState(false);
  const [dupModalMsg, setDupModalMsg] = useState<string | null>(null);
  const [pendingFallback, setPendingFallback] = useState(false);

  const nextCounterRef = useRef(cards.length + 1);

  useEffect(() => {
    if (!printerName && printers.length > 0) {
      const preferred = appSettings.defaultPdfPrinter;
      const found = preferred ? printers.find((p) => p.name === preferred) : null;
      const def = printers.find((p) => p.isDefault && !p.isOffline && !p.isInError);
      const ready = printers.find((p) => !p.isOffline && !p.isInError && !p.isVirtual);
      setPrinterName((found ?? def ?? ready ?? printers[0]).name);
    }
  }, [printers, printerName, appSettings.defaultPdfPrinter]);

  const handlePaperSizeChange = (nextPaper: CardPaperSize) => {
    setPaperSize(nextPaper);
    setMarginMm(PAN_PAPER_SPECS[nextPaper].defaultMarginMm);
    setGapMm(PAN_PAPER_SPECS[nextPaper].defaultGapMm);
  };

  const readyCards = useMemo(
    () => cards.filter((c) => c.status === 'ready' && (c.frontDataUrl || c.backDataUrl)),
    [cards]
  );
  const lockedCards = useMemo(
    () => cards.filter((c) => c.status === 'locked' && c.pdfPath),
    [cards]
  );
  const cropCard = useMemo(
    () => (cropCardId ? cards.find((c) => c.id === cropCardId) ?? null : null),
    [cropCardId, cards]
  );

  const layoutPlan = useMemo(() => {
    if (readyCards.length === 0) return null;
    return buildPanLayout(
      paperSize,
      printSides,
      cardSizeMode,
      readyCards.map((c) => ({
        id: c.id,
        label: c.label,
        frontDataUrl: c.frontDataUrl,
        backDataUrl: c.backDataUrl,
        frontWidthMm: c.frontWidthMm,
        frontHeightMm: c.frontHeightMm,
        backWidthMm: c.backWidthMm,
        backHeightMm: c.backHeightMm,
      })),
      marginMm,
      gapMm
    );
  }, [readyCards, paperSize, printSides, cardSizeMode, marginMm, gapMm]);

  const makeLabel = () => `PAN ${nextCounterRef.current++}`;

  /* ────── Add NSDL e-PAN PDF(s) or Front/Back Image(s) ────── */
  const ingestPaths = useCallback(
    async (paths: string[]) => {
      if (paths.length === 0) return;

      const pdfPaths: string[] = [];
      const imagePaths: string[] = [];
      const unsupported: string[] = [];

      for (const fp of paths) {
        const lower = fp.toLowerCase();
        if (lower.endsWith('.pdf')) pdfPaths.push(fp);
        else if (lower.endsWith('.jpg') || lower.endsWith('.jpeg') || lower.endsWith('.png')) imagePaths.push(fp);
        else unsupported.push(fp.split(/[\\/]/).pop() || fp);
      }

      if (unsupported.length > 0) {
        onNotify(
          'warning',
          'Unsupported files skipped',
          `Only PDF, JPG, JPEG, and PNG files are supported. Skipped ${unsupported.length} file(s).`
        );
      }

      const totalWork = pdfPaths.length + imagePaths.length;
      if (totalWork === 0) return;

      setUploadProgress({ active: true, done: 0, total: totalWork, label: 'Loading PAN files...' });
      let done = 0;
      const newItems: PanCardItem[] = [];
      let lockedCount = 0;
      let extractedCount = 0;
      let lowConfCount = 0;
      let errorCount = 0;

      try {
        for (const pdfPath of pdfPaths) {
          const baseName = pdfPath.split(/[\\/]/).pop() || 'epan.pdf';
          const label = makeLabel();
          setUploadProgress({ active: true, done, total: totalWork, label: `Inspecting ${baseName}...` });

          try {
            const probe = await probeOrExtractPanPdf(pdfPath);
            if (probe.protected) {
              lockedCount++;
              newItems.push({
                id: makeClientId(),
                label,
                sourceKind: 'pdf',
                pdfPath,
                pdfFileName: baseName,
                frontFileName: null,
                backFileName: null,
                frontDataUrl: null,
                backDataUrl: null,
                pagePreviewDataUrl: null,
                frontCropRect: null,
                backCropRect: null,
                autoFrontCropRect: null,
                autoBackCropRect: null,
                detectionConfidence: null,
                status: 'locked',
                errorMessage: null,
                passwordDraft: '',
                passwordError: null,
              });
            } else {
              const ex = probe.extracted;
              extractedCount++;
              if (ex.confidence === 'low') lowConfCount++;
              newItems.push({
                id: makeClientId(),
                label,
                sourceKind: 'pdf',
                pdfPath,
                pdfFileName: baseName,
                frontFileName: 'Front (auto-cropped)',
                backFileName: 'Back (auto-cropped)',
                frontDataUrl: ex.frontDataUrl,
                backDataUrl: ex.backDataUrl,
                frontWidthMm: ex.frontWidthMm,
                frontHeightMm: ex.frontHeightMm,
                backWidthMm: ex.backWidthMm,
                backHeightMm: ex.backHeightMm,
                pagePreviewDataUrl: ex.pagePreviewDataUrl,
                pageWidthMm: ex.pageWidthMm,
                pageHeightMm: ex.pageHeightMm,
                frontCropRect: ex.frontRect,
                backCropRect: ex.backRect,
                autoFrontCropRect: ex.frontRect,
                autoBackCropRect: ex.backRect,
                detectionConfidence: ex.confidence,
                status: 'ready',
                errorMessage: null,
                passwordDraft: '',
                passwordError: null,
              });
            }
          } catch (err) {
            errorCount++;
            newItems.push({
              id: makeClientId(),
              label,
              sourceKind: 'pdf',
              pdfPath,
              pdfFileName: baseName,
              frontFileName: null,
              backFileName: null,
              frontDataUrl: null,
              backDataUrl: null,
              pagePreviewDataUrl: null,
              frontCropRect: null,
              backCropRect: null,
              autoFrontCropRect: null,
              autoBackCropRect: null,
              detectionConfidence: null,
              status: 'error',
              errorMessage: err instanceof Error ? err.message : 'Unable to read PAN PDF.',
              passwordDraft: '',
              passwordError: null,
            });
          }
          done++;
          setUploadProgress({ active: true, done, total: totalWork, label: `Processed ${done} / ${totalWork}` });
        }

        for (let i = 0; i < imagePaths.length; i += 2) {
          const frontPath = imagePaths[i];
          const backPath = imagePaths[i + 1] ?? null;
          const frontName = frontPath.split(/[\\/]/).pop() || 'front.jpg';
          const backName = backPath ? backPath.split(/[\\/]/).pop() || 'back.jpg' : null;
          const label = makeLabel();
          try {
            const frontDataUrl = await loadCardImageDataUrl(frontPath);
            done++;
            let backDataUrl: string | null = null;
            if (backPath) {
              backDataUrl = await loadCardImageDataUrl(backPath);
              done++;
            }
            extractedCount++;
            newItems.push({
              id: makeClientId(),
              label,
              sourceKind: 'images',
              pdfPath: null,
              pdfFileName: null,
              frontFileName: frontName,
              backFileName: backName,
              frontDataUrl,
              backDataUrl,
              pagePreviewDataUrl: null,
              frontCropRect: null,
              backCropRect: null,
              autoFrontCropRect: null,
              autoBackCropRect: null,
              detectionConfidence: null,
              status: 'ready',
              errorMessage: null,
              passwordDraft: '',
              passwordError: null,
            });
          } catch (err) {
            errorCount++;
            done += backPath ? 2 : 1;
            onNotify('error', `Failed to load ${frontName}`, err instanceof Error ? err.message : undefined);
          }
        }
      } finally {
        setUploadProgress({ active: false, done: 0, total: 0, label: '' });
      }

      if (newItems.length > 0) {
        onChangeCards((prev) => [...prev, ...newItems]);
        const parts: string[] = [];
        if (extractedCount > 0) parts.push(`${extractedCount} ready`);
        if (lockedCount > 0) parts.push(`${lockedCount} need password`);
        if (lowConfCount > 0) parts.push(`${lowConfCount} review crop`);
        if (errorCount > 0) parts.push(`${errorCount} error`);
        onNotify('success', `Added ${newItems.length} PAN card${newItems.length === 1 ? '' : 's'}`, parts.join(' · '));
      }
    },
    [onChangeCards, onNotify]
  );

  const handleBrowse = async () => {
    const paths = await window.epoint.pickPanFiles();
    await ingestPaths(paths);
  };

  const handleAddEmptyCard = () => {
    const item: PanCardItem = {
      id: makeClientId(),
      label: makeLabel(),
      sourceKind: 'images',
      pdfPath: null,
      pdfFileName: null,
      frontFileName: null,
      backFileName: null,
      frontDataUrl: null,
      backDataUrl: null,
      pagePreviewDataUrl: null,
      frontCropRect: null,
      backCropRect: null,
      autoFrontCropRect: null,
      autoBackCropRect: null,
      detectionConfidence: null,
      status: 'ready',
      errorMessage: null,
      passwordDraft: '',
      passwordError: null,
    };
    onChangeCards((prev) => [...prev, item]);
  };

  /* ────── Password Unlock (Independent per protected PAN PDF) ────── */
  const handlePasswordChange = (cardId: string, rawVal: string) => {
    onChangeCards((prev) =>
      prev.map((c) => {
        if (c.id !== cardId) return c;
        return {
          ...c,
          passwordDraft: rawVal,
          passwordError: rawVal.trim().length > 0 && !/\s/.test(rawVal) ? null : c.passwordError,
        };
      })
    );
  };

  const unlockOneCard = async (card: PanCardItem): Promise<boolean> => {
    if (!card.pdfPath) return false;
    const check = checkPanPasswordInput(card.passwordDraft);
    if (!check.ok) {
      onChangeCards((prev) =>
        prev.map((c) => (c.id === card.id ? { ...c, passwordError: check.message } : c))
      );
      return false;
    }

    onChangeCards((prev) =>
      prev.map((c) => (c.id === card.id ? { ...c, status: 'unlocking', passwordError: null, errorMessage: null } : c))
    );

    try {
      const ex = await unlockAndExtractPanPdf(card.pdfPath, check.value);
      // Clear password immediately from memory upon successful unlock!
      onChangeCards((prev) =>
        prev.map((c) =>
          c.id === card.id
            ? {
                ...c,
                status: 'ready',
                frontDataUrl: ex.frontDataUrl,
                backDataUrl: ex.backDataUrl,
                frontFileName: 'Front (auto-cropped)',
                backFileName: 'Back (auto-cropped)',
                frontWidthMm: ex.frontWidthMm,
                frontHeightMm: ex.frontHeightMm,
                backWidthMm: ex.backWidthMm,
                backHeightMm: ex.backHeightMm,
                pagePreviewDataUrl: ex.pagePreviewDataUrl,
                pageWidthMm: ex.pageWidthMm,
                pageHeightMm: ex.pageHeightMm,
                frontCropRect: ex.frontRect,
                backCropRect: ex.backRect,
                autoFrontCropRect: ex.frontRect,
                autoBackCropRect: ex.backRect,
                detectionConfidence: ex.confidence,
                passwordDraft: '',
                passwordError: null,
                errorMessage: null,
              }
            : c
        )
      );
      setVisiblePwdMap((m) => {
        const next = { ...m };
        delete next[card.id];
        return next;
      });
      if (ex.confidence === 'low') {
        onNotify(
          'warning',
          `${card.label}: please review crop`,
          'Automatic boundary confidence was low. Click "Adjust Crop" to fine-tune Front and Back.'
        );
      }
      return true;
    } catch (err) {
      const msg =
        err instanceof PanUnlockError
          ? err.message
          : 'Unable to unlock this PAN PDF. Please verify the password and try again.';
      onChangeCards((prev) =>
        prev.map((c) =>
          c.id === card.id
            ? {
                ...c,
                status: 'locked',
                passwordDraft: err instanceof PanUnlockError && err.code === 'INCORRECT_PASSWORD' ? '' : c.passwordDraft,
                passwordError: msg,
              }
            : c
        )
      );
      return false;
    }
  };

  const handleProcessAll = async () => {
    if (lockedCards.length === 0) {
      onNotify('info', 'All PAN cards are unlocked', `${readyCards.length} ready.`);
      return;
    }
    setProcessingAll(true);
    let okCount = 0;
    let failCount = 0;
    try {
      for (const card of lockedCards) {
        const ok = await unlockOneCard(card);
        if (ok) okCount++;
        else failCount++;
      }
      if (okCount > 0 && failCount === 0) {
        onNotify('success', `Unlocked ${okCount} PAN PDF${okCount === 1 ? '' : 's'}`, 'Front & Back extracted locally. Passwords cleared.');
      } else if (okCount > 0) {
        onNotify('warning', `Unlocked ${okCount}, ${failCount} need attention`, 'Check highlighted password field(s) and retry.');
      } else {
        onNotify('error', 'No PAN PDFs unlocked', 'Verify the DDMMYYYY password for each locked PDF.');
      }
    } finally {
      setProcessingAll(false);
    }
  };

  /* ────── Card-Level Replace / Crop / Swap / Reorder / Remove ────── */
  const handleReplaceSide = async (cardId: string, side: 'front' | 'back') => {
    const filePath = await window.epoint.pickSingleCardImage();
    if (!filePath) return;
    try {
      const dataUrl = await loadCardImageDataUrl(filePath);
      const fname = filePath.split(/[\\/]/).pop() || `${side}.jpg`;
      onChangeCards((prev) =>
        prev.map((c) =>
          c.id === cardId
            ? {
                ...c,
                status: 'ready',
                errorMessage: null,
                ...(side === 'front'
                  ? { frontDataUrl: dataUrl, frontFileName: fname }
                  : { backDataUrl: dataUrl, backFileName: fname }),
              }
            : c
        )
      );
      onNotify('success', `Replaced ${side.toUpperCase()} image`, `Updated only this PAN card (${fname}).`);
    } catch (err) {
      onNotify('error', 'Failed to load image', err instanceof Error ? err.message : undefined);
    }
  };

  const handleReplacePdf = async (cardId: string) => {
    const pdfPath = await window.epoint.pickSinglePanPdf();
    if (!pdfPath) return;
    const baseName = pdfPath.split(/[\\/]/).pop() || 'epan.pdf';
    try {
      const probe = await probeOrExtractPanPdf(pdfPath);
      if (probe.protected) {
        onChangeCards((prev) =>
          prev.map((c) =>
            c.id === cardId
              ? {
                  ...c,
                  sourceKind: 'pdf',
                  pdfPath,
                  pdfFileName: baseName,
                  frontDataUrl: null,
                  backDataUrl: null,
                  frontFileName: null,
                  backFileName: null,
                  pagePreviewDataUrl: null,
                  detectionConfidence: null,
                  status: 'locked',
                  passwordDraft: '',
                  passwordError: null,
                  errorMessage: null,
                }
              : c
          )
        );
        onNotify('info', 'Protected PAN PDF replaced', 'Enter the password (e.g., DDMMYYYY) to unlock it.');
      } else {
        const ex = probe.extracted;
        onChangeCards((prev) =>
          prev.map((c) =>
            c.id === cardId
              ? {
                  ...c,
                  sourceKind: 'pdf',
                  pdfPath,
                  pdfFileName: baseName,
                  frontDataUrl: ex.frontDataUrl,
                  backDataUrl: ex.backDataUrl,
                  frontFileName: 'Front (auto-cropped)',
                  backFileName: 'Back (auto-cropped)',
                  frontWidthMm: ex.frontWidthMm,
                  frontHeightMm: ex.frontHeightMm,
                  backWidthMm: ex.backWidthMm,
                  backHeightMm: ex.backHeightMm,
                  pagePreviewDataUrl: ex.pagePreviewDataUrl,
                  pageWidthMm: ex.pageWidthMm,
                  pageHeightMm: ex.pageHeightMm,
                  frontCropRect: ex.frontRect,
                  backCropRect: ex.backRect,
                  autoFrontCropRect: ex.frontRect,
                  autoBackCropRect: ex.backRect,
                  detectionConfidence: ex.confidence,
                  status: 'ready',
                  passwordDraft: '',
                  passwordError: null,
                  errorMessage: null,
                }
              : c
          )
        );
        onNotify('success', 'PAN PDF replaced', 'Front and Back extracted automatically.');
      }
    } catch (err) {
      onNotify('error', 'Unable to replace PDF', err instanceof Error ? err.message : undefined);
    }
  };

  const handleApplyManualCrop = (
    frontRect: NormalizedRect,
    backRect: NormalizedRect,
    cropped: {
      frontDataUrl: string;
      backDataUrl: string;
      frontWidthMm: number;
      frontHeightMm: number;
      backWidthMm: number;
      backHeightMm: number;
    }
  ) => {
    if (!cropCardId) return;
    onChangeCards((prev) =>
      prev.map((c) =>
        c.id === cropCardId
          ? {
              ...c,
              frontDataUrl: cropped.frontDataUrl,
              backDataUrl: cropped.backDataUrl,
              frontFileName: 'Front (manual crop)',
              backFileName: 'Back (manual crop)',
              frontWidthMm: cropped.frontWidthMm,
              frontHeightMm: cropped.frontHeightMm,
              backWidthMm: cropped.backWidthMm,
              backHeightMm: cropped.backHeightMm,
              frontCropRect: frontRect,
              backCropRect: backRect,
              detectionConfidence: 'manual',
            }
          : c
      )
    );
    onNotify('success', 'Manual crop applied', 'Front and Back previews updated.');
  };

  const handleSwapSides = (cardId: string) => {
    onChangeCards((prev) =>
      prev.map((c) =>
        c.id === cardId
          ? {
              ...c,
              frontDataUrl: c.backDataUrl,
              backDataUrl: c.frontDataUrl,
              frontFileName: c.backFileName,
              backFileName: c.frontFileName,
            }
          : c
      )
    );
  };

  const handleMoveCard = (idx: number, dir: -1 | 1) => {
    onChangeCards((prev) => {
      const target = idx + dir;
      if (target < 0 || target >= prev.length) return prev;
      const next = [...prev];
      const [moved] = next.splice(idx, 1);
      next.splice(target, 0, moved);
      return next;
    });
  };

  const handleRemoveCard = (cardId: string) => {
    onChangeCards((prev) => prev.filter((c) => c.id !== cardId));
    setVisiblePwdMap((m) => {
      const next = { ...m };
      delete next[cardId];
      return next;
    });
  };

  const handleClearAll = () => {
    setConfirmClearOpen(false);
    onChangeCards([]);
    setVisiblePwdMap({});
    nextCounterRef.current = 1;
    onNotify('info', 'All PAN cards cleared', 'Passwords and temporary image data removed from memory.');
  };

  /* ────── Outputs: Direct Print, Download PDF, Download JPG ────── */
  const qualityLabel =
    appSettings.printQuality === 'standard'
      ? 'Standard Quality'
      : appSettings.printQuality === 'high'
        ? 'High Quality'
        : 'Maximum Quality';

  const buildSheetPayload = () => ({
    paperSize,
    printSides,
    fitMode,
    cardSizeMode,
    marginMm,
    gapMm,
    cards: readyCards.map((c) => ({
      id: c.id,
      label: c.label,
      frontDataUrl: c.frontDataUrl,
      backDataUrl: c.backDataUrl,
      frontWidthMm: c.frontWidthMm,
      frontHeightMm: c.frontHeightMm,
      backWidthMm: c.backWidthMm,
      backHeightMm: c.backHeightMm,
    })),
    printQuality: appSettings.printQuality,
    drawBorder: true,
  });

  const handleDirectPrint = async (allowFallbackToSimplex: boolean, forceDuplicate = false) => {
    if (readyCards.length === 0 || !layoutPlan) {
      onNotify('error', 'No ready PAN cards', 'Unlock or upload at least one PAN card first.');
      return;
    }
    if (!printerName) {
      onNotify('error', 'No printer selected', 'Choose an installed Windows printer first.');
      return;
    }

    setBusyAction('print');
    try {
      const res = await window.epoint.submitPanCardJob({
        ...buildSheetPayload(),
        printerName,
        copies,
        allowFallbackToSimplex,
        forceDuplicate,
      });

      if (res.duplicateWarning && !forceDuplicate) {
        setPendingFallback(allowFallbackToSimplex);
        setDupModalMsg(`${res.message}\n\nSubmit this exact PAN Card Print job again?`);
        return;
      }

      if (res.job.status === 'failed') {
        onNotify('error', 'PAN print failed', res.job.errorMessage || 'Check printer connection.');
      } else {
        setPreviewOpen(false);
        onNotify(
          'success',
          `PAN job queued (${res.job.shortId})`,
          `${readyCards.length} card(s) · ${layoutPlan.pageCount} ${paperSize} page(s). Temporary files auto-deleted.`
        );
        onGoToQueue();
      }
    } catch (err) {
      onNotify('error', 'Direct print error', err instanceof Error ? err.message : undefined);
    } finally {
      setBusyAction(null);
    }
  };

  const handleDownloadPdf = async () => {
    if (readyCards.length === 0 || !layoutPlan) {
      onNotify('error', 'No ready PAN cards', 'Unlock or upload at least one PAN card first.');
      return;
    }
    setBusyAction('pdf');
    try {
      const res = await window.epoint.exportPanPdf(buildSheetPayload());
      if (res.cancelled) return;
      if (res.saved) {
        onNotify(
          'success',
          'PAN PDF saved',
          `${res.cardCount} card(s) · ${res.pages} ${paperSize} page(s) · Lossless PNG${res.dpi ? ` (~${res.dpi} DPI)` : ''} · ${formatBytes(res.byteSizes[0] ?? 0)}`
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

  const handleDownloadJpg = async () => {
    if (readyCards.length === 0 || !layoutPlan) {
      onNotify('error', 'No ready PAN cards', 'Unlock or upload at least one PAN card first.');
      return;
    }
    setBusyAction('jpg');
    try {
      const res = await window.epoint.exportPanJpg(buildSheetPayload());
      if (res.cancelled) return;
      if (res.saved) {
        onNotify(
          'success',
          `Saved ${res.paths.length} PAN card JPG image${res.paths.length === 1 ? '' : 's'}`,
          `${res.cardCount} card(s) · ${res.widthPx}×${res.heightPx} px @ ${res.dpi} DPI`
        );
        if (res.warnings && res.warnings.length > 0) {
          onNotify('warning', 'Source quality notice', res.warnings[0]);
        }
      }
    } catch (err) {
      onNotify('error', 'JPG export failed', err instanceof Error ? err.message : undefined);
    } finally {
      setBusyAction(null);
    }
  };

  return (
    <div className="cp-root">
      {/* Header */}
      <div className="cp-header">
        <div className="cp-brand-row">
          <button type="button" className="btn btn-secondary btn-sm" onClick={onBack}>
            <ArrowLeft size={14} /> Card Print
          </button>
          {logoDataUrl && (
            <img src={logoDataUrl} alt="ePoint Smart Print Portal" className="cp-logo" />
          )}
          <div>
            <div className="cp-brand-pill">ePoint Smart Print Portal</div>
            <h2 className="cp-title">PAN Card Print</h2>
            <div className="cp-subtitle">
              NSDL e-PAN auto extraction (DDMMYYYY unlock), manual crop adjustment, A4 &amp; 4R ({qualityLabel})
            </div>
          </div>
        </div>

        <div className="row wrap" style={{ gap: 8 }}>
          <span className="badge badge-success">{readyCards.length} Ready</span>
          {lockedCards.length > 0 && (
            <span className="badge badge-warning">
              <Lock size={12} /> {lockedCards.length} Locked
            </span>
          )}
        </div>
      </div>

      <div className="cp-workspace-grid">
        {/* LEFT: Upload + Card List */}
        <div className="cp-cards-list">
          <DropZone
            title="Drop NSDL e-PAN PDF(s) or Front/Back Images"
            hint="Each PDF unlocks independently (DOB format: DDMMYYYY) and auto-crops only the Front & Back card body without dotted boundaries."
            buttonLabel="Browse Files"
            acceptExtensions={['.pdf', '.jpg', '.jpeg', '.png']}
            compact={cards.length > 0}
            progress={uploadProgress}
            onPick={() => void handleBrowse()}
            onDropFiles={(paths) => void ingestPaths(paths)}
          />

          <div className="toolbar">
            <div className="toolbar-group">
              <button type="button" className="btn btn-secondary btn-sm" onClick={handleAddEmptyCard}>
                <Plus size={14} /> Add Front / Back Card
              </button>
              {lockedCards.length > 0 && (
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  disabled={processingAll}
                  onClick={() => void handleProcessAll()}
                >
                  <Play size={13} /> {processingAll ? 'Processing All...' : `Process All (${lockedCards.length} Locked)`}
                </button>
              )}
            </div>

            {cards.length > 0 && (
              <button
                type="button"
                className="btn btn-danger btn-sm"
                disabled={busyAction !== null || processingAll}
                onClick={() => {
                  if (appSettings.confirmBeforeClearQueue) setConfirmClearOpen(true);
                  else handleClearAll();
                }}
              >
                <Trash2 size={14} /> Clear All
              </button>
            )}
          </div>

          {cards.length === 0 ? (
            <div className="empty-state">
              <div className="empty-state-icon">
                <IdCard size={28} />
              </div>
              <h3 className="empty-state-title">No PAN cards added yet</h3>
              <p className="empty-state-desc">
                Upload one or multiple NSDL e-PAN PDFs (password-protected or unprotected) or Front &amp; Back images.
                Front and Back cards are extracted automatically with full manual crop control.
              </p>
              <div className="row" style={{ gap: 10 }}>
                <button type="button" className="btn btn-primary" onClick={() => void handleBrowse()}>
                  <FileUp size={15} /> Upload NSDL e-PAN PDF
                </button>
                <button type="button" className="btn btn-secondary" onClick={handleAddEmptyCard}>
                  <Plus size={15} /> Add Empty Card Slot
                </button>
              </div>
            </div>
          ) : (
            cards.map((card, idx) => {
              const isLocked = card.status === 'locked' || card.status === 'unlocking';
              const isVisible = Boolean(visiblePwdMap[card.id]);
              return (
                <div
                  key={card.id}
                  className={`cp-aadhaar-item ${isLocked ? 'locked' : card.status === 'error' ? 'error' : ''}`}
                >
                  <div className="cp-aadhaar-item-head">
                    <div className="row wrap" style={{ gap: 8 }}>
                      <span className="cp-order-badge">#{idx + 1}</span>
                      <input
                        type="text"
                        aria-label={`PAN Card ${idx + 1} label`}
                        className="input"
                        style={{ width: 130, height: 30, fontWeight: 700, padding: '2px 8px' }}
                        value={card.label}
                        onChange={(e) => {
                          const v = e.target.value.slice(0, 40);
                          onChangeCards((prev) => prev.map((c) => (c.id === card.id ? { ...c, label: v } : c)));
                        }}
                      />
                      {card.status === 'ready' && (
                        <span className="badge badge-success">
                          <CheckCircle2 size={12} /> Ready
                        </span>
                      )}
                      {card.status === 'locked' && (
                        <span className="badge badge-warning">
                          <Lock size={12} /> Password Required
                        </span>
                      )}
                      {card.status === 'unlocking' && (
                        <span className="badge badge-info">Unlocking...</span>
                      )}
                      {card.status === 'error' && (
                        <span className="badge badge-danger">
                          <AlertTriangle size={12} /> Error
                        </span>
                      )}
                      {card.status === 'ready' && card.detectionConfidence === 'low' && (
                        <span className="badge badge-warning">Review Crop</span>
                      )}
                      {card.status === 'ready' && card.detectionConfidence === 'manual' && (
                        <span className="badge badge-info">Manual Crop</span>
                      )}
                      {card.sourceKind === 'pdf' && card.pdfFileName && (
                        <span className="muted" style={{ fontSize: 11.5 }} title="Source PDF (not stored in history)">
                          PDF: {card.pdfFileName}
                        </span>
                      )}
                    </div>

                    <div className="row" style={{ gap: 4 }}>
                      {card.status === 'ready' && card.pagePreviewDataUrl && (
                        <button
                          type="button"
                          className={`btn btn-sm ${card.detectionConfidence === 'low' ? 'btn-primary' : 'btn-secondary'}`}
                          onClick={() => setCropCardId(card.id)}
                        >
                          <Crop size={13} /> Adjust Crop
                        </button>
                      )}
                      {card.status === 'ready' && (
                        <button
                          type="button"
                          className="btn btn-secondary btn-sm"
                          title="Swap Front and Back sides"
                          onClick={() => handleSwapSides(card.id)}
                        >
                          <ArrowLeftRight size={13} /> Swap
                        </button>
                      )}
                      {card.sourceKind === 'pdf' && (
                        <button
                          type="button"
                          className="btn btn-secondary btn-sm"
                          onClick={() => void handleReplacePdf(card.id)}
                        >
                          <RefreshCw size={13} /> Replace PDF
                        </button>
                      )}
                      <button
                        type="button"
                        className="btn btn-ghost btn-icon"
                        disabled={idx === 0}
                        title="Move up"
                        onClick={() => handleMoveCard(idx, -1)}
                      >
                        <ArrowUp size={14} />
                      </button>
                      <button
                        type="button"
                        className="btn btn-ghost btn-icon"
                        disabled={idx === cards.length - 1}
                        title="Move down"
                        onClick={() => handleMoveCard(idx, 1)}
                      >
                        <ArrowDown size={14} />
                      </button>
                      <button
                        type="button"
                        className="btn btn-danger btn-icon"
                        title="Remove PAN card"
                        onClick={() => handleRemoveCard(card.id)}
                      >
                        <Trash2 size={14} />
                      </button>
                    </div>
                  </div>

                  {card.status === 'error' && (
                    <div className="alert alert-danger" style={{ fontSize: 12 }}>
                      <AlertTriangle size={15} style={{ flexShrink: 0, marginTop: 1 }} />
                      <span>{card.errorMessage || 'Could not process this PAN PDF.'}</span>
                    </div>
                  )}

                  {isLocked && (
                    <div className="cp-password-box">
                      <div className="row-between wrap" style={{ gap: 8 }}>
                        <div className="fw-bold" style={{ fontSize: 12.5, color: 'var(--brand-navy)' }}>
                          <Lock size={13} style={{ verticalAlign: -2, marginRight: 5 }} />
                          Enter PAN PDF Password (NSDL DOB Format: <span className="mono">DDMMYYYY</span>)
                        </div>
                        <span className="muted" style={{ fontSize: 11 }}>
                          Processed locally · Never saved
                        </span>
                      </div>

                      <div className="cp-pwd-row">
                        <div className="cp-pwd-input-wrap">
                          <input
                            type={isVisible ? 'text' : 'password'}
                            aria-label={`Password for ${card.label}`}
                            className="cp-pwd-input"
                            placeholder="DDMMYYYY"
                            autoComplete="off"
                            spellCheck={false}
                            disabled={card.status === 'unlocking'}
                            value={card.passwordDraft}
                            onChange={(e) => handlePasswordChange(card.id, e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') void unlockOneCard(card);
                            }}
                          />
                          <button
                            type="button"
                            className="cp-pwd-eye"
                            aria-label={isVisible ? 'Hide password' : 'Show password'}
                            onClick={() => setVisiblePwdMap((m) => ({ ...m, [card.id]: !m[card.id] }))}
                          >
                            {isVisible ? <EyeOff size={15} /> : <Eye size={15} />}
                          </button>
                        </div>

                        <button
                          type="button"
                          className="btn btn-primary"
                          disabled={card.status === 'unlocking'}
                          onClick={() => void unlockOneCard(card)}
                        >
                          <Unlock size={14} />
                          {card.status === 'unlocking' ? 'Unlocking...' : 'Unlock PDF'}
                        </button>
                      </div>

                      {card.passwordError && (
                        <div className="alert alert-danger" style={{ fontSize: 12, padding: '8px 10px' }}>
                          <AlertTriangle size={14} style={{ flexShrink: 0, marginTop: 1 }} />
                          <span>{card.passwordError}</span>
                        </div>
                      )}
                    </div>
                  )}

                  {card.status === 'ready' && (
                    <div className="cp-sides-grid">
                      {(['front', 'back'] as const).map((side) => {
                        const url = side === 'front' ? card.frontDataUrl : card.backDataUrl;
                        const fname = side === 'front' ? card.frontFileName : card.backFileName;
                        const dimLabel =
                          side === 'front' && card.frontWidthMm && card.frontHeightMm
                            ? `${card.frontWidthMm.toFixed(1)} × ${card.frontHeightMm.toFixed(1)} mm`
                            : side === 'back' && card.backWidthMm && card.backHeightMm
                              ? `${card.backWidthMm.toFixed(1)} × ${card.backHeightMm.toFixed(1)} mm`
                              : `${PAN_CR80_WIDTH_MM} × ${PAN_CR80_HEIGHT_MM} mm`;
                        return (
                          <div key={side} className="cp-side-card">
                            <div className="cp-side-header">
                              <span>{card.label} · {side === 'front' ? 'Front Side' : 'Back Side'}</span>
                              <span>{dimLabel}</span>
                            </div>
                            <div
                              className={`cp-side-preview ${fitMode === 'cover' ? 'cover' : ''}`}
                              style={{ aspectRatio: `${PAN_CR80_WIDTH_MM} / ${PAN_CR80_HEIGHT_MM}` }}
                            >
                              {url ? (
                                <img src={url} alt={`${card.label} ${side}`} />
                              ) : (
                                <div className="cp-side-empty">
                                  <span>No {side} image yet</span>
                                  <button
                                    type="button"
                                    className="btn btn-secondary btn-sm"
                                    onClick={() => void handleReplaceSide(card.id, side)}
                                  >
                                    <FileUp size={13} /> Upload {side === 'front' ? 'Front' : 'Back'}
                                  </button>
                                </div>
                              )}
                            </div>
                            <div className="cp-side-actions">
                              <span className="cp-side-filename" title={fname || ''}>
                                {fname || 'Empty'}
                              </span>
                              <button
                                type="button"
                                className="btn btn-secondary btn-sm"
                                onClick={() => void handleReplaceSide(card.id, side)}
                              >
                                Replace {side === 'front' ? 'Front' : 'Back'}
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>

        {/* RIGHT: Print Settings & Outputs */}
        <div className="card cp-sidebar-card">
          <div>
            <h3 className="card-title">Print Settings &amp; Outputs</h3>
            <div className="card-subtitle">
              {qualityLabel} NSDL e-PAN card printing (CR80 ID-1 or original detected size)
            </div>
          </div>

          <div className="field">
            <span className="field-label">Paper Size</span>
            <select
              className="select"
              value={paperSize}
              onChange={(e) => handlePaperSizeChange(e.target.value as CardPaperSize)}
            >
              <option value="A4">{PAN_PAPER_SPECS.A4.label}</option>
              <option value="4R">{PAN_PAPER_SPECS['4R'].label}</option>
            </select>
          </div>

          <div className="field">
            <span className="field-label">Card Size</span>
            <div className="segmented" style={{ width: '100%' }}>
              <button
                type="button"
                style={{ flex: 1 }}
                className={cardSizeMode === 'cr80' ? 'active' : ''}
                onClick={() => setCardSizeMode('cr80')}
              >
                CR80 (85.6×54)
              </button>
              <button
                type="button"
                style={{ flex: 1 }}
                className={cardSizeMode === 'original' ? 'active' : ''}
                onClick={() => setCardSizeMode('original')}
              >
                Original Size
              </button>
            </div>
          </div>

          <div className="grid-2" style={{ gap: 10 }}>
            <div className="field">
              <span className="field-label">Margin (mm)</span>
              <input
                type="number"
                className="input"
                min={2}
                max={25}
                step={0.5}
                value={marginMm}
                onChange={(e) =>
                  setMarginMm(Math.max(2, Math.min(25, Number(e.target.value) || PAN_PAPER_SPECS[paperSize].defaultMarginMm)))
                }
              />
            </div>
            <div className="field">
              <span className="field-label">Spacing (mm)</span>
              <input
                type="number"
                className="input"
                min={0}
                max={25}
                step={0.5}
                value={gapMm}
                onChange={(e) =>
                  setGapMm(Math.max(0, Math.min(25, Number(e.target.value) || 0)))
                }
              />
            </div>
          </div>

          <div className="field">
            <span className="field-label">Print Sides</span>
            <div className="segmented" style={{ width: '100%' }}>
              <button
                type="button"
                style={{ flex: 1 }}
                className={printSides === 'single' ? 'active' : ''}
                onClick={() => setPrintSides('single')}
              >
                Single Side
              </button>
              <button
                type="button"
                style={{ flex: 1 }}
                className={printSides === 'duplex' ? 'active' : ''}
                onClick={() => setPrintSides('duplex')}
              >
                Both Sides (Duplex)
              </button>
            </div>
          </div>

          <div className="field">
            <span className="field-label">Card Fit Mode</span>
            <div className="segmented" style={{ width: '100%' }}>
              <button
                type="button"
                style={{ flex: 1 }}
                className={fitMode === 'contain' ? 'active' : ''}
                onClick={() => setFitMode('contain')}
              >
                Keep Proportions
              </button>
              <button
                type="button"
                style={{ flex: 1 }}
                className={fitMode === 'cover' ? 'active' : ''}
                onClick={() => setFitMode('cover')}
              >
                Fill Card Box
              </button>
            </div>
          </div>

          <div className="kv-grid" style={{ gridTemplateColumns: '105px 1fr', fontSize: 12 }}>
            <div className="kv-key">Ready Cards</div>
            <div className="kv-val fw-bold">{readyCards.length}</div>
            <div className="kv-key">Output Size</div>
            <div className="kv-val fw-bold">
              {layoutPlan ? `${layoutPlan.cardWidthMm} × ${layoutPlan.cardHeightMm} mm` : '—'}
            </div>
            <div className="kv-key">Output Pages</div>
            <div className="kv-val fw-bold">{layoutPlan?.pageCount ?? 0}</div>
            <div className="kv-key">Per Sheet</div>
            <div className="kv-val">{layoutPlan ? `${layoutPlan.cardsPerSheet} card(s)` : '—'}</div>
          </div>

          <div className="pp-divider" />

          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            <button
              type="button"
              className="btn btn-primary btn-lg"
              disabled={!layoutPlan || busyAction !== null}
              onClick={() => setPreviewOpen(true)}
            >
              <Printer size={16} />
              {busyAction === 'print' ? 'Submitting to Printer...' : 'Direct Print'}
            </button>
            <button
              type="button"
              className="btn btn-secondary"
              disabled={!layoutPlan || busyAction !== null}
              onClick={() => void handleDownloadPdf()}
            >
              <FileDown size={15} />
              {busyAction === 'pdf' ? 'Generating PDF...' : 'Download PDF'}
            </button>
            <button
              type="button"
              className="btn btn-secondary"
              disabled={!layoutPlan || busyAction !== null}
              onClick={() => void handleDownloadJpg()}
            >
              <ImageDown size={15} />
              {busyAction === 'jpg' ? 'Exporting Front/Back JPG...' : 'Download JPG'}
            </button>
          </div>

          <div className="alert alert-success" style={{ fontSize: 11.5 }}>
            <ShieldCheck size={16} style={{ flexShrink: 0, marginTop: 1 }} />
            <span>
              <strong>Local &amp; Private:</strong> PDFs unlock locally in memory. Passwords and PAN numbers are never stored or logged. Temporary print files are deleted right after spooling.
            </span>
          </div>
        </div>
      </div>

      {/* Manual Crop Adjustment Modal */}
      <PanCropModal
        open={cropCard !== null}
        card={cropCard}
        onApply={handleApplyManualCrop}
        onClose={() => setCropCardId(null)}
      />

      {/* Print Preview Modal */}
      <PanPrintPreviewModal
        open={previewOpen}
        layout={layoutPlan}
        fitMode={fitMode}
        printers={printers}
        printerName={printerName}
        copies={copies}
        printing={busyAction === 'print'}
        onChangePrinter={setPrinterName}
        onChangeCopies={setCopies}
        onConfirmPrint={(fallback) => void handleDirectPrint(fallback, false)}
        onClose={() => setPreviewOpen(false)}
      />

      {/* Clear All Confirmation */}
      <ConfirmModal
        open={confirmClearOpen}
        title="Clear All PAN Cards"
        message={`Remove all ${cards.length} PAN card(s) and clear any entered passwords from memory? Original files on disk are untouched.`}
        confirmLabel="Clear All"
        danger
        onConfirm={handleClearAll}
        onCancel={() => setConfirmClearOpen(false)}
      />

      {/* Duplicate Print Guard */}
      <ConfirmModal
        open={dupModalMsg !== null}
        title="Duplicate PAN Card Print Job"
        message={dupModalMsg ?? ''}
        confirmLabel="Print Again"
        onConfirm={() => {
          setDupModalMsg(null);
          void handleDirectPrint(pendingFallback, true);
        }}
        onCancel={() => setDupModalMsg(null)}
      />
    </div>
  );
};
