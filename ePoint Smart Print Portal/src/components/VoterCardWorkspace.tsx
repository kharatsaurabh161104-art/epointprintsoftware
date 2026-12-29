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
  ImageDown,
  Lock,
  Plus,
  Printer,
  ShieldCheck,
  Trash2,
  Unlock,
  Vote,
} from 'lucide-react';
import type {
  AppSettings,
  CardFitMode,
  CardPaperSize,
  NormalizedRect,
  PrinterInfo,
  PrintSides,
  VoterCardItem,
  VoterCardSizeMode,
} from '../types';
import {
  buildVoterLayout,
  VOTER_CR80_HEIGHT_MM,
  VOTER_CR80_WIDTH_MM,
  VOTER_PAPER_SPECS,
} from '../utils/voterLayout';
import {
  checkVoterPasswordInput,
  probeOrExtractVoterPdf,
  unlockAndExtractVoterPdf,
  VoterUnlockError,
} from '../utils/voterPdf';
import { loadCardImageDataUrl } from '../utils/aadhaarPdf';
import { formatBytes, makeClientId } from '../utils/format';
import { DropZone } from './DropZone';
import { ConfirmModal } from './ConfirmModal';
import { VoterCropModal } from './VoterCropModal';
import { VoterPrintPreviewModal } from './VoterPrintPreviewModal';
import type { ToastType } from '../hooks/useToast';

interface VoterCardWorkspaceProps {
  logoDataUrl: string | null;
  cards: VoterCardItem[];
  onChangeCards: React.Dispatch<React.SetStateAction<VoterCardItem[]>>;
  printers: PrinterInfo[];
  appSettings: AppSettings;
  onBack: () => void;
  onNotify: (type: ToastType, title: string, message?: string) => void;
  onGoToQueue: () => void;
}

