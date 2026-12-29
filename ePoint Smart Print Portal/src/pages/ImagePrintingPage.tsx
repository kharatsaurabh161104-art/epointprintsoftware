import React, { useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Contrast,
  Image as ImageIcon,
  Layers,
  Palette,
  Printer,
  RotateCcw,
  ScanText,
  Sparkles,
  Trash2,
} from 'lucide-react';
import type {
  AppSettings,
  EnhanceMode,
  ImagePrintSettings,
  ImageQueueItem,
  NormalizedRect,
  PrinterInfo,
} from '../types';
import type { BulkEnhanceProgress } from '../hooks/useImageQueue';
import { DropZone } from '../components/DropZone';
import { ImageCard } from '../components/ImageCard';
import { ImageCompareModal } from '../components/ImageCompareModal';
import { SheetSequencePreview } from '../components/SheetSequencePreview';
import { ConfirmModal } from '../components/ConfirmModal';
import type { ToastType } from '../hooks/useToast';

interface ImagePrintingPageProps {
  items: ImageQueueItem[];
  imageSettings: ImagePrintSettings;
  uploadProgress: { active: boolean; done: number; total: number; label: string };
  enhanceProgress: BulkEnhanceProgress;
  printers: PrinterInfo[];
  appSettings: AppSettings;
  onAddFromPaths: (paths: string[]) => Promise<{ added: ImageQueueItem[]; rejected: Array<{ fileName: string; error?: string }> }>;
  onAddFromPicker: () => Promise<{ added: ImageQueueItem[]; rejected: Array<{ fileName: string; error?: string }> }>;
  onUpdateSettings: (patch: Partial<ImagePrintSettings>) => void;
  onApplyEnhanceToAll: (mode: EnhanceMode) => Promise<void>;
  onResetAllEnhance: () => void;
  onItemEnhanceModeChange: (id: string, mode: EnhanceMode) => void;
  onItemThresholdChange: (id: string, threshold: number) => void;
  onItemCropRectChange: (id: string, cropRect: NormalizedRect | null) => void;
  onRemoveItem: (id: string) => void;
  onClearAll: () => void;
  onReorder: (fromIndex: number, toIndex: number) => void;
  onMoveItem: (id: string, dir: 'up' | 'down') => void;
  onNotify: (type: ToastType, title: string, message?: string) => void;
  onGoToQueue: () => void;
}

const CORE_PAPERS = ['A4', 'A5', '4×6 in', '5×7 in', 'Letter', 'Legal', 'A3'];

