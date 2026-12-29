import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowDown,
  ArrowLeft,
  ArrowLeftRight,
  ArrowUp,
  CheckCircle2,
  CreditCard,
  Eye,
  EyeOff,
  FileDown,
  FileUp,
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
  AadhaarCardItem,
  AppSettings,
  CardFitMode,
  CardPaperSize,
  PrinterInfo,
  PrintSides,
} from '../types';
import {
  AADHAAR_CARD_HEIGHT_MM,
  AADHAAR_CARD_WIDTH_MM,
  buildAadhaarLayout,
  CARD_PAPER_SPECS,
} from '../utils/aadhaarLayout';
import {
  AadhaarUnlockError,
  loadCardImageDataUrl,
  normalizeAadhaarPassword,
  probeOrExtractAadhaarPdf,
  unlockAndExtractAadhaarPdf,
  validateAadhaarPassword,
} from '../utils/aadhaarPdf';
import { formatBytes, makeClientId } from '../utils/format';
import { DropZone } from './DropZone';
import { ConfirmModal } from './ConfirmModal';
import { AadhaarPrintPreviewModal } from './AadhaarPrintPreviewModal';
import type { ToastType } from '../hooks/useToast';

interface AadhaarCardWorkspaceProps {
  logoDataUrl: string | null;
  cards: AadhaarCardItem[];
  onChangeCards: React.Dispatch<React.SetStateAction<AadhaarCardItem[]>>;
  printers: PrinterInfo[];
  appSettings: AppSettings;
  onBack: () => void;
  onNotify: (type: ToastType, title: string, message?: string) => void;
  onGoToQueue: () => void;
}