export const VoterCardWorkspace: React.FC<VoterCardWorkspaceProps> = ({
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
  const [cardSizeMode, setCardSizeMode] = useState<VoterCardSizeMode>('cr80');
  const [marginMm, setMarginMm] = useState<number>(VOTER_PAPER_SPECS.A4.defaultMarginMm);
  const [gapMm, setGapMm] = useState<number>(VOTER_PAPER_SPECS.A4.defaultGapMm);
  const [printerName, setPrinterName] = useState('');
  const [copies, setCopies] = useState(1);

  const [uploadProgress, setUploadProgress] = useState({ active: false, done: 0, total: 0, label: '' });
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [unlockingId, setUnlockingId] = useState<string | null>(null);
  const [showPwdMap, setShowPwdMap] = useState<Record<string, boolean>>({});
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

  // Clear any ephemeral password drafts if the workspace unmounts
  useEffect(() => {
    return () => {
      onChangeCards((prev) => prev.map((c) => (c.passwordDraft ? { ...c, passwordDraft: '' } : c)));
    };
  }, [onChangeCards]);

  const handlePaperSizeChange = (nextPaper: CardPaperSize) => {
    setPaperSize(nextPaper);
    setMarginMm(VOTER_PAPER_SPECS[nextPaper].defaultMarginMm);
    setGapMm(VOTER_PAPER_SPECS[nextPaper].defaultGapMm);
  };

  const readyCards = useMemo(
    () => cards.filter((c) => c.status === 'ready' && (c.frontDataUrl || c.backDataUrl)),
    [cards]
  );
  const cropCard = useMemo(
    () => (cropCardId ? cards.find((c) => c.id === cropCardId) ?? null : null),
    [cropCardId, cards]
  );

  const layoutPlan = useMemo(() => {
    if (readyCards.length === 0) return null;
    return buildVoterLayout(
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

  const makeLabel = () => `Voter ID ${nextCounterRef.current++}`;

  const qualityLabel =
    appSettings.printQuality === 'standard'
      ? 'Standard Quality'
      : appSettings.printQuality === 'high'
        ? 'High Quality'
        : 'Maximum Quality';

  /* ────── Add e-EPIC PDF(s) or Front/Back Image(s) ────── */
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

      setUploadProgress({ active: true, done: 0, total: totalWork, label: 'Loading Voter ID cards...' });
      let done = 0;
      const newItems: VoterCardItem[] = [];
      let extractedCount = 0;
      let lockedCount = 0;
      let lowConfCount = 0;
      let errorCount = 0;

      try {
        for (const pdfPath of pdfPaths) {
          const baseName = pdfPath.split(/[\\/]/).pop() || 'e-epic.pdf';
          const label = makeLabel();
          setUploadProgress({ active: true, done, total: totalWork, label: `Checking ${baseName}...` });

          try {
            const probe = await probeOrExtractVoterPdf(pdfPath);
            if (probe.status === 'needs_password') {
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
                isPasswordProtected: true,
                passwordDraft: '',
                status: 'needs_password',
                errorMessage: null,
              });
            } else {
              const ex = probe.result;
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
                isPasswordProtected: false,
                passwordDraft: '',
                status: 'ready',
                errorMessage: null,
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
              isPasswordProtected: false,
              passwordDraft: '',
              status: 'error',
              errorMessage: err instanceof Error ? err.message : 'Unable to extract Voter ID PDF.',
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
              isPasswordProtected: false,
              passwordDraft: '',
              status: 'ready',
              errorMessage: null,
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
        if (lockedCount > 0) parts.push(`${lockedCount} password required`);
        if (lowConfCount > 0) parts.push(`${lowConfCount} review crop`);
        if (errorCount > 0) parts.push(`${errorCount} error`);
        onNotify(
          'success',
          `Added ${newItems.length} Voter ID card${newItems.length === 1 ? '' : 's'}`,
          parts.join(' · ')
        );
      }
    },
    [onChangeCards, onNotify]
  );

  const handleBrowse = async () => {
    const paths = await window.epoint.pickVoterFiles();
    await ingestPaths(paths);
  };

  const handleUnlockCard = async (card: VoterCardItem) => {
    if (!card.pdfPath) return;
    const check = checkVoterPasswordInput(card.passwordDraft);
    if (!check.ok) {
      onChangeCards((prev) =>
        prev.map((c) => (c.id === card.id ? { ...c, errorMessage: check.message } : c))
      );
      return;
    }

    setUnlockingId(card.id);
    onChangeCards((prev) =>
      prev.map((c) => (c.id === card.id ? { ...c, errorMessage: null } : c))
    );
    try {
      const ex = await unlockAndExtractVoterPdf(card.pdfPath, check.value);
      onChangeCards((prev) =>
        prev.map((c) =>
          c.id === card.id
            ? {
                ...c,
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
                passwordDraft: '', // clear password immediately after unlock!
                status: 'ready',
                errorMessage: null,
              }
            : c
        )
      );
      setShowPwdMap((prev) => {
        const next = { ...prev };
        delete next[card.id];
        return next;
      });
      onNotify('success', `${card.label} unlocked`, 'Front & Back extracted locally. Password cleared from memory.');
    } catch (err) {
      const msg =
        err instanceof VoterUnlockError
          ? err.message
          : 'Unable to unlock this PDF. Check the password and retry.';
      onChangeCards((prev) =>
        prev.map((c) => (c.id === card.id ? { ...c, errorMessage: msg } : c))
      );
    } finally {
      setUnlockingId(null);
    }
  };

  const handleAddEmptyCard = () => {
    const item: VoterCardItem = {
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
      isPasswordProtected: false,
      passwordDraft: '',
      status: 'ready',
      errorMessage: null,
    };
    onChangeCards((prev) => [...prev, item]);
  };

  const handleReplacePdf = async (cardId: string) => {
    const pdfPath = await window.epoint.pickSingleVoterPdf();
    if (!pdfPath) return;
    const baseName = pdfPath.split(/[\\/]/).pop() || 'e-epic.pdf';
    try {
      const probe = await probeOrExtractVoterPdf(pdfPath);
      if (probe.status === 'needs_password') {
        onChangeCards((prev) =>
          prev.map((c) =>
            c.id === cardId
              ? {
                  ...c,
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
                  isPasswordProtected: true,
                  passwordDraft: '',
                  status: 'needs_password',
                  errorMessage: null,
                }
              : c
          )
        );
        onNotify('info', 'Password required', `${baseName} is protected. Enter its password to unlock.`);
      } else {
        const ex = probe.result;
        onChangeCards((prev) =>
          prev.map((c) =>
            c.id === cardId
              ? {
                  ...c,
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
                  isPasswordProtected: false,
                  passwordDraft: '',
                  status: 'ready',
                  errorMessage: null,
                }
              : c
          )
        );
        onNotify('success', 'Voter ID PDF replaced', baseName);
      }
    } catch (err) {
      onNotify('error', 'Failed to replace PDF', err instanceof Error ? err.message : undefined);
    }
  };

  const handleReplaceSide = async (cardId: string, side: 'front' | 'back') => {
    const imgPath = await window.epoint.pickSingleCardImage();
    if (!imgPath) return;
    const fileName = imgPath.split(/[\\/]/).pop() || `${side}.jpg`;
    try {
      const dataUrl = await loadCardImageDataUrl(imgPath);
      onChangeCards((prev) =>
        prev.map((c) =>
          c.id === cardId
            ? {
                ...c,
                status: 'ready',
                errorMessage: null,
                ...(side === 'front'
                  ? { frontDataUrl: dataUrl, frontFileName: fileName }
                  : { backDataUrl: dataUrl, backFileName: fileName }),
              }
            : c
        )
      );
      onNotify('success', `Replaced ${side === 'front' ? 'Front' : 'Back'} side`, fileName);
    } catch (err) {
      onNotify('error', 'Failed to load image', err instanceof Error ? err.message : undefined);
    }
  };

  const handleRemoveSide = (cardId: string, side: 'front' | 'back') => {
    onChangeCards((prev) =>
      prev.map((c) =>
        c.id === cardId
          ? {
              ...c,
              ...(side === 'front'
                ? { frontDataUrl: null, frontFileName: null }
                : { backDataUrl: null, backFileName: null }),
            }
          : c
      )
    );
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
              frontCropRect: frontRect,
              backCropRect: backRect,
              frontDataUrl: cropped.frontDataUrl,
              backDataUrl: cropped.backDataUrl,
              frontWidthMm: cropped.frontWidthMm,
              frontHeightMm: cropped.frontHeightMm,
              backWidthMm: cropped.backWidthMm,
              backHeightMm: cropped.backHeightMm,
              frontFileName: 'Front (manual crop)',
              backFileName: 'Back (manual crop)',
              detectionConfidence: 'manual',
              status: 'ready',
            }
          : c
      )
    );
    onNotify('success', 'Crop updated', 'Front and Back sides re-cropped from page preview.');
  };

  const handleMoveCard = (idx: number, dir: -1 | 1) => {
    onChangeCards((prev) => {
      const target = idx + dir;
      if (target < 0 || target >= prev.length) return prev;
      const copy = [...prev];
      const [moved] = copy.splice(idx, 1);
      copy.splice(target, 0, moved);
      return copy;
    });
  };

  const handleRemoveCard = (cardId: string) => {
    onChangeCards((prev) => prev.filter((c) => c.id !== cardId));
  };

  const handleClearAll = () => {
    setConfirmClearOpen(false);
    onChangeCards([]);
    setShowPwdMap({});
    nextCounterRef.current = 1;
    onNotify('info', 'Cleared all Voter ID cards', 'Workspace reset cleanly.');
  };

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
      onNotify('error', 'No ready Voter ID cards', 'Upload at least one e-EPIC PDF or image first.');
      return;
    }
    if (!printerName) {
      onNotify('error', 'No printer selected', 'Choose an installed Windows printer first.');
      return;
    }

    setBusyAction('print');
    try {
      const res = await window.epoint.submitVoterIdJob({
        ...buildSheetPayload(),
        printerName,
        copies,
        allowFallbackToSimplex,
        forceDuplicate,
      });

      if (res.duplicateWarning && !forceDuplicate) {
        setPendingFallback(allowFallbackToSimplex);
        setDupModalMsg(`${res.message}\n\nSubmit this exact Voter ID Card Print job again?`);
        return;
      }

      if (res.job.status === 'failed') {
        onNotify('error', 'Voter ID print failed', res.job.errorMessage || 'Check printer connection.');
      } else {
        setPreviewOpen(false);
        onNotify(
          'success',
          `Voter ID job queued (${res.job.shortId})`,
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
      onNotify('error', 'No ready Voter ID cards', 'Upload at least one Voter ID card first.');
      return;
    }
    setBusyAction('pdf');
    try {
      const res = await window.epoint.exportVoterPdf(buildSheetPayload());
      if (res.cancelled) return;
      if (res.saved) {
        onNotify(
          'success',
          'Voter ID PDF saved',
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
      onNotify('error', 'No ready Voter ID cards', 'Upload at least one Voter ID card first.');
      return;
    }
    setBusyAction('jpg');
    try {
      const res = await window.epoint.exportVoterJpg(buildSheetPayload());
      if (res.cancelled) return;
      if (res.saved) {
        onNotify(
          'success',
          `Saved ${res.paths.length} Voter ID JPG image${res.paths.length === 1 ? '' : 's'}`,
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
            <h2 className="cp-title">Voter ID Card Print</h2>
            <div className="cp-subtitle">
              Automatic e-EPIC upper-left Front &amp; upper-right Back extraction, manual crop, A4 &amp; 4R ({qualityLabel})
            </div>
          </div>
        </div>

        <div className="row wrap" style={{ gap: 8 }}>
          <span className="badge badge-success">{readyCards.length} Ready</span>
        </div>
      </div>

      <div className="cp-workspace-grid">
        {/* LEFT: Upload + Card List */}
        <div className="cp-cards-list">
          <DropZone
            title="Upload e-EPIC Voter ID PDF(s) or Front / Back Images"
            hint="Drag & drop single or multiple e-EPIC PDFs or JPG/PNG images. Extracts only the upper Front & Back cards — lower QR & instructions are excluded automatically."
            buttonLabel="Browse Voter ID Files"
            acceptExtensions={['.pdf', '.jpg', '.jpeg', '.png']}
            compact={cards.length > 0}
            progress={uploadProgress}
            onPick={() => void handleBrowse()}
            onDropFiles={(paths, rejected) => {
              if (rejected.length > 0) {
                onNotify('warning', 'Unsupported files skipped', `Skipped ${rejected.length} file(s).`);
              }
              void ingestPaths(paths);
            }}
          />

          <div className="toolbar" style={{ padding: '8px 12px' }}>
            <div className="row wrap" style={{ gap: 8 }}>
              <button type="button" className="btn btn-secondary btn-sm" onClick={handleAddEmptyCard}>
                <Plus size={14} /> Add Manual Card Set
              </button>
              <button
                type="button"
                className="btn btn-danger btn-sm"
                disabled={cards.length === 0}
                onClick={() => setConfirmClearOpen(true)}
              >
                <Trash2 size={14} /> Clear All
              </button>
            </div>
            <span className="muted" style={{ fontSize: 12 }}>
              {cards.length} card set{cards.length === 1 ? '' : 's'}
            </span>
          </div>

          {cards.length === 0 ? (
            <div className="empty-state">
              <div className="empty-state-icon">
                <Vote size={28} />
              </div>
              <h3 className="empty-state-title">No Voter ID cards loaded</h3>
              <p className="empty-state-desc">
                Upload one or more e-EPIC PDFs or Front/Back images above. Normal PDFs extract immediately with no password prompt; protected PDFs prompt individually.
              </p>
              <button type="button" className="btn btn-primary" onClick={() => void handleBrowse()}>
                Choose Voter ID PDF or Images
              </button>
            </div>
          ) : (
            cards.map((card, idx) => {
              const showCropReview = card.detectionConfidence === 'low';
              const showPwd = Boolean(showPwdMap[card.id]);
              return (
                <div key={card.id} className="cp-card-item">
                  <div className="cp-card-head">
                    <div className="row" style={{ gap: 8, minWidth: 0, flex: 1 }}>
                      <span className="order-pill">#{idx + 1}</span>
                      <div style={{ minWidth: 0 }}>
                        <div style={{ fontWeight: 700, color: 'var(--brand-navy)', fontSize: 13.5 }}>
                          {card.label}
                          {card.pdfFileName && (
                            <span className="muted" style={{ fontWeight: 500, fontSize: 11.5, marginLeft: 8 }}>
                              {card.pdfFileName}
                            </span>
                          )}
                        </div>
                        <div className="row wrap" style={{ gap: 6, marginTop: 2 }}>
                          {card.status === 'ready' && (
                            <span className="badge badge-success">
                              <CheckCircle2 size={11} /> Ready
                            </span>
                          )}
                          {card.status === 'needs_password' && (
                            <span className="badge badge-warning">
                              <Lock size={11} /> Password Required
                            </span>
                          )}
                          {card.status === 'error' && (
                            <span className="badge badge-danger">
                              <AlertTriangle size={11} /> Error
                            </span>
                          )}
                          {card.detectionConfidence === 'high' && (
                            <span className="badge badge-info">Auto-Extracted</span>
                          )}
                          {card.detectionConfidence === 'manual' && (
                            <span className="badge badge-info">Manual Crop</span>
                          )}
                          {showCropReview && (
                            <span className="badge badge-warning">
                              <AlertTriangle size={11} /> Verify Crop
                            </span>
                          )}
                        </div>
                      </div>
                    </div>

                    <div className="row wrap" style={{ gap: 4 }}>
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
                      {card.pagePreviewDataUrl && (
                        <button
                          type="button"
                          className={`btn btn-sm ${showCropReview ? 'btn-primary' : 'btn-secondary'}`}
                          onClick={() => setCropCardId(card.id)}
                        >
                          <Crop size={13} /> Adjust Crop
                        </button>
                      )}
                      {card.sourceKind === 'pdf' && (
                        <button
                          type="button"
                          className="btn btn-secondary btn-sm"
                          onClick={() => void handleReplacePdf(card.id)}
                        >
                          <FileUp size={13} /> Replace PDF
                        </button>
                      )}
                      {card.status === 'ready' && (
                        <button
                          type="button"
                          className="btn btn-ghost btn-icon"
                          title="Swap Front & Back"
                          onClick={() => handleSwapSides(card.id)}
                        >
                          <ArrowLeftRight size={14} />
                        </button>
                      )}
                      <button
                        type="button"
                        className="btn btn-danger btn-icon"
                        title="Remove card"
                        onClick={() => handleRemoveCard(card.id)}
                      >
                        <Trash2 size={14} />
                      </button>
                    </div>
                  </div>

                  {/* Per-file password prompt ONLY when this specific PDF is encrypted */}
                  {card.status === 'needs_password' ? (
                    <div className="cp-pwd-box">
                      <div style={{ fontSize: 12.5, fontWeight: 600, color: 'var(--brand-navy)' }}>
                        This Voter ID PDF is password-protected. Enter its password to unlock locally (never saved):
                      </div>
                      <div className="row wrap" style={{ gap: 8 }}>
                        <div style={{ position: 'relative', flex: '1 1 200px', maxWidth: 280 }}>
                          <input
                            type={showPwd ? 'text' : 'password'}
                            className="input"
                            style={{ paddingRight: 36 }}
                            placeholder="PDF password"
                            value={card.passwordDraft}
                            onChange={(e) => {
                              const val = e.target.value;
                              onChangeCards((prev) =>
                                prev.map((c) =>
                                  c.id === card.id ? { ...c, passwordDraft: val, errorMessage: null } : c
                                )
                              );
                            }}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') void handleUnlockCard(card);
                            }}
                          />
                          <button
                            type="button"
                            className="btn btn-ghost btn-icon"
                            style={{ position: 'absolute', right: 2, top: '50%', transform: 'translateY(-50%)', height: 28, width: 28 }}
                            title={showPwd ? 'Hide password' : 'Show password'}
                            onClick={() => setShowPwdMap((prev) => ({ ...prev, [card.id]: !prev[card.id] }))}
                          >
                            {showPwd ? <EyeOff size={14} /> : <Eye size={14} />}
                          </button>
                        </div>
                        <button
                          type="button"
                          className="btn btn-primary btn-sm"
                          disabled={unlockingId === card.id}
                          onClick={() => void handleUnlockCard(card)}
                        >
                          <Unlock size={14} /> {unlockingId === card.id ? 'Unlocking...' : 'Unlock PDF'}
                        </button>
                      </div>
                      {card.errorMessage && (
                        <div style={{ fontSize: 12, color: 'var(--danger)', fontWeight: 600 }}>
                          {card.errorMessage}
                        </div>
                      )}
                    </div>
                  ) : card.status === 'error' ? (
                    <div className="alert alert-danger" style={{ fontSize: 12 }}>
                      <AlertTriangle size={15} style={{ flexShrink: 0 }} />
                      <span>{card.errorMessage || 'Unable to process this Voter ID PDF.'}</span>
                    </div>
                  ) : (
                    <div className="cp-sides-grid">
                      {(['front', 'back'] as const).map((side) => {
                        const dataUrl = side === 'front' ? card.frontDataUrl : card.backDataUrl;
                        const fileName = side === 'front' ? card.frontFileName : card.backFileName;
                        const sideLabel = side === 'front' ? 'Front Side' : 'Back Side';
                        return (
                          <div key={side} className="cp-side-box">
                            <div className="row-between">
                              <span className="field-label">{sideLabel}</span>
                              {dataUrl && (
                                <button
                                  type="button"
                                  className="btn btn-ghost btn-sm"
                                  style={{ height: 22, padding: '0 6px', fontSize: 11 }}
                                  onClick={() => handleRemoveSide(card.id, side)}
                                >
                                  Clear
                                </button>
                              )}
                            </div>
                            <div className="cp-side-preview">
                              {dataUrl ? (
                                <img src={dataUrl} alt={`${card.label} ${sideLabel}`} />
                              ) : (
                                <div className="muted" style={{ fontSize: 11.5 }}>
                                  No {sideLabel.toLowerCase()} image
                                </div>
                              )}
                            </div>
                            <div className="row-between" style={{ gap: 6 }}>
                              <span
                                className="muted"
                                style={{ fontSize: 11, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}
                                title={fileName || ''}
                              >
                                {fileName || 'Empty slot'}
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
              {qualityLabel} Voter ID card printing (CR80 ID-1 standard or proportional original ratio)
            </div>
          </div>

          <div className="field">
            <span className="field-label">Paper Size</span>
            <select
              className="select"
              value={paperSize}
              onChange={(e) => handlePaperSizeChange(e.target.value as CardPaperSize)}
            >
              <option value="A4">{VOTER_PAPER_SPECS.A4.label}</option>
              <option value="4R">{VOTER_PAPER_SPECS['4R'].label}</option>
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
                CR80 ({VOTER_CR80_WIDTH_MM}×{Math.round(VOTER_CR80_HEIGHT_MM)})
              </button>
              <button
                type="button"
                style={{ flex: 1 }}
                className={cardSizeMode === 'original' ? 'active' : ''}
                onClick={() => setCardSizeMode('original')}
              >
                Original Ratio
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
                  setMarginMm(Math.max(2, Math.min(25, Number(e.target.value) || VOTER_PAPER_SPECS[paperSize].defaultMarginMm)))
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
              <strong>Local &amp; Private:</strong> Processed strictly on this PC. Passwords, EPIC numbers, and personal info are never stored or logged.
            </span>
          </div>
        </div>
      </div>

      {/* Manual Crop Adjustment Modal */}
      <VoterCropModal
        open={cropCard !== null}
        card={cropCard}
        onApply={handleApplyManualCrop}
        onClose={() => setCropCardId(null)}
      />

      {/* Print Preview Modal */}
      <VoterPrintPreviewModal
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
        title="Clear All Voter ID Cards"
        message={`Remove all ${cards.length} Voter ID card(s) from this session? Original files on disk remain untouched.`}
        confirmLabel="Clear All"
        danger
        onConfirm={handleClearAll}
        onCancel={() => setConfirmClearOpen(false)}
      />

      {/* Duplicate Print Guard */}
      <ConfirmModal
        open={dupModalMsg !== null}
        title="Duplicate Voter ID Print Job"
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