export const ImagePrintingPage: React.FC<ImagePrintingPageProps> = ({
  items,
  imageSettings,
  uploadProgress,
  enhanceProgress,
  printers,
  appSettings,
  onAddFromPaths,
  onAddFromPicker,
  onUpdateSettings,
  onApplyEnhanceToAll,
  onResetAllEnhance,
  onItemEnhanceModeChange,
  onItemThresholdChange,
  onItemCropRectChange,
  onRemoveItem,
  onClearAll,
  onReorder,
  onMoveItem,
  onNotify,
  onGoToQueue,
}) => {
  const [printing, setPrinting] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);
  const [duplexModalOpen, setDuplexModalOpen] = useState(false);
  const [dupModalMsg, setDupModalMsg] = useState<string | null>(null);
  const [compareItemId, setCompareItemId] = useState<string | null>(null);

  const dragFromRef = useRef<number | null>(null);
  const [dragOverIdx, setDragOverIdx] = useState<number | null>(null);

  const compareItem = useMemo(
    () => (compareItemId ? items.find((it) => it.id === compareItemId) ?? null : null),
    [compareItemId, items]
  );

  const selectedPrinter = printers.find((p) => p.name === imageSettings.printerName);
  const duplexUnsupported =
    imageSettings.printSides === 'duplex' && selectedPrinter && !selectedPrinter.supportsDuplex;
  const printerOffline = selectedPrinter?.isOffline;

  const paperOptions = useMemo(() => {
    const list: Array<{ label: string; value: string; widthMm?: number; heightMm?: number }> = CORE_PAPERS.map((p) => ({
      label: p,
      value: p,
    }));
    const existing = new Set(CORE_PAPERS.map((c) => c.toLowerCase()));
    if (selectedPrinter?.paperSizes) {
      for (const ps of selectedPrinter.paperSizes) {
        if (!existing.has(ps.name.toLowerCase()) && ps.name.length < 34) {
          existing.add(ps.name.toLowerCase());
          list.push({
            label: `${ps.name} (${Math.round(ps.widthMm)}×${Math.round(ps.heightMm)} mm)`,
            value: ps.name,
            widthMm: ps.widthMm,
            heightMm: ps.heightMm,
          });
        }
      }
    }
    return list;
  }, [selectedPrinter]);

  const handleDropFiles = async (paths: string[], rejectedNames: string[]) => {
    if (rejectedNames.length > 0) {
      onNotify(
        'warning',
        'Unsupported files skipped',
        `Only JPG, JPEG, and PNG images are allowed. Skipped ${rejectedNames.length} file(s).`
      );
    }
    if (paths.length === 0) return;
    const res = await onAddFromPaths(paths);
    if (res.added.length > 0) {
      onNotify('success', `Added ${res.added.length} image(s)`, 'Drag cards or use arrows to set the exact print sequence.');
    }
    if (res.rejected.length > 0) {
      onNotify('error', `${res.rejected.length} image(s) rejected`, res.rejected[0].error);
    }
  };

  const handlePicker = async () => {
    const res = await onAddFromPicker();
    if (res.added.length > 0) {
      onNotify('success', `Added ${res.added.length} image(s)`, 'Drag cards or use arrows to set the exact print sequence.');
    }
    if (res.rejected.length > 0) {
      onNotify('error', `${res.rejected.length} image(s) rejected`, res.rejected[0].error);
    }
  };

  const executePrint = async (allowFallbackToSimplex: boolean, forceDuplicate: boolean) => {
    if (items.length === 0) {
      onNotify('error', 'No images queued', 'Upload at least one JPG, JPEG, or PNG image first.');
      return;
    }
    if (!imageSettings.printerName) {
      onNotify('error', 'No printer selected', 'Choose an installed Windows printer first.');
      return;
    }

    setPrinting(true);
    try {
      const res = await window.epoint.submitImageJob({
        imagePaths: items.map((it) => it.path),
        imageNames: items.map((it) => it.fileName),
        enhanceModes: items.map((it) => it.enhanceMode),
        blackToWhiteThresholds: items.map((it) => it.blackToWhiteThreshold ?? 70),
        cropRects: items.map((it) => it.cropRect ?? null),
        printerName: imageSettings.printerName,
        copies: imageSettings.copies,
        printSides: imageSettings.printSides,
        duplexBinding: imageSettings.duplexBinding,
        paperSize: imageSettings.paperSize,
        paperWidthMm: imageSettings.paperWidthMm,
        paperHeightMm: imageSettings.paperHeightMm,
        orientation: imageSettings.orientation,
        fitMode: imageSettings.fitMode,
        allowFallbackToSimplex,
        forceDuplicate,
      });

      if (res.duplicateWarning && !forceDuplicate) {
        setDupModalMsg(
          `${res.message}\n\nDo you want to print this exact sequence again intentionally?`
        );
        return;
      }

      if (res.job.status === 'failed') {
        onNotify('error', 'Image print job failed', res.job.errorMessage || 'Check printer connection and try again.');
      } else {
        onNotify(
          'success',
          `Image sequence submitted (${res.job.shortId})`,
          `${items.length} image(s) queued in exact sequence (#1 → #${items.length}). Original files were untouched.`
        );
        onGoToQueue();
      }
    } catch (err) {
      onNotify('error', 'Image print failed', err instanceof Error ? err.message : 'Unexpected error.');
    } finally {
      setPrinting(false);
    }
  };

  const handlePrintClick = () => {
    if (duplexUnsupported) {
      setDuplexModalOpen(true);
      return;
    }
    void executePrint(false, false);
  };

  return (
    <div className="page-container">
      <DropZone
        title="Upload JPG, JPEG, or PNG Images"
        hint="Original image files are never modified and never mixed with PDFs. Reorder images below to control exact print sequence."
        buttonLabel="Select Images"
        acceptExtensions={['.jpg', '.jpeg', '.png']}
        compact={items.length > 0}
        progress={uploadProgress}
        onPick={() => void handlePicker()}
        onDropFiles={(paths, rejected) => void handleDropFiles(paths, rejected)}
      />

      <div className="image-layout">
        {/* Left: Sortable Image Grid */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          {items.length > 0 ? (
            <>
              <div className="toolbar">
                <div className="toolbar-group">
                  <span style={{ fontWeight: 700, color: 'var(--brand-navy)' }}>
                    Print Sequence ({items.length} image{items.length === 1 ? '' : 's'})
                  </span>
                  <span className="muted" style={{ fontSize: 12 }}>
                    Drag cards or use ↑ ↓ arrows to reorder
                  </span>
                </div>
                <button
                  type="button"
                  className="btn btn-danger btn-sm"
                  disabled={printing}
                  onClick={() => {
                    if (appSettings.confirmBeforeClearQueue) {
                      setConfirmClear(true);
                    } else {
                      onClearAll();
                    }
                  }}
                >
                  <Trash2 size={14} /> Clear All Images
                </button>
              </div>

              {/* Global Document Scanner Enhancement Controls */}
              <div className="enhance-panel">
                <div className="enhance-panel-head">
                  <div className="row" style={{ gap: 9 }}>
                    <div className="enhance-icon-box">
                      <Sparkles size={16} />
                    </div>
                    <div>
                      <div style={{ fontWeight: 700, color: 'var(--brand-navy)', fontSize: 13.5 }}>
                        Document Scan Enhancement
                      </div>
                      <div className="muted" style={{ fontSize: 11.5 }}>
                        CamScanner / Adobe Scan-style processing from original files — originals are never altered
                      </div>
                    </div>
                  </div>
                  <span className="badge badge-info">
                    {items.filter((it) => it.enhanceMode !== 'original').length} / {items.length} enhanced
                  </span>
                </div>

                <div className="enhance-bulk-actions">
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    disabled={printing || enhanceProgress.active}
                    onClick={() => {
                      void onApplyEnhanceToAll('auto_enhance').then(() => {
                        onNotify('success', 'Auto Enhance applied', `Enhanced ${items.length} image(s) from originals. Change any image individually anytime.`);
                      });
                    }}
                  >
                    <Sparkles size={13} /> Apply Auto Enhance to All
                  </button>
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    disabled={printing || enhanceProgress.active}
                    onClick={() => {
                      void onApplyEnhanceToAll('magic_color').then(() => {
                        onNotify('success', 'Magic Color applied', `Processed ${items.length} image(s) preserving stamps, signatures & photos.`);
                      });
                    }}
                  >
                    <Palette size={13} /> Apply Magic Color to All
                  </button>
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    disabled={printing || enhanceProgress.active}
                    onClick={() => {
                      void onApplyEnhanceToAll('grayscale').then(() => {
                        onNotify('success', 'Grayscale applied', `Converted ${items.length} image(s) to high-contrast grayscale.`);
                      });
                    }}
                  >
                    <Contrast size={13} /> Apply Grayscale to All
                  </button>
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    disabled={printing || enhanceProgress.active}
                    onClick={() => {
                      void onApplyEnhanceToAll('bw').then(() => {
                        onNotify('success', 'Black & White applied', `Applied adaptive Sauvola thresholding to ${items.length} image(s).`);
                      });
                    }}
                  >
                    <ScanText size={13} /> Apply Black & White to All
                  </button>
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    disabled={printing || enhanceProgress.active}
                    onClick={() => {
                      void onApplyEnhanceToAll('black_to_white').then(() => {
                        onNotify('success', 'Black to White applied', `Converted black/near-black to White and all other colours to Black on ${items.length} image(s).`);
                      });
                    }}
                  >
                    <Contrast size={13} /> Apply Black to White to All
                  </button>
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    disabled={printing || enhanceProgress.active || items.every((it) => it.enhanceMode === 'original')}
                    onClick={() => {
                      onResetAllEnhance();
                      onNotify('info', 'Reset to Original', 'All images restored to their untouched original previews.');
                    }}
                  >
                    <RotateCcw size={13} /> Reset All to Original
                  </button>
                </div>

                {enhanceProgress.active && (
                  <div>
                    <div className="row-between" style={{ fontSize: 11.5, color: 'var(--text-secondary)' }}>
                      <span>{enhanceProgress.label}</span>
                      <span className="fw-bold">
                        {Math.round((enhanceProgress.done / Math.max(1, enhanceProgress.total)) * 100)}%
                      </span>
                    </div>
                    <div className="progress-bar-track" style={{ marginTop: 5 }}>
                      <div
                        className="progress-bar-fill"
                        style={{
                          width: `${Math.max(8, Math.round((enhanceProgress.done / Math.max(1, enhanceProgress.total)) * 100))}%`,
                        }}
                      />
                    </div>
                  </div>
                )}
              </div>

              <div className="image-grid">
                {items.map((item, idx) => (
                  <ImageCard
                    key={item.id}
                    item={item}
                    index={idx}
                    total={items.length}
                    dragOver={dragOverIdx === idx}
                    onEnhanceModeChange={onItemEnhanceModeChange}
                    onThresholdChange={onItemThresholdChange}
                    onCompare={(it) => setCompareItemId(it.id)}
                    onMove={onMoveItem}
                    onRemove={onRemoveItem}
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
          ) : (
            <div className="empty-state">
              <div className="empty-state-icon">
                <ImageIcon size={28} />
              </div>
              <h3 className="empty-state-title">No images in print queue</h3>
              <p className="empty-state-desc">
                Upload multiple photos (JPG, JPEG, PNG). You can drag and drop them into the exact sequence before printing single-sided or front-and-back duplex.
              </p>
              <button type="button" className="btn btn-primary" onClick={() => void handlePicker()}>
                Choose Image Files
              </button>
            </div>
          )}
        </div>

        {/* Right: Image Settings + Live Sheet Sequence Preview */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <div className="card" style={{ display: 'flex', flexDirection: 'column', gap: 13 }}>
            <div>
              <h2 className="card-title">Image Print Settings</h2>
              <div className="card-subtitle">Each image prints as 1 full page in exact sequence</div>
            </div>

            <div className="field">
              <span className="field-label">Windows Printer</span>
              <select
                className="select"
                value={imageSettings.printerName}
                onChange={(e) => onUpdateSettings({ printerName: e.target.value })}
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
              <span className="field-label">Print Sides</span>
              <div className="segmented" style={{ width: '100%' }}>
                <button
                  type="button"
                  style={{ flex: 1 }}
                  className={imageSettings.printSides === 'single' ? 'active' : ''}
                  onClick={() => onUpdateSettings({ printSides: 'single' })}
                >
                  Single Side
                </button>
                <button
                  type="button"
                  style={{ flex: 1 }}
                  className={imageSettings.printSides === 'duplex' ? 'active' : ''}
                  onClick={() => onUpdateSettings({ printSides: 'duplex' })}
                >
                  Both Sides
                </button>
              </div>
            </div>

            {imageSettings.printSides === 'duplex' && (
              <div className="field">
                <span className="field-label">Duplex Binding</span>
                <div className="segmented" style={{ width: '100%' }}>
                  <button
                    type="button"
                    style={{ flex: 1 }}
                    className={imageSettings.duplexBinding === 'long_edge' ? 'active' : ''}
                    onClick={() => onUpdateSettings({ duplexBinding: 'long_edge' })}
                  >
                    Long Edge
                  </button>
                  <button
                    type="button"
                    style={{ flex: 1 }}
                    className={imageSettings.duplexBinding === 'short_edge' ? 'active' : ''}
                    onClick={() => onUpdateSettings({ duplexBinding: 'short_edge' })}
                  >
                    Short Edge
                  </button>
                </div>
              </div>
            )}

            <div className="grid-2" style={{ gap: 10 }}>
              <div className="field">
                <span className="field-label">Paper Size</span>
                <select
                  className="select"
                  value={imageSettings.paperSize}
                  onChange={(e) => {
                    const opt = paperOptions.find((o) => o.value === e.target.value);
                    onUpdateSettings({
                      paperSize: e.target.value,
                      paperWidthMm: opt?.widthMm,
                      paperHeightMm: opt?.heightMm,
                    });
                  }}
                >
                  {paperOptions.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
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
                  value={imageSettings.copies}
                  onChange={(e) =>
                    onUpdateSettings({
                      copies: Math.max(1, Math.min(999, Number.parseInt(e.target.value, 10) || 1)),
                    })
                  }
                />
              </div>
            </div>

            <div className="field">
              <span className="field-label">Image Orientation</span>
              <div className="segmented" style={{ width: '100%' }}>
                <button
                  type="button"
                  style={{ flex: 1 }}
                  className={imageSettings.orientation === 'auto' ? 'active' : ''}
                  onClick={() => onUpdateSettings({ orientation: 'auto' })}
                >
                  Auto
                </button>
                <button
                  type="button"
                  style={{ flex: 1 }}
                  className={imageSettings.orientation === 'portrait' ? 'active' : ''}
                  onClick={() => onUpdateSettings({ orientation: 'portrait' })}
                >
                  Portrait
                </button>
                <button
                  type="button"
                  style={{ flex: 1 }}
                  className={imageSettings.orientation === 'landscape' ? 'active' : ''}
                  onClick={() => onUpdateSettings({ orientation: 'landscape' })}
                >
                  Landscape
                </button>
              </div>
            </div>

            <div className="field">
              <span className="field-label">Fit Mode</span>
              <div className="segmented" style={{ width: '100%' }}>
                <button
                  type="button"
                  style={{ flex: 1 }}
                  className={imageSettings.fitMode === 'contain' ? 'active' : ''}
                  onClick={() => onUpdateSettings({ fitMode: 'contain' })}
                >
                  Fit Full Image
                </button>
                <button
                  type="button"
                  style={{ flex: 1 }}
                  className={imageSettings.fitMode === 'cover' ? 'active' : ''}
                  onClick={() => onUpdateSettings({ fitMode: 'cover' })}
                >
                  Fill Page
                </button>
              </div>
            </div>

            {duplexUnsupported && (
              <div className="alert alert-warning" style={{ fontSize: 12 }}>
                <AlertTriangle size={15} style={{ flexShrink: 0, marginTop: 1 }} />
                <span>
                  <strong>"{selectedPrinter?.name}"</strong> does not support duplex printing. Select a duplex printer or switch to Single Side.
                </span>
              </div>
            )}

            {printerOffline && (
              <div className="alert alert-danger" style={{ fontSize: 12 }}>
                <AlertTriangle size={15} style={{ flexShrink: 0, marginTop: 1 }} />
                <span>
                  <strong>"{selectedPrinter?.name}"</strong> is currently Offline. Reconnect the printer before printing.
                </span>
              </div>
            )}

            <button
              type="button"
              className="btn btn-primary btn-lg"
              disabled={items.length === 0 || !imageSettings.printerName || printing}
              onClick={handlePrintClick}
            >
              <Printer size={17} />
              {printing ? 'Preparing & Printing...' : `Print ${items.length || ''} Image${items.length === 1 ? '' : 's'} in Sequence`}
            </button>
          </div>

          <div className="card">
            <div className="card-header" style={{ marginBottom: 8 }}>
              <h2 className="card-title">
                <Layers size={16} /> Sheet Sequence Preview
              </h2>
            </div>
            <SheetSequencePreview
              images={items}
              printSides={imageSettings.printSides}
              duplexBinding={imageSettings.duplexBinding}
            />
          </div>
        </div>
      </div>

      <ConfirmModal
        open={confirmClear}
        title="Clear Image Queue"
        message={`Remove all ${items.length} image(s) from the print queue? Original files on your computer will remain untouched.`}
        confirmLabel="Clear All Images"
        danger
        onConfirm={() => {
          setConfirmClear(false);
          onClearAll();
        }}
        onCancel={() => setConfirmClear(false)}
      />

      <ConfirmModal
        open={duplexModalOpen}
        title="Printer Does Not Support Duplex"
        message={`"${selectedPrinter?.name}" reports single-sided (simplex) printing only.\n\nCancel to pick a duplex-capable printer, or continue to print one image per sheet (Single Side).`}
        confirmLabel="Print Single-Sided Instead"
        cancelLabel="Change Printer"
        onConfirm={() => {
          setDuplexModalOpen(false);
          void executePrint(true, false);
        }}
        onCancel={() => setDuplexModalOpen(false)}
      />

      <ImageCompareModal
        item={compareItem}
        onClose={() => setCompareItemId(null)}
        onSelectMode={onItemEnhanceModeChange}
        onThresholdChange={onItemThresholdChange}
        onCropChange={onItemCropRectChange}
        onNotify={onNotify}
      />

      <ConfirmModal
        open={dupModalMsg !== null}
        title="Duplicate Image Sequence"
        message={dupModalMsg ?? ''}
        confirmLabel="Print Again"
        onConfirm={() => {
          setDupModalMsg(null);
          void executePrint(false, true);
        }}
        onCancel={() => setDupModalMsg(null)}
      />
    </div>
  );
};
