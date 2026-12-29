import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  CheckSquare,
  Copy,
  Files,
  FileText,
  Layers,
  Printer,
  RefreshCw,
  Settings2,
  ShieldCheck,
  Square,
  Trash2,
} from 'lucide-react';
import type {
  AppSettings,
  ConversionEngineStatus,
  PdfPrintJobRequest,
  PdfQueueItem,
  PrinterInfo,
  PrintSides,
} from '../types';
import type { PdfGlobalDefaults } from '../hooks/usePdfQueue';
import { buildMixedSheetPlan, serializePageSideMapForIpc } from '../utils/mixedDuplex';
import { parsePageRangeClient } from '../utils/pageRange';
import { DropZone } from '../components/DropZone';
import { PdfCard } from '../components/PdfCard';
import { PdfPreviewModal } from '../components/PdfPreviewModal';
import { MixedSidesModal } from '../components/MixedSidesModal';
import { ManualDuplexModal } from '../components/ManualDuplexModal';
import { ConfirmModal } from '../components/ConfirmModal';
import type { ToastType } from '../hooks/useToast';

const SUPPORTED_DOC_EXTS = [
  '.pdf',
  '.doc',
  '.docx',
  '.ppt',
  '.pptx',
  '.xls',
  '.xlsx',
  '.jpg',
  '.jpeg',
  '.png',
  '.bmp',
  '.tif',
  '.tiff',
  '.txt',
];

const PAPER_OPTIONS = ['A4', 'Letter', 'Legal', 'A5', 'A3'];

interface PdfPrintingPageProps {
  items: PdfQueueItem[];
  globalDefaults: PdfGlobalDefaults;
  uploadProgress: { active: boolean; done: number; total: number; label: string };
  printers: PrinterInfo[];
  settings: AppSettings;
  onAddFromPaths: (paths: string[]) => Promise<{ added: PdfQueueItem[]; rejected: Array<{ fileName: string; error?: string }> }>;
  onAddFromPicker: () => Promise<{ added: PdfQueueItem[]; rejected: Array<{ fileName: string; error?: string }> }>;
  onUpdateItem: (id: string, patch: Partial<PdfQueueItem>) => void;
  onApplyToAll: (defaults: PdfGlobalDefaults) => number;
  onRemoveItem: (id: string) => void;
  onRemoveSelected: () => void;
  onClearAll: () => void;
  onSetAllSelected: (selected: boolean) => void;
  onReorder: (fromIndex: number, toIndex: number) => void;
  onMoveItem: (id: string, dir: 'up' | 'down') => void;
  onNotify: (type: ToastType, title: string, message?: string) => void;
  onGoToQueue: () => void;
}

