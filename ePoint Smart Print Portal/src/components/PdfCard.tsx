import React from 'react';
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  Eye,
  FileText,
  GripVertical,
  Layers,
  Loader2,
  Lock,
  Printer,
  Trash2,
} from 'lucide-react';
import type { OrientationMode, PdfQueueItem, PrinterInfo } from '../types';
import { formatBytes } from '../utils/format';
import { buildMixedSheetPlan, hasActivePageOverrides, summarizeSideRanges } from '../utils/mixedDuplex';
import { parsePageRangeClient } from '../utils/pageRange';

interface PdfCardProps {
  item: PdfQueueItem;
  index: number;
  total: number;
  printers: PrinterInfo[];
  printing: boolean;
  dragOver: boolean;
  onUpdate: (id: string, patch: Partial<PdfQueueItem>) => void;
  onRemove: (id: string) => void;
  onPreview: (item: PdfQueueItem, initialPage?: number) => void;
  onOpenMixedSides: (item: PdfQueueItem) => void;
  onPrintSingle: (item: PdfQueueItem) => void;
  onMove: (id: string, dir: 'up' | 'down') => void;
  onDragStart: (index: number) => void;
  onDragEnter: (index: number) => void;
  onDragEnd: () => void;
}

const PAPER_OPTIONS = ['A4', 'Letter', 'Legal', 'A5', 'A3'];

function formatConverterBadge(converterUsed: PdfQueueItem['converterUsed']): string | null {
  switch (converterUsed) {
    case 'libreoffice':
      return 'LibreOffice PDF';
    case 'ms_office':
      return 'MS Office PDF';
    case 'builtin_image':
      return 'Lossless Image PDF';
    case 'builtin_text':
      return 'Paginated TXT';
    default:
      return null;
  }
}