export const AadhaarCardWorkspace: React.FC<AadhaarCardWorkspaceProps> = ({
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
  const [printerName, setPrinterName] = useState('');
  const [copies, setCopies] = useState(1);

  const [visiblePwdMap, setVisiblePwdMap] = useState<Record<string, boolean>>({});
  const [uploadProgress, setUploadProgress] = useState({ active: false, done: 0, total: 0, label: '' });
  const [processingAll, setProcessingAll] = useState(false);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [previewOpen, setPreviewOpen] = useState(false);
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

  const readyCards = useMemo(
    () => cards.filter((c) => c.status === 'ready' && (c.frontDataUrl || c.backDataUrl)),
    [cards]
  );
  const lockedCards = useMemo(
    () => cards.filter((c) => c.status === 'locked' && c.pdfPath),
    [cards]
  );

  const layoutPlan = useMemo(() => {
    if (readyCards.length === 0) return null;
    return buildAadhaarLayout(
      paperSize,
      printSides,
      readyCards.map((c) => ({
        id: c.id,
        label: c.label,
        frontDataUrl: c.frontDataUrl,
        backDataUrl: c.backDataUrl,
      }))
    );
  }, [readyCards, paperSize, printSides]);

  const makeLabel = () => {
    const num = nextCounterRef.current++;
    return `Aadhaar ${num}`;
  };

  /* ────── Add PDF(s) or Front/Back Image(s) ────── */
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

      setUploadProgress({ active: true, done: 0, total: totalWork, label: 'Loading Aadhaar files...' });
      let done = 0;
      const newItems: AadhaarCardItem[] = [];
      let lockedCount = 0;
      let extractedCount = 0;
      let errorCount = 0;

      try {
        // 1. Each PDF becomes its own separate Aadhaar Card entry (never mixed!)
        for (const pdfPath of pdfPaths) {
          const baseName = pdfPath.split(/[\\/]/).pop() || 'aadhaar.pdf';
          setUploadProgress({ active: true, done, total: totalWork, label: `Inspecting ${baseName}...` });
          const label = makeLabel();
          try {
            const probe = await probeOrExtractAadhaarPdf(pdfPath);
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
                status: 'locked',
                errorMessage: null,
                passwordDraft: '',
                passwordError: null,
              });
            } else {
              extractedCount++;
              newItems.push({
                id: makeClientId(),
                label,
                sourceKind: 'pdf',
                pdfPath,
                pdfFileName: baseName,
                frontFileName: 'Front (extracted)',
                backFileName: 'Back (extracted)',
                frontDataUrl: probe.frontDataUrl,
                backDataUrl: probe.backDataUrl,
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
              status: 'error',
              errorMessage: err instanceof Error ? err.message : 'Unable to read Aadhaar PDF.',
              passwordDraft: '',
              passwordError: null,
            });
          }
          done++;
          setUploadProgress({ active: true, done, total: totalWork, label: `Processed ${done} / ${totalWork}` });
        }

        // 2. Uploaded image files pair strictly in order: (0,1) -> Card A, (2,3) -> Card B, ...
        for (let i = 0; i < imagePaths.length; i += 2) {
          const frontPath = imagePaths[i];
          const backPath = imagePaths[i + 1] ?? null;
          const frontName = frontPath.split(/[\\/]/).pop() || 'front.jpg';
          const backName = backPath ? backPath.split(/[\\/]/).pop() || 'back.jpg' : null;
          const label = makeLabel();
          setUploadProgress({ active: true, done, total: totalWork, label: `Loading ${frontName}...` });

          try {
            const frontDataUrl = await loadCardImageDataUrl(frontPath);
            done++;
            let backDataUrl: string | null = null;
            if (backPath) {
              setUploadProgress({ active: true, done, total: totalWork, label: `Loading ${backName}...` });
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
        if (errorCount > 0) parts.push(`${errorCount} error`);
        onNotify('success', `Added ${newItems.length} Aadhaar card${newItems.length === 1 ? '' : 's'}`, parts.join(' · '));
      }
    },
    [onChangeCards, onNotify]
  );

  const handleBrowse = async () => {
    const paths = await window.epoint.pickCardFiles();
    await ingestPaths(paths);
  };

  const handleAddEmptyCard = () => {
    const item: AadhaarCardItem = {
      id: makeClientId(),
      label: makeLabel(),
      sourceKind: 'images',
      pdfPath: null,
      pdfFileName: null,
      frontFileName: null,
      backFileName: null,
      frontDataUrl: null,
      backDataUrl: null,
      status: 'ready',
      errorMessage: null,
      passwordDraft: '',
      passwordError: null,
    };
    onChangeCards((prev) => [...prev, item]);
    onNotify('info', `Added ${item.label}`, 'Upload Front and Back images for this card.');
  };

  /* ────── Password Unlock (Single & Process All) ────── */
  const handlePasswordChange = (cardId: string, rawVal: string) => {
    const upper = normalizeAadhaarPassword(rawVal);
    onChangeCards((prev) =>
      prev.map((c) => {
        if (c.id !== cardId) return c;
        // Clear previous error live if user reaches a valid format, otherwise wait for submit/clear
        const liveCheck = upper.length === 0 ? null : validateAadhaarPassword(upper);
        return {
          ...c,
          passwordDraft: upper,
          passwordError: liveCheck && liveCheck.ok ? null : c.passwordError,
        };
      })
    );
  };

  const unlockOneCard = async (card: AadhaarCardItem): Promise<boolean> => {
    if (!card.pdfPath) return false;

    const check = validateAadhaarPassword(card.passwordDraft);
    if (!check.ok) {
      onChangeCards((prev) =>
        prev.map((c) => (c.id === card.id ? { ...c, passwordError: check.message } : c))
      );
      return false;
    }

    const pwdToTry = check.value;
    onChangeCards((prev) =>
      prev.map((c) => (c.id === card.id ? { ...c, status: 'unlocking', passwordError: null, errorMessage: null } : c))
    );

    try {
      const extracted = await unlockAndExtractAadhaarPdf(card.pdfPath, pwdToTry);
      // Clear password immediately from memory upon success!
      onChangeCards((prev) =>
        prev.map((c) =>
          c.id === card.id
            ? {
                ...c,
                status: 'ready',
                frontDataUrl: extracted.frontDataUrl,
                backDataUrl: extracted.backDataUrl,
                frontFileName: 'Front (extracted)',
                backFileName: 'Back (extracted)',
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
      return true;
    } catch (err) {
      const msg =
        err instanceof AadhaarUnlockError
          ? err.message
          : 'Unable to unlock this PDF. Please check the password and try again.';
      // Clear password on incorrect attempt so user can retry safely
      onChangeCards((prev) =>
        prev.map((c) =>
          c.id === card.id
            ? {
                ...c,
                status: 'locked',
                passwordDraft: err instanceof AadhaarUnlockError && err.code === 'INCORRECT_PASSWORD' ? '' : c.passwordDraft,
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
      onNotify('info', 'All cards are already unlocked', `${readyCards.length} Aadhaar card(s) ready.`);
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
        onNotify('success', `Unlocked ${okCount} Aadhaar PDF${okCount === 1 ? '' : 's'}`, 'All cards extracted locally. Passwords cleared from memory.');
      } else if (okCount > 0) {
        onNotify('warning', `Unlocked ${okCount}, ${failCount} need attention`, 'Check highlighted password field(s) and retry.');
      } else {
        onNotify('error', 'No PDFs unlocked', 'Check the AAAA0000 password format (e.g., SAUR2004) for each locked PDF.');
      }
    } finally {
      setProcessingAll(false);
    }
  };

  /* ────── Card-Level Replace / Swap / Reorder / Remove ────── */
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
      onNotify('success', `Replaced ${side.toUpperCase()} image`, `Updated only this Aadhaar card (${fname}).`);
    } catch (err) {
      onNotify('error', 'Failed to load image', err instanceof Error ? err.message : undefined);
    }
  };

  const handleReplacePdf = async (cardId: string) => {
    const pdfPath = await window.epoint.pickSingleCardPdf();
    if (!pdfPath) return;
    const baseName = pdfPath.split(/[\\/]/).pop() || 'aadhaar.pdf';
    try {
      const probe = await probeOrExtractAadhaarPdf(pdfPath);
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
                  status: 'locked',
                  passwordDraft: '',
                  passwordError: null,
                  errorMessage: null,
                }
              : c
          )
        );
        onNotify('info', 'Protected PDF replaced', 'Enter the password (AAAA0000) to unlock the new PDF.');
      } else {
        onChangeCards((prev) =>
          prev.map((c) =>
            c.id === cardId
              ? {
                  ...c,
                  sourceKind: 'pdf',
                  pdfPath,
                  pdfFileName: baseName,
                  frontDataUrl: probe.frontDataUrl,
                  backDataUrl: probe.backDataUrl,
                  frontFileName: 'Front (extracted)',
                  backFileName: 'Back (extracted)',
                  status: 'ready',
                  passwordDraft: '',
                  passwordError: null,
                  errorMessage: null,
                }
              : c
          )
        );
        onNotify('success', 'Aadhaar PDF replaced', 'Front and Back extracted locally.');
      }
    } catch (err) {
      onNotify('error', 'Unable to replace PDF', err instanceof Error ? err.message : undefined);
    }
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
    onNotify('info', 'All Aadhaar cards cleared', 'Passwords and temporary image data removed from memory.');
  };

  const qualityLabel =
    appSettings.printQuality === 'standard'
      ? 'Standard Quality'
      : appSettings.printQuality === 'high'
        ? 'High Quality'
        : 'Maximum Quality';

  /* ────── Outputs: Direct Print, Download PDF, Download JPG ────── */
  const buildSheetPayload = () => ({
    paperSize,
    printSides,
    fitMode,
    cards: readyCards.map((c) => ({
      id: c.id,
      label: c.label,
      frontDataUrl: c.frontDataUrl,
      backDataUrl: c.backDataUrl,
    })),
    printQuality: appSettings.printQuality,
    drawBorder: true,
  });

  const handleDirectPrint = async (allowFallbackToSimplex: boolean, forceDuplicate = false) => {
    if (readyCards.length === 0 || !layoutPlan) {
      onNotify('error', 'No ready cards', 'Unlock or upload at least one Aadhaar card first.');
      return;
    }
    if (!printerName) {
      onNotify('error', 'No printer selected', 'Choose an installed Windows printer first.');
      return;
    }

    setBusyAction('print');
    try {
      const res = await window.epoint.submitAadhaarCardJob({
        ...buildSheetPayload(),
        printerName,
        copies,
        allowFallbackToSimplex,
        forceDuplicate,
      });

      if (res.duplicateWarning && !forceDuplicate) {
        setPendingFallback(allowFallbackToSimplex);
        setDupModalMsg(`${res.message}\n\nSubmit this exact Aadhaar Card Print job again?`);
        return;
      }

      if (res.job.status === 'failed') {
        onNotify('error', 'Aadhaar print failed', res.job.errorMessage || 'Check printer connection.');
      } else {
        setPreviewOpen(false);
        onNotify(
          'success',
          `Aadhaar job queued (${res.job.shortId})`,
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
      onNotify('error', 'No ready cards', 'Unlock or upload at least one Aadhaar card first.');
      return;
    }
    setBusyAction('pdf');
    try {
      const res = await window.epoint.exportAadhaarPdf(buildSheetPayload());
      if (res.cancelled) return;
      if (res.saved) {
        onNotify(
          'success',
          'Aadhaar PDF saved',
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
      onNotify('error', 'No ready cards', 'Unlock or upload at least one Aadhaar card first.');
      return;
    }
    setBusyAction('jpg');
    try {
      const res = await window.epoint.exportAadhaarJpg(buildSheetPayload());
      if (res.cancelled) return;
      if (res.saved) {
        onNotify(
          'success',
          `Saved ${res.pages} JPG sheet${res.pages === 1 ? '' : 's'}`,
          `${res.cardCount} card(s) · ${res.widthPx}×${res.heightPx} px @ ${res.dpi} DPI`
        );
        if (res.warnings && res.warnings.length > 0) {
          onNotify('warning', 'Quality notice', res.warnings[0]);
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
            <h2 className="cp-title">Aadhaar Card Print</h2>
            <div className="cp-subtitle">
              Local PDF unlocking (AAAA0000), multi-card Front/Back matching, A4 &amp; 4R ({qualityLabel})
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
        {/* LEFT: Upload + Card Sets */}
        <div className="cp-cards-list">
          <DropZone
            title="Drop Aadhaar PDF(s) or Front/Back Images"
            hint="Each PDF becomes its own card set (Front + Back extracted automatically). Images pair in order (#1+2, #3+4...). Original files are never altered."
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
                <CreditCard size={28} />
              </div>
              <h3 className="empty-state-title">No Aadhaar cards added yet</h3>
              <p className="empty-state-desc">
                Upload one or multiple Aadhaar PDFs (normal or password-protected) or Front &amp; Back card images.
                Every card keeps its own password and Front/Back pair strictly separate.
              </p>
              <div className="row" style={{ gap: 10 }}>
                <button type="button" className="btn btn-primary" onClick={() => void handleBrowse()}>
                  <FileUp size={15} /> Upload Aadhaar PDF / Images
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
                  {/* Card Row Header */}
                  <div className="cp-aadhaar-item-head">
                    <div className="row wrap" style={{ gap: 8 }}>
                      <span className="cp-order-badge">#{idx + 1}</span>
                      <input
                        type="text"
                        aria-label={`Card ${idx + 1} label`}
                        className="input"
                        style={{ width: 145, height: 30, fontWeight: 700, padding: '2px 8px' }}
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
                      {card.sourceKind === 'pdf' && card.pdfFileName && (
                        <span className="muted" style={{ fontSize: 11.5 }} title="Source PDF (not stored in history)">
                          PDF: {card.pdfFileName}
                        </span>
                      )}
                    </div>

                    <div className="row" style={{ gap: 4 }}>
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
                        title="Remove card"
                        onClick={() => handleRemoveCard(card.id)}
                      >
                        <Trash2 size={14} />
                      </button>
                    </div>
                  </div>

                  {/* Error Banner */}
                  {card.status === 'error' && (
                    <div className="alert alert-danger" style={{ fontSize: 12 }}>
                      <AlertTriangle size={15} style={{ flexShrink: 0, marginTop: 1 }} />
                      <span>{card.errorMessage || 'Could not process this Aadhaar file.'}</span>
                    </div>
                  )}

                  {/* Password Input (Independent per protected PDF!) */}
                  {isLocked && (
                    <div className="cp-password-box">
                      <div className="row-between wrap" style={{ gap: 8 }}>
                        <div className="fw-bold" style={{ fontSize: 12.5, color: 'var(--brand-navy)' }}>
                          <Lock size={13} style={{ verticalAlign: -2, marginRight: 5 }} />
                          Enter PDF Password (Format: <span className="mono">AAAA0000</span>, e.g., <span className="mono">SAUR2004</span>)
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
                            placeholder="SAUR2004"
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
                            onClick={() =>
                              setVisiblePwdMap((m) => ({ ...m, [card.id]: !m[card.id] }))
                            }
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

                  {/* Front & Back Previews */}
                  {card.status === 'ready' && (
                    <div className="cp-sides-grid">
                      {(['front', 'back'] as const).map((side) => {
                        const url = side === 'front' ? card.frontDataUrl : card.backDataUrl;
                        const fname = side === 'front' ? card.frontFileName : card.backFileName;
                        return (
                          <div key={side} className="cp-side-card">
                            <div className="cp-side-header">
                              <span>{card.label} · {side === 'front' ? 'Front Side' : 'Back Side'}</span>
                              <span>{AADHAAR_CARD_WIDTH_MM} × {AADHAAR_CARD_HEIGHT_MM} mm</span>
                            </div>
                            <div className={`cp-side-preview ${fitMode === 'cover' ? 'cover' : ''}`}>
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

        {/* RIGHT: Print Layout & Output Controls */}
        <div className="card cp-sidebar-card">
          <div>
            <h3 className="card-title">Print Settings &amp; Outputs</h3>
            <div className="card-subtitle">
              Fixed card size: {AADHAAR_CARD_WIDTH_MM} × {AADHAAR_CARD_HEIGHT_MM} mm (matching source template)
            </div>
          </div>

          <div className="field">
            <span className="field-label">Paper Size</span>
            <select
              className="select"
              value={paperSize}
              onChange={(e) => setPaperSize(e.target.value as CardPaperSize)}
            >
              <option value="A4">{CARD_PAPER_SPECS.A4.label}</option>
              <option value="4R">{CARD_PAPER_SPECS['4R'].label}</option>
            </select>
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
            <div className="kv-key">Output Pages</div>
            <div className="kv-val fw-bold">{layoutPlan?.pageCount ?? 0}</div>
            <div className="kv-key">Per Sheet</div>
            <div className="kv-val">
              {layoutPlan ? `${layoutPlan.cardsPerSheet} card(s)` : '—'}
            </div>
            <div className="kv-key">Quality</div>
            <div className="kv-val">{qualityLabel}</div>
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
              {busyAction === 'jpg' ? 'Generating JPG Sheet...' : 'Download JPG'}
            </button>
          </div>

          <div className="alert alert-success" style={{ fontSize: 11.5 }}>
            <ShieldCheck size={16} style={{ flexShrink: 0, marginTop: 1 }} />
            <span>
              <strong>Local &amp; Private:</strong> PDFs unlock locally in memory. Passwords and Aadhaar numbers are never stored or transmitted. Temporary print files are deleted right after spooling.
            </span>
          </div>
        </div>
      </div>

      {/* Print Preview Modal */}
      <AadhaarPrintPreviewModal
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
        title="Clear All Aadhaar Cards"
        message={`Remove all ${cards.length} Aadhaar card(s) and clear any entered passwords from memory? Original files on disk are untouched.`}
        confirmLabel="Clear All"
        danger
        onConfirm={handleClearAll}
        onCancel={() => setConfirmClearOpen(false)}
      />

      {/* Duplicate Print Guard */}
      <ConfirmModal
        open={dupModalMsg !== null}
        title="Duplicate Aadhaar Card Print Job"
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