export const PdfPrintingPage: React.FC<PdfPrintingPageProps> = ({
  items,
  globalDefaults,
  uploadProgress,
  printers,
  settings,
  onAddFromPaths,
  onAddFromPicker,
  onUpdateItem,
  onApplyToAll,
  onRemoveItem,
  onRemoveSelected,
  onClearAll,
  onSetAllSelected,
  onReorder,
  onMoveItem,
  onNotify,
  onGoToQueue,
}) => {
  const [printing, setPrinting] = useState(false);
  const [previewTarget, setPreviewTarget] = useState<{ path: string; name: string; page: number } | null>(null);
  const [mixedSidesTargetId, setMixedSidesTargetId] = useState<string | null>(null);
  const [manualDuplexState, setManualDuplexState] = useState<{
    item: PdfQueueItem;
    phase: 'confirm_pass1' | 'awaiting_pass2';
    sheetsPerCopy: number;
    totalSheets: number;
    blankSidesPerCopy: number;
    pass1JobId?: string;
  } | null>(null);
  const [confirmClear, setConfirmClear] = useState(false);
  const [engineStatus, setEngineStatus] = useState<ConversionEngineStatus | null>(null);
  const [refreshingEngine, setRefreshingEngine] = useState(false);
  const [duplexWarningModal, setDuplexWarningModal] = useState<{
    message: string;
    targets: PdfQueueItem[];
  } | null>(null);
  const [duplicateModal, setDuplicateModal] = useState<{
    items: PdfQueueItem[];
    message: string;
  } | null>(null);

  const dragFromRef = useRef<number | null>(null);
  const [dragOverIdx, setDragOverIdx] = useState<number | null>(null);

  // Local draft controls for "Apply to All Documents" bar
  const [bulkPrinter, setBulkPrinter] = useState<string>(globalDefaults.printerName || '');
  const [bulkSides, setBulkSides] = useState<PrintSides>(globalDefaults.printSides);
  const [bulkCopies, setBulkCopies] = useState<number>(globalDefaults.copies || 1);
  const [bulkPaperSize, setBulkPaperSize] = useState<string>(globalDefaults.paperSize || 'A4');

  const loadEngineStatus = async (force = false) => {
    setRefreshingEngine(true);
    try {
      const st = await window.epoint.getConversionEngineStatus(force);
      setEngineStatus(st);
    } finally {
      setRefreshingEngine(false);
    }
  };

  useEffect(() => {
    void loadEngineStatus(false);
  }, []);

  useEffect(() => {
    if (!bulkPrinter && printers.length > 0) {
      const preferred =
        settings.defaultPdfPrinter && printers.some((p) => p.name === settings.defaultPdfPrinter)
          ? settings.defaultPdfPrinter
          : printers.find((p) => p.isDefault && !p.isOffline)?.name ||
            printers.find((p) => !p.isOffline)?.name ||
            printers[0].name;
      setBulkPrinter(preferred);
    }
  }, [bulkPrinter, printers, settings.defaultPdfPrinter]);

  const readyItems = items.filter((it) => it.conversionStatus === 'ready' && Boolean(it.printablePath) && !it.isEncrypted);
  const selectedItems = readyItems.filter((it) => it.selected);
  const allSelected = readyItems.length > 0 && selectedItems.length === readyItems.length;

  // Smart Page & Physical Sheet Counter (calculated strictly from ACTUAL converted page counts + mixed sheet plans!)
  const smartTotals = useMemo(() => {
    const summarize = (list: PdfQueueItem[]) => {
      let actualPages = 0;
      let singlePages = 0;
      let doublePages = 0;
      let blankSides = 0;
      let physicalSheets = 0;
      let copies = 0;
      let invalidCount = 0;
      let failedCount = 0;
      for (const it of list) {
        if (it.conversionStatus !== 'ready' || !it.printablePath || it.pageCount <= 0) {
          failedCount += 1;
          continue;
        }
        const rangeEval =
          it.pageMode === 'custom'
            ? parsePageRangeClient(it.pageRange, it.pageCount)
            : { ok: true, pages: Array.from({ length: Math.max(0, it.pageCount) }, (_, i) => i + 1) };
        if (!rangeEval.ok) {
          invalidCount += 1;
          continue;
        }
        const plan = buildMixedSheetPlan(rangeEval.pages, it.printSides, it.pageSideMap);
        const safeCopies = Math.max(1, it.copies);
        actualPages += plan.totalDocumentPages;
        singlePages += plan.singleSidedPages;
        doublePages += plan.doubleSidedPages;
        blankSides += plan.blankBackingSides;
        physicalSheets += plan.physicalSheetsPerCopy * safeCopies;
        copies += safeCopies;
      }
      return { count: list.length, actualPages, singlePages, doublePages, blankSides, physicalSheets, copies, invalidCount, failedCount };
    };
    return {
      all: summarize(items),
      selected: summarize(readyItems.filter((it) => it.selected)),
    };
  }, [items, readyItems]);

  const handleApplyToAll = () => {
    const safeCopies = Math.max(1, Math.min(999, Number.isFinite(bulkCopies) ? Math.round(bulkCopies) : 1));
    setBulkCopies(safeCopies);
    onApplyToAll({
      printerName: bulkPrinter,
      printSides: bulkSides,
      copies: safeCopies,
      paperSize: bulkPaperSize,
    });
    const modeText = bulkSides === 'duplex' ? 'Both Sides (Duplex)' : 'Single Side';
    if (items.length > 0) {
      onNotify(
        'success',
        `Applied to all ${items.length} document(s)`,
        `${bulkPrinter || 'Default printer'} · ${modeText} · ${safeCopies} ${safeCopies === 1 ? 'copy' : 'copies'} · ${bulkPaperSize}. Individual overrides remain editable.`
      );
    } else {
      onNotify(
        'info',
        'Global document defaults saved',
        `New documents will start with ${bulkPrinter || 'Default printer'} · ${modeText} · ${safeCopies} ${safeCopies === 1 ? 'copy' : 'copies'} · ${bulkPaperSize}.`
      );
    }
  };

  const handleDropFiles = async (paths: string[], rejectedNames: string[]) => {
    if (rejectedNames.length > 0) {
      onNotify(
        'warning',
        'Unsupported files skipped',
        `Skipped ${rejectedNames.length} file(s): ${rejectedNames.slice(0, 3).join(', ')}${rejectedNames.length > 3 ? '...' : ''}`
      );
    }
    if (paths.length === 0) return;
    const res = await onAddFromPaths(paths);
    const okCount = res.added.length - res.rejected.length;
    if (okCount > 0) {
      onNotify('success', `Added ${okCount} ready document(s)`, 'Each document keeps its own independent print settings.');
    }
    if (res.rejected.length > 0) {
      onNotify('error', `${res.rejected.length} document(s) failed validation/conversion`, res.rejected[0].error);
    }
  };

  const handlePicker = async () => {
    const res = await onAddFromPicker();
    const okCount = res.added.length - res.rejected.length;
    if (okCount > 0) {
      onNotify('success', `Added ${okCount} ready document(s)`, 'Each document keeps its own independent print settings.');
    }
    if (res.rejected.length > 0) {
      onNotify('error', `${res.rejected.length} document(s) failed validation/conversion`, res.rejected[0].error);
    }
  };

  const toRequest = (
    item: PdfQueueItem,
    allowFallbackToSimplex: boolean,
    forceDuplicate: boolean,
    extra?: Pick<PdfPrintJobRequest, 'manualDuplexPass' | 'reverseOrderForPass2' | 'rotateBack180ForShortEdge'>
  ): PdfPrintJobRequest => ({
    // Always submit the converted printable PDF (or original PDF path for native PDFs)
    // while keeping original document filename for Queue & History clarity.
    filePath: item.printablePath,
    fileName: item.fileName,
    fileSize: item.fileSize,
    pageCount: item.pageCount,
    printerName: item.printerName,
    copies: item.copies,
    printSides: item.printSides,
    duplexBinding: item.duplexBinding,
    pageRange: item.pageMode === 'all' ? 'all' : item.pageRange.trim(),
    paperSize: item.paperSize || 'A4',
    orientation: item.orientation,
    fitMode: 'contain',
    allowFallbackToSimplex,
    forceDuplicate,
    pageSideMap: serializePageSideMapForIpc(item.pageSideMap),
    ...extra,
  });

  const validateTargets = (targets: PdfQueueItem[]): string | null => {
    if (targets.length === 0) return 'No printable documents selected.';
    for (const item of targets) {
      if (item.conversionStatus !== 'ready' || !item.printablePath) {
        return `"${item.fileName}" failed conversion and cannot be submitted to the printer.`;
      }
      if (item.isEncrypted) {
        return `"${item.fileName}" is password-protected and cannot be printed without unlocking.`;
      }
      if (!item.printerName) {
        return `Please choose a Windows printer for "${item.fileName}".`;
      }
      if (item.pageMode === 'custom') {
        const evalRes = parsePageRangeClient(item.pageRange, item.pageCount);
        if (!evalRes.ok) {
          return `Invalid page range for "${item.fileName}": ${evalRes.error}`;
        }
      }
    }
    return null;
  };

  const executeBatch = async (
    targets: PdfQueueItem[],
    allowFallbackToSimplex: boolean,
    forceDuplicate: boolean
  ) => {
    setPrinting(true);
    try {
      const requests = targets.map((t) => toRequest(t, allowFallbackToSimplex, forceDuplicate));
      const res = await window.epoint.submitPdfBatch(requests);

      for (const job of res.submitted) {
        const match = targets.find((t) => t.fileName === job.documentName && t.printerName === job.printerName);
        if (match) {
          onUpdateItem(match.id, {
            lastJobId: job.shortId,
            lastError: job.status === 'failed' ? job.errorMessage || 'Print failed' : undefined,
          });
        }
      }

      if (res.duplicates.length > 0 && !forceDuplicate) {
        const dupTargets = targets.filter((t) =>
          res.duplicates.some((d) => d.fileName === t.fileName)
        );
        setDuplicateModal({
          items: dupTargets,
          message: `${res.duplicates.map((d) => `• ${d.fileName} (already submitted as ${d.existingJobId})`).join('\n')}\n\nDo you want to print these again intentionally?`,
        });
      }

      const okCount = res.submitted.filter((j) => j.status !== 'failed').length;
      if (okCount > 0) {
        onNotify(
          'success',
          `Submitted ${okCount} independent print job(s)`,
          'Each document was submitted separately in exact queue order without merging.'
        );
      }
      if (res.failed.length > 0) {
        onNotify(
          'error',
          `${res.failed.length} job(s) failed`,
          res.failed.map((f) => `${f.fileName}: ${f.message}`).slice(0, 2).join(' | ')
        );
      }
      if (okCount > 0 && res.failed.length === 0 && res.duplicates.length === 0) {
        onGoToQueue();
      }
    } catch (err) {
      onNotify('error', 'Print submission failed', err instanceof Error ? err.message : 'Unexpected error.');
    } finally {
      setPrinting(false);
    }
  };

  const initiatePrint = (targets: PdfQueueItem[]) => {
    const validationErr = validateTargets(targets);
    if (validationErr) {
      onNotify('error', 'Cannot submit print job', validationErr);
      return;
    }

    const unsupportedDuplex = targets.filter((t) => {
      const rangeEval =
        t.pageMode === 'custom'
          ? parsePageRangeClient(t.pageRange, t.pageCount)
          : { ok: true, pages: Array.from({ length: Math.max(0, t.pageCount) }, (_, i) => i + 1) };
      if (!rangeEval.ok) return false;
      const plan = buildMixedSheetPlan(rangeEval.pages, t.printSides, t.pageSideMap);
      if (!plan.hasDuplex) return false;
      const p = printers.find((pr) => pr.name === t.printerName);
      return p && !p.supportsDuplex;
    });

    if (unsupportedDuplex.length > 0) {
      // Single document on simplex-only printer -> launch guided 2-pass Manual Duplex workflow directly!
      if (targets.length === 1) {
        const t = unsupportedDuplex[0];
        const rangeEval =
          t.pageMode === 'custom'
            ? parsePageRangeClient(t.pageRange, t.pageCount)
            : { ok: true, pages: Array.from({ length: Math.max(0, t.pageCount) }, (_, i) => i + 1) };
        if (rangeEval.ok) {
          const plan = buildMixedSheetPlan(rangeEval.pages, t.printSides, t.pageSideMap);
          const safeCopies = Math.max(1, t.copies || 1);
          setManualDuplexState({
            item: t,
            phase: 'confirm_pass1',
            sheetsPerCopy: plan.physicalSheetsPerCopy,
            totalSheets: plan.physicalSheetsPerCopy * safeCopies,
            blankSidesPerCopy: plan.blankBackingSides,
          });
          return;
        }
      }

      setDuplexWarningModal({
        targets,
        message:
          `The following document(s) require double-sided/mixed duplex on a printer without automatic duplex:\n\n` +
          unsupportedDuplex.map((t) => `• ${t.fileName} → ${t.printerName}`).join('\n') +
          `\n\nTo use Manual Duplex (2-pass flip), print each document individually using its Print button.\nOr continue below to explicitly fall back to Single Side for these jobs.`,
      });
      return;
    }

    void executeBatch(targets, false, false);
  };

  const runManualDuplexPass = async (
    pass: 'front' | 'back',
    reverseOrder = true,
    rotateBack180ForShortEdge = true
  ) => {
    if (!manualDuplexState) return;
    setPrinting(true);
    try {
      const req = toRequest(manualDuplexState.item, false, true, {
        manualDuplexPass: pass,
        reverseOrderForPass2: reverseOrder,
        rotateBack180ForShortEdge,
      });
      const res = await window.epoint.submitPdfJob(req);
      onUpdateItem(manualDuplexState.item.id, {
        lastJobId: res.job.shortId,
        lastError: res.job.status === 'failed' ? res.job.errorMessage || 'Print failed' : undefined,
      });
      if (res.job.status === 'failed') {
        onNotify('error', `Manual duplex Pass ${pass === 'front' ? '1' : '2'} failed`, res.job.errorMessage || undefined);
        return;
      }
      if (pass === 'front') {
        setManualDuplexState((prev) =>
          prev ? { ...prev, phase: 'awaiting_pass2', pass1JobId: res.job.shortId } : null
        );
        onNotify(
          'success',
          'Pass 1 (Front Sides) submitted',
          `Wait for all ${manualDuplexState.totalSheets} sheet(s) to exit, flip the stack, then click Print Pass 2.`
        );
      } else {
        setManualDuplexState(null);
        onNotify('success', 'Pass 2 (Back Sides) submitted', 'Manual duplex job completed submission to Windows Print Spooler.');
        onGoToQueue();
      }
    } catch (err) {
      onNotify('error', 'Manual duplex failed', err instanceof Error ? err.message : undefined);
    } finally {
      setPrinting(false);
    }
  };

  return (
    <div className="page-container">
      <DropZone
        title="Upload Documents (PDF, Office, Images & TXT)"
        hint="Drag & drop mixed batches: .pdf, .doc/.docx, .ppt/.pptx, .xls/.xlsx, .jpg/.png/.bmp/.tiff, and .txt. Each file is validated, converted locally to PDF, and printed independently."
        buttonLabel="Select Documents"
        acceptExtensions={SUPPORTED_DOC_EXTS}
        compact={items.length > 0}
        progress={uploadProgress}
        onPick={() => void handlePicker()}
        onDropFiles={(paths, rejected) => void handleDropFiles(paths, rejected)}
      />

      {/* Local Conversion Engine Status */}
      {engineStatus && (
        <div
          className={`alert ${engineStatus.officeSupported ? 'alert-success' : 'alert-warning'}`}
          style={{ padding: '8px 14px', fontSize: 12, alignItems: 'center', justifyContent: 'space-between' }}
        >
          <div className="row" style={{ gap: 8 }}>
            {engineStatus.officeSupported ? (
              <CheckCircle2 size={15} style={{ flexShrink: 0 }} />
            ) : (
              <AlertTriangle size={15} style={{ flexShrink: 0 }} />
            )}
            <span>
              <strong>Local Engines:</strong> {engineStatus.summary} · Built-in: {engineStatus.builtInFormats.join(', ')}
            </span>
          </div>
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            style={{ height: 24, padding: '0 8px', fontSize: 11.5 }}
            disabled={refreshingEngine}
            onClick={() => void loadEngineStatus(true)}
          >
            <RefreshCw size={12} className={refreshingEngine ? 'spin' : ''} /> Recheck
          </button>
        </div>
      )}

      {/* Apply to All Documents Bar */}
      <div className="pdf-apply-all-card">
        <div className="pdf-apply-all-head">
          <div className="row" style={{ gap: 9 }}>
            <div className="enhance-icon-box">
              <Settings2 size={16} />
            </div>
            <div>
              <div style={{ fontWeight: 700, color: 'var(--brand-navy)', fontSize: 13.5 }}>
                Apply Settings to All Documents
              </div>
              <div className="muted" style={{ fontSize: 11.5 }}>
                Sets printer, print mode, paper size, and copies across all uploaded documents (and new uploads). Individual controls remain editable.
              </div>
            </div>
          </div>
        </div>

        <div className="pdf-apply-all-grid">
          <div className="field">
            <span className="field-label">Printer</span>
            <select
              className="select"
              value={bulkPrinter}
              onChange={(e) => setBulkPrinter(e.target.value)}
            >
              {printers.length === 0 && <option value="">No Windows printers detected</option>}
              {printers.map((p) => (
                <option key={p.name} value={p.name}>
                  {p.name}
                  {p.isDefault ? ' (Default)' : ''}
                  {p.isOffline ? ' [OFFLINE]' : ''}
                  {p.supportsDuplex ? ' · Duplex' : ' · Simplex Only'}
                </option>
              ))}
            </select>
          </div>

          <div className="field">
            <span className="field-label">Print Mode</span>
            <div className="segmented" style={{ width: '100%' }}>
              <button
                type="button"
                style={{ flex: 1 }}
                className={bulkSides === 'single' ? 'active' : ''}
                onClick={() => setBulkSides('single')}
              >
                Single Side
              </button>
              <button
                type="button"
                style={{ flex: 1 }}
                className={bulkSides === 'duplex' ? 'active' : ''}
                onClick={() => setBulkSides('duplex')}
              >
                Both Sides
              </button>
            </div>
          </div>

          <div className="field">
            <span className="field-label">Paper Size</span>
            <select
              className="select"
              value={bulkPaperSize}
              onChange={(e) => setBulkPaperSize(e.target.value)}
            >
              {PAPER_OPTIONS.map((sz) => (
                <option key={sz} value={sz}>{sz}</option>
              ))}
            </select>
          </div>

          <div className="field">
            <span className="field-label">Copies</span>
            <input
              type="number"
              min={1}
              max={999}
              className="input"
              style={{ height: 36 }}
              value={bulkCopies}
              onChange={(e) =>
                setBulkCopies(Math.max(1, Math.min(999, Number.parseInt(e.target.value, 10) || 1)))
              }
            />
          </div>

          <div className="field" style={{ justifyContent: 'flex-end' }}>
            <button
              type="button"
              className="btn btn-primary"
              style={{ height: 36, whiteSpace: 'nowrap' }}
              disabled={printing}
              onClick={handleApplyToAll}
            >
              <Settings2 size={14} /> Apply to All Documents
            </button>
          </div>
        </div>
      </div>

      {items.length > 0 && (
        <>
          {/* Accurate Smart Page & Physical Paper Counter */}
          <div className="pdf-counter-grid">
            <div className="pdf-counter-card">
              <div className="pdf-counter-icon blue"><Files size={18} /></div>
              <div>
                <div className="pdf-counter-val">{smartTotals.all.count}</div>
                <div className="pdf-counter-label">Total Documents</div>
              </div>
            </div>
            <div className="pdf-counter-card">
              <div className="pdf-counter-icon slate"><FileText size={18} /></div>
              <div>
                <div className="pdf-counter-val">{smartTotals.all.actualPages}</div>
                <div className="pdf-counter-label">Total Actual Pages</div>
              </div>
            </div>
            <div className="pdf-counter-card highlight">
              <div className="pdf-counter-icon green"><Layers size={18} /></div>
              <div>
                <div className="pdf-counter-val">{smartTotals.all.physicalSheets}</div>
                <div className="pdf-counter-label">Total Physical Sheets</div>
              </div>
            </div>
            <div className="pdf-counter-card">
              <div className="pdf-counter-icon amber"><Copy size={18} /></div>
              <div>
                <div className="pdf-counter-val">{smartTotals.all.copies}</div>
                <div className="pdf-counter-label">Total Copies</div>
              </div>
            </div>
          </div>

          <div className="muted" style={{ fontSize: 12, marginTop: -6 }}>
            Breakdown: <strong>{smartTotals.all.singlePages}</strong> single-sided page(s) ·{' '}
            <strong>{smartTotals.all.doublePages}</strong> double-sided page(s) ·{' '}
            <strong>{smartTotals.all.blankSides}</strong> blank backing side(s)/copy
            {(smartTotals.selected.count !== smartTotals.all.count || smartTotals.all.failedCount > 0 || smartTotals.all.invalidCount > 0) && (
              <>
                {' '}· Selected Ready: <strong>{smartTotals.selected.count} doc(s)</strong> ({smartTotals.selected.actualPages}p → {smartTotals.selected.physicalSheets} sh)
                {smartTotals.all.failedCount > 0 ? ` · (${smartTotals.all.failedCount} failed excluded)` : ''}
                {smartTotals.all.invalidCount > 0 ? ` · (${smartTotals.all.invalidCount} invalid range excluded)` : ''}
              </>
            )}
          </div>

          <div className="toolbar">
            <div className="toolbar-group">
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => onSetAllSelected(!allSelected)}
              >
                {allSelected ? <CheckSquare size={15} /> : <Square size={15} />}
                {allSelected ? 'Deselect All' : 'Select All'} ({selectedItems.length}/{readyItems.length})
              </button>
              <button
                type="button"
                className="btn btn-danger btn-sm"
                disabled={selectedItems.length === 0 || printing}
                onClick={onRemoveSelected}
              >
                <Trash2 size={14} /> Remove Selected
              </button>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                disabled={printing}
                onClick={() => {
                  if (settings.confirmBeforeClearQueue) {
                    setConfirmClear(true);
                  } else {
                    onClearAll();
                  }
                }}
              >
                Clear Queue
              </button>
            </div>

            <div className="toolbar-group">
              <button
                type="button"
                className="btn btn-secondary"
                disabled={selectedItems.length === 0 || printing}
                onClick={() => initiatePrint(selectedItems)}
              >
                <Printer size={15} /> Print Selected ({selectedItems.length})
              </button>
              <button
                type="button"
                className="btn btn-primary"
                disabled={readyItems.length === 0 || printing}
                onClick={() => initiatePrint(readyItems)}
              >
                <Printer size={15} /> {printing ? 'Submitting Jobs...' : `Print All Documents (${readyItems.length})`}
              </button>
            </div>
          </div>

          <div className="alert alert-info" style={{ padding: '9px 14px' }}>
            <ShieldCheck size={16} style={{ flexShrink: 0, marginTop: 1 }} />
            <span>
              <strong>Independent Job Guarantee:</strong> Clicking Print All Documents submits{' '}
              <strong>{readyItems.length} separate Windows print job{readyItems.length === 1 ? '' : 's'}</strong>{' '}
              in queue order. Unrelated documents are <strong>never merged</strong>, and every file applies strictly its own copies, duplex, binding, printer, paper size, and page range.
            </span>
          </div>

          <div className="pdf-list">
            {items.map((item, idx) => (
              <PdfCard
                key={item.id}
                item={item}
                index={idx}
                total={items.length}
                printers={printers}
                printing={printing}
                dragOver={dragOverIdx === idx}
                onUpdate={onUpdateItem}
                onRemove={onRemoveItem}
                onPreview={(it, page) =>
                  setPreviewTarget({ path: it.printablePath, name: it.fileName, page: page ?? 1 })
                }
                onOpenMixedSides={(it) => setMixedSidesTargetId(it.id)}
                onPrintSingle={(it) => initiatePrint([it])}
                onMove={onMoveItem}
                onDragStart={(from) => {
                  dragFromRef.current = from;
                }}
                onDragEnter={(over) => {
                  if (dragFromRef.current !== null && dragFromRef.current !== over) {
                    setDragOverIdx(over);
                  }
                }}
                onDragEnd={() => {
                  if (
                    dragFromRef.current !== null &&
                    dragOverIdx !== null &&
                    dragFromRef.current !== dragOverIdx
                  ) {
                    onReorder(dragFromRef.current, dragOverIdx);
                  }
                  dragFromRef.current = null;
                  setDragOverIdx(null);
                }}
              />
            ))}
          </div>
        </>
      )}

      {items.length === 0 && (
        <div className="empty-state">
          <div className="empty-state-icon">
            <FileText size={28} />
          </div>
          <h3 className="empty-state-title">No documents in queue</h3>
          <p className="empty-state-desc">
            Upload mixed PDF, Word (.doc/.docx), PowerPoint (.ppt/.pptx), Excel (.xls/.xlsx), Image (.jpg/.png/.bmp/.tiff), or Text (.txt) files. Every document gets its own independent print settings.
          </p>
          <button type="button" className="btn btn-primary" onClick={() => void handlePicker()}>
            Choose Documents
          </button>
        </div>
      )}

      <PdfPreviewModal
        filePath={previewTarget?.path ?? null}
        fileName={previewTarget?.name ?? ''}
        initialPage={previewTarget?.page ?? 1}
        onClose={() => setPreviewTarget(null)}
      />

      <MixedSidesModal
        item={mixedSidesTargetId ? items.find((i) => i.id === mixedSidesTargetId) ?? null : null}
        printer={
          mixedSidesTargetId
            ? printers.find((p) => p.name === items.find((i) => i.id === mixedSidesTargetId)?.printerName)
            : undefined
        }
        onSave={(itemId, nextMap, nextBinding) => {
          onUpdateItem(itemId, { pageSideMap: nextMap, duplexBinding: nextBinding });
          onNotify(
            'success',
            nextMap ? 'Mixed-side page settings saved' : 'Page overrides cleared',
            nextMap
              ? 'Sheet preview, blank backing pages, and physical sheet counters updated.'
              : 'All pages now follow the document default print mode.'
          );
        }}
        onClose={() => setMixedSidesTargetId(null)}
      />

      <ManualDuplexModal
        open={manualDuplexState !== null}
        item={manualDuplexState?.item ?? null}
        phase={manualDuplexState?.phase ?? 'confirm_pass1'}
        sheetsPerCopy={manualDuplexState?.sheetsPerCopy ?? 0}
        totalSheets={manualDuplexState?.totalSheets ?? 0}
        blankSidesPerCopy={manualDuplexState?.blankSidesPerCopy ?? 0}
        pass1JobId={manualDuplexState?.pass1JobId}
        printing={printing}
        onStartPass1={() => void runManualDuplexPass('front')}
        onStartPass2={(reverseOrder, rotate180) =>
          void runManualDuplexPass('back', reverseOrder, rotate180)
        }
        onClose={() => setManualDuplexState(null)}
      />

      <ConfirmModal
        open={confirmClear}
        title="Clear Document Queue"
        message={`Remove all ${items.length} document(s) from the current print queue and clean temporary converted files? Original files on your computer will not be deleted.`}
        confirmLabel="Clear Queue"
        danger
        onConfirm={() => {
          setConfirmClear(false);
          onClearAll();
        }}
        onCancel={() => setConfirmClear(false)}
      />

      <ConfirmModal
        open={duplexWarningModal !== null}
        title="Printer Does Not Support Duplex"
        message={duplexWarningModal?.message ?? ''}
        confirmLabel="Print Single-Sided Instead"
        cancelLabel="Go Back & Change Printer"
        onConfirm={() => {
          const targets = duplexWarningModal?.targets ?? [];
          setDuplexWarningModal(null);
          void executeBatch(targets, true, false);
        }}
        onCancel={() => setDuplexWarningModal(null)}
      />

      <ConfirmModal
        open={duplicateModal !== null}
        title="Duplicate Print Detected"
        message={duplicateModal?.message ?? ''}
        confirmLabel="Print Again"
        cancelLabel="Skip Duplicates"
        onConfirm={() => {
          const dupItems = duplicateModal?.items ?? [];
          setDuplicateModal(null);
          void executeBatch(dupItems, false, true);
        }}
        onCancel={() => setDuplicateModal(null)}
      />
    </div>
  );
};