export const PdfCard: React.FC<PdfCardProps> = ({
  item,
  index,
  total,
  printers,
  printing,
  dragOver,
  onUpdate,
  onRemove,
  onPreview,
  onOpenMixedSides,
  onPrintSingle,
  onMove,
  onDragStart,
  onDragEnter,
  onDragEnd,
}) => {
  const isReady = item.conversionStatus === 'ready' && Boolean(item.printablePath) && item.pageCount > 0;
  const selectedPrinter = printers.find((p) => p.name === item.printerName);
  const printerOffline = selectedPrinter?.isOffline;
  const printerError = selectedPrinter?.isInError;

  const rangeEval =
    isReady && item.pageMode === 'custom'
      ? parsePageRangeClient(item.pageRange, item.pageCount)
      : { ok: true, pages: Array.from({ length: Math.max(0, item.pageCount) }, (_, i) => i + 1) };

  const selectedPages = rangeEval.ok ? rangeEval.pages : [];
  const mixedPlan = isReady && rangeEval.ok
    ? buildMixedSheetPlan(selectedPages, item.printSides, item.pageSideMap)
    : null;
  const hasOverrides = isReady && rangeEval.ok && hasActivePageOverrides(selectedPages, item.printSides, item.pageSideMap);
  const mixedRanges = mixedPlan && hasOverrides
    ? summarizeSideRanges(selectedPages, item.printSides, item.pageSideMap)
    : [];
  const pagesToPrint = selectedPages.length;
  const physicalSheets = mixedPlan
    ? mixedPlan.physicalSheetsPerCopy * Math.max(1, item.copies)
    : 0;
  const duplexUnsupported = Boolean(mixedPlan?.hasDuplex) && Boolean(selectedPrinter) && !selectedPrinter?.supportsDuplex;
  const converterNote = formatConverterBadge(item.converterUsed);

  return (
    <div
      className={`pdf-card ${item.selected ? 'selected' : ''} ${dragOver ? 'drag-over' : ''}`}
      draggable
      onDragStart={(e) => {
        e.dataTransfer.effectAllowed = 'move';
        e.dataTransfer.setData('text/plain', String(index));
        onDragStart(index);
      }}
      onDragOver={(e) => e.preventDefault()}
      onDragEnter={() => onDragEnter(index)}
      onDragEnd={onDragEnd}
    >
      <div className="pdf-card-top">
        <div className="drag-handle" title="Drag to reorder print queue">
          <GripVertical size={17} />
        </div>

        <input
          type="checkbox"
          className="checkbox"
          disabled={!isReady || item.isEncrypted}
          checked={item.selected && isReady && !item.isEncrypted}
          onChange={(e) => onUpdate(item.id, { selected: e.target.checked })}
          aria-label={`Select ${item.fileName}`}
        />

        <span className="order-pill">#{index + 1}</span>

        <div className="pdf-title-area">
          <div className="pdf-filename" title={item.path}>
            {item.fileName}
          </div>
          <div className="pdf-meta">
            <span className="badge badge-info" style={{ padding: '1px 7px' }}>
              {item.formatLabel}
            </span>
            {isReady ? (
              <span>
                {item.pageCount} page{item.pageCount === 1 ? '' : 's'}
              </span>
            ) : (
              <span className="badge badge-danger" style={{ padding: '1px 7px' }}>
                Conversion Failed
              </span>
            )}
            <span>·</span>
            <span>{formatBytes(item.fileSize)}</span>
            {converterNote && isReady && (
              <span className="badge badge-success" style={{ padding: '1px 7px' }}>
                {converterNote}
              </span>
            )}
            {mixedPlan?.isMixed && (
              <span className="badge badge-warning" style={{ padding: '1px 7px' }}>
                Mixed Sides
              </span>
            )}
            {!mixedPlan?.isMixed && hasOverrides && (
              <span className="badge badge-info" style={{ padding: '1px 7px' }}>
                Page Overrides
              </span>
            )}
            {item.isEncrypted && (
              <span className="badge badge-danger" style={{ padding: '1px 7px' }}>
                <Lock size={11} /> Password-protected
              </span>
            )}
            {item.lastJobId && (
              <span className="badge badge-info" style={{ padding: '1px 7px' }}>
                Last Job: {item.lastJobId}
              </span>
            )}
          </div>
        </div>

        <div className="row" style={{ gap: 4 }}>
          <button
            type="button"
            className="btn btn-ghost btn-icon"
            disabled={index === 0}
            title="Move up"
            onClick={() => onMove(item.id, 'up')}
          >
            <ArrowUp size={15} />
          </button>
          <button
            type="button"
            className="btn btn-ghost btn-icon"
            disabled={index === total - 1}
            title="Move down"
            onClick={() => onMove(item.id, 'down')}
          >
            <ArrowDown size={15} />
          </button>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            disabled={!isReady || item.isEncrypted}
            onClick={() => onPreview(item, 1)}
          >
            <Eye size={14} /> Preview
          </button>
          <button
            type="button"
            className={`btn btn-sm ${hasOverrides ? 'btn-primary' : 'btn-secondary'}`}
            disabled={!isReady || item.isEncrypted || !rangeEval.ok}
            onClick={() => onOpenMixedSides(item)}
            title="Configure page-by-page single-sided / double-sided printing & view sheet pairing"
          >
            <Layers size={14} /> Mixed Sides
          </button>
          <button
            type="button"
            className="btn btn-primary btn-sm"
            disabled={printing || !isReady || !item.printerName || !rangeEval.ok || item.isEncrypted}
            onClick={() => onPrintSingle(item)}
          >
            <Printer size={14} /> Print
          </button>
          <button
            type="button"
            className="btn btn-danger btn-icon"
            title="Remove document from queue"
            onClick={() => onRemove(item.id)}
          >
            <Trash2 size={15} />
          </button>
        </div>
      </div>

      {!isReady ? (
        <div className="pdf-card-body" style={{ display: 'block' }}>
          <div className="alert alert-danger" style={{ padding: '10px 14px', fontSize: 12.5 }}>
            <AlertTriangle size={16} style={{ flexShrink: 0, marginTop: 1 }} />
            <div>
              <strong>Cannot print "{item.fileName}":</strong>{' '}
              {item.conversionError || 'Document conversion failed or file is corrupted.'}
              {item.conversionMissingEngine && (
                <div style={{ marginTop: 4, fontSize: 11.5 }}>
                  Install <strong>LibreOffice</strong> (free, offline headless conversion) or <strong>Microsoft Office</strong> and re-upload this file.
                </div>
              )}
            </div>
          </div>
        </div>
      ) : (
        <>
          <div className="pdf-card-body">
            {/* Thumbnail Strip (from native PDF or converted printable PDF) */}
            <div>
              <div className="field-label" style={{ marginBottom: 6 }}>
                {item.category === 'pdf' ? 'Page Preview (PDF.js)' : 'Converted PDF Preview'}
              </div>
              <div className="pdf-thumb-strip">
                {item.thumbStatus === 'loading' && (
                  <div
                    className="pdf-thumb-box"
                    style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', width: 64 }}
                  >
                    <Loader2 size={18} className="spin" color="#0057d9" />
                  </div>
                )}
                {item.thumbStatus === 'error' && (
                  <div
                    className="pdf-thumb-more"
                    style={{ width: 120, flexDirection: 'column', gap: 4, padding: 6, textAlign: 'center' }}
                  >
                    <FileText size={16} />
                    <span>{item.isEncrypted ? 'Locked PDF' : 'No thumb'}</span>
                  </div>
                )}
                {item.thumbnails.map((url, tIdx) => (
                  <button
                    key={tIdx}
                    type="button"
                    className="pdf-thumb-box"
                    title={`Preview page ${tIdx + 1}`}
                    onClick={() => onPreview(item, tIdx + 1)}
                  >
                    <img src={url} alt={`${item.fileName} page ${tIdx + 1}`} />
                    <span className="pdf-thumb-page">{tIdx + 1}</span>
                  </button>
                ))}
                {item.pageCount > item.thumbnails.length && item.thumbStatus === 'ready' && (
                  <button
                    type="button"
                    className="pdf-thumb-more"
                    onClick={() => onPreview(item, item.thumbnails.length + 1)}
                  >
                    +{item.pageCount - item.thumbnails.length}
                  </button>
                )}
              </div>
            </div>

            {/* Independent Settings Panel */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <div className="pdf-settings-grid">
                {/* 1. Copies */}
                <div className="field">
                  <span className="field-label">Copies (Independent)</span>
                  <div className="copies-row">
                    <div className="segmented">
                      {(['1', '2', '3', 'custom'] as const).map((preset) => (
                        <button
                          key={preset}
                          type="button"
                          className={item.copiesPreset === preset ? 'active' : ''}
                          onClick={() => {
                            if (preset === 'custom') {
                              onUpdate(item.id, {
                                copiesPreset: 'custom',
                                copies: Math.max(1, item.copies),
                              });
                            } else {
                              onUpdate(item.id, {
                                copiesPreset: preset,
                                copies: Number(preset),
                              });
                            }
                          }}
                        >
                          {preset === 'custom' ? 'Custom' : preset}
                        </button>
                      ))}
                    </div>
                    {item.copiesPreset === 'custom' && (
                      <input
                        type="number"
                        min={1}
                        max={999}
                        className="copies-custom-input"
                        value={item.copies}
                        onChange={(e) => {
                          const val = Math.max(1, Math.min(999, Number.parseInt(e.target.value, 10) || 1));
                          onUpdate(item.id, { copies: val });
                        }}
                      />
                    )}
                  </div>
                </div>

                {/* 2. Print Sides */}
                <div className="field">
                  <span className="field-label">Print Sides</span>
                  <div className="segmented">
                    <button
                      type="button"
                      className={item.printSides === 'single' ? 'active' : ''}
                      onClick={() => onUpdate(item.id, { printSides: 'single' })}
                    >
                      Single Side
                    </button>
                    <button
                      type="button"
                      className={item.printSides === 'duplex' ? 'active' : ''}
                      onClick={() => onUpdate(item.id, { printSides: 'duplex' })}
                    >
                      Both Sides
                    </button>
                  </div>
                </div>

                {/* 3. Duplex Binding */}
                <div className="field">
                  <span className="field-label">Duplex Binding</span>
                  <div className="segmented">
                    <button
                      type="button"
                      disabled={item.printSides !== 'duplex'}
                      className={item.printSides === 'duplex' && item.duplexBinding === 'long_edge' ? 'active' : ''}
                      onClick={() => onUpdate(item.id, { duplexBinding: 'long_edge' })}
                    >
                      Long Edge
                    </button>
                    <button
                      type="button"
                      disabled={item.printSides !== 'duplex'}
                      className={item.printSides === 'duplex' && item.duplexBinding === 'short_edge' ? 'active' : ''}
                      onClick={() => onUpdate(item.id, { duplexBinding: 'short_edge' })}
                    >
                      Short Edge
                    </button>
                  </div>
                </div>

                {/* 4. Printer */}
                <div className="field">
                  <span className="field-label">Windows Printer</span>
                  <select
                    className="select"
                    value={item.printerName}
                    onChange={(e) => onUpdate(item.id, { printerName: e.target.value })}
                  >
                    {printers.length === 0 && <option value="">No Windows printers detected</option>}
                    {printers.map((p) => (
                      <option key={p.name} value={p.name}>
                        {p.name}
                        {p.isDefault ? ' (Default)' : ''}
                        {p.isOffline ? ' [OFFLINE]' : ''}
                        {p.isInError ? ` [${p.statusText}]` : ''}
                        {p.supportsDuplex ? ' · Duplex' : ' · Simplex Only'}
                      </option>
                    ))}
                  </select>
                </div>

                {/* 5. Paper Size & Orientation */}
                <div className="field">
                  <span className="field-label">Paper Size / Orientation</span>
                  <div className="row" style={{ gap: 6 }}>
                    <select
                      className="select"
                      style={{ flex: 1, minWidth: 78 }}
                      value={item.paperSize || 'A4'}
                      onChange={(e) => onUpdate(item.id, { paperSize: e.target.value })}
                    >
                      {PAPER_OPTIONS.map((sz) => (
                        <option key={sz} value={sz}>{sz}</option>
                      ))}
                    </select>
                    <select
                      className="select"
                      style={{ flex: 1, minWidth: 92 }}
                      value={item.orientation}
                      onChange={(e) => onUpdate(item.id, { orientation: e.target.value as OrientationMode })}
                    >
                      <option value="auto">Auto</option>
                      <option value="portrait">Portrait</option>
                      <option value="landscape">Landscape</option>
                    </select>
                  </div>
                </div>

                {/* 6. Page Selection */}
                <div className="field">
                  <span className="field-label">Page Selection</span>
                  <div className="row" style={{ gap: 6 }}>
                    <div className="segmented">
                      <button
                        type="button"
                        className={item.pageMode === 'all' ? 'active' : ''}
                        onClick={() => onUpdate(item.id, { pageMode: 'all' })}
                      >
                        All
                      </button>
                      <button
                        type="button"
                        className={item.pageMode === 'custom' ? 'active' : ''}
                        onClick={() => onUpdate(item.id, { pageMode: 'custom' })}
                      >
                        Custom
                      </button>
                    </div>
                    {item.pageMode === 'custom' && (
                      <input
                        type="text"
                        placeholder={`e.g. 1-${Math.min(3, Math.max(1, item.pageCount))}`}
                        className={`input ${!rangeEval.ok ? 'invalid' : ''}`}
                        style={{ height: 32, flex: 1, minWidth: 96 }}
                        value={item.pageRange}
                        onChange={(e) => onUpdate(item.id, { pageRange: e.target.value })}
                      />
                    )}
                  </div>
                  {item.pageMode === 'custom' && !rangeEval.ok && (
                    <span className="field-error">{rangeEval.error}</span>
                  )}
                </div>
              </div>

              {duplexUnsupported && (
                <div className="alert alert-warning" style={{ padding: '8px 12px', fontSize: 12 }}>
                  <AlertTriangle size={15} style={{ flexShrink: 0, marginTop: 1 }} />
                  <span>
                    <strong>Manual Duplex Required:</strong> "{selectedPrinter?.name}" reports single-sided (simplex) only. Clicking Print will guide you through a safe 2-pass manual duplex workflow (Pass 1 Fronts → Flip Stack → Pass 2 Backs).
                  </span>
                </div>
              )}

              {(printerOffline || printerError) && (
                <div className="alert alert-danger" style={{ padding: '8px 12px', fontSize: 12 }}>
                  <AlertTriangle size={15} style={{ flexShrink: 0, marginTop: 1 }} />
                  <span>
                    <strong>Printer attention:</strong> "{selectedPrinter?.name}" currently reports <strong>{selectedPrinter?.statusText}</strong>. Check power/USB/network connection before printing.
                  </span>
                </div>
              )}

              {item.lastError && (
                <div className="alert alert-danger" style={{ padding: '8px 12px', fontSize: 12 }}>
                  <AlertTriangle size={15} style={{ flexShrink: 0, marginTop: 1 }} />
                  <span>Last attempt failed: {item.lastError}</span>
                </div>
              )}
            </div>
          </div>

          <div className="pdf-card-footer">
            <div className="row wrap" style={{ gap: 8 }}>
              <span>
                Independent job: <strong>{item.copies}</strong> {item.copies === 1 ? 'copy' : 'copies'} ·{' '}
                <strong>
                  {mixedPlan?.isMixed
                    ? `Mixed Sides (${item.duplexBinding === 'short_edge' ? 'Short Edge' : 'Long Edge'})`
                    : (mixedPlan?.hasDuplex ?? (item.printSides === 'duplex'))
                      ? `Both Sides (${item.duplexBinding === 'short_edge' ? 'Short Edge' : 'Long Edge'})`
                      : 'Single Side'}
                </strong>{' '}
                · <strong>{item.paperSize || 'A4'}</strong> ·{' '}
                <strong>{item.pageMode === 'all' ? `All ${item.pageCount} page(s)` : `Pages ${item.pageRange || '—'} (${pagesToPrint})`}</strong>
              </span>
              {mixedRanges.length > 0 && (
                <span className="muted" style={{ fontSize: 11.5 }}>
                  [{mixedRanges.map((r) => `${r.label}:${r.side === 'duplex' ? 'D' : 'S'}`).join(' · ')}]
                </span>
              )}
            </div>
            <span className="muted">
              {rangeEval.ok && mixedPlan ? (
                <>
                  {mixedPlan.hasDuplex ? (
                    <>
                      {mixedPlan.isMixed ? `${mixedPlan.singleSidedPages}S+${mixedPlan.doubleSidedPages}D` : `${pagesToPrint}p`} ·{' '}
                      {mixedPlan.blankBackingSides} blank · {mixedPlan.physicalSheetsPerCopy} sh/copy × {item.copies} ={' '}
                    </>
                  ) : (
                    <>
                      {pagesToPrint}p × {item.copies} ={' '}
                    </>
                  )}
                  <strong style={{ color: 'var(--brand-navy)' }}>
                    {physicalSheets} physical {physicalSheets === 1 ? 'sheet' : 'sheets'}
                  </strong>{' '}
                  · Never merged with other documents
                </>
              ) : (
                <span style={{ color: 'var(--danger)' }}>Invalid page range — sheet count pending</span>
              )}
            </span>
          </div>
        </>
      )}
    </div>
  );
};
