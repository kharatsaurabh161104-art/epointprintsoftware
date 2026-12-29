import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, ChevronLeft, ChevronRight, Printer, X } from 'lucide-react';
import type { PassportPhotoItem, PrinterInfo } from '../types';
import type { PassportLayoutPlan } from '../utils/passportLayout';
import { loadHtmlImageCached, renderEditedPhotoCanvas } from '../utils/passportCanvas';

interface PassportPrintPreviewModalProps {
  open: boolean;
  layout: PassportLayoutPlan | null;
  photos: PassportPhotoItem[];
  printers: PrinterInfo[];
  printerName: string;
  copies: number;
  printing: boolean;
  onChangePrinter: (name: string) => void;
  onChangeCopies: (copies: number) => void;
  onConfirmPrint: () => void;
  onClose: () => void;
}

export const PassportPrintPreviewModal: React.FC<PassportPrintPreviewModalProps> = ({
  open,
  layout,
  photos,
  printers,
  printerName,
  copies,
  printing,
  onChangePrinter,
  onChangeCopies,
  onConfirmPrint,
  onClose,
}) => {
  const [pageIndex, setPageIndex] = useState(0);
  const [rendering, setRendering] = useState(false);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    if (open) setPageIndex(0);
  }, [open, layout?.pageCount]);

  const photoMap = useMemo(() => {
    const map = new Map<string, PassportPhotoItem>();
    for (const p of photos) map.set(p.id, p);
    return map;
  }, [photos]);

  const activePage = layout?.pages[Math.min(pageIndex, Math.max(0, (layout?.pageCount ?? 1) - 1))] ?? null;
  const selectedPrinter = printers.find((p) => p.name === printerName);

  useEffect(() => {
    if (!open || !layout || !activePage) return;
    let cancelled = false;
    setRendering(true);

    const drawSheet = async () => {
      const canvas = canvasRef.current;
      if (!canvas) return;

      // Exact physical aspect ratio scaled cleanly for sharp on-screen preview
      const previewScale = layout.paperSize === '4R' ? 4.4 : 2.65; // px per mm
      const sheetW = Math.round(layout.paperWidthMm * previewScale);
      const sheetH = Math.round(layout.paperHeightMm * previewScale);

      canvas.width = sheetW;
      canvas.height = sheetH;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';

      // Pure white paper background
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, sheetW, sheetH);

      // Subtle dashed printable-margin guide (preview aid only — never printed)
      ctx.save();
      ctx.strokeStyle = 'rgba(0, 87, 217, 0.28)';
      ctx.lineWidth = 1;
      ctx.setLineDash([4, 4]);
      const mx = layout.marginMm * previewScale;
      ctx.strokeRect(mx, mx, sheetW - mx * 2, sheetH - mx * 2);
      ctx.restore();

      // Pre-render each unique photo appearing on this page ONCE at crisp preview DPI
      const uniqueIds = Array.from(new Set(activePage.slots.map((s) => s.photoId)));
      const renderedMap = new Map<string, HTMLCanvasElement>();

      const slotBaseW = Math.max(20, Math.round(layout.sizeSpec.widthMm * previewScale * 1.5));
      const slotBaseH = Math.max(20, Math.round(layout.sizeSpec.heightMm * previewScale * 1.5));

      for (const pid of uniqueIds) {
        const item = photoMap.get(pid);
        if (!item) continue;
        try {
          const img = await loadHtmlImageCached(item.previewDataUrl);
          if (cancelled) return;
          const rc = renderEditedPhotoCanvas(
            img,
            layout.sizeSpec.widthMm,
            layout.sizeSpec.heightMm,
            item.edit,
            slotBaseW,
            slotBaseH,
            layout.rotated
          );
          renderedMap.set(pid, rc);
        } catch {
          // leave blank placeholder on unexpected decode error
        }
      }

      if (cancelled) return;

      for (const slot of activePage.slots) {
        const x = slot.xMm * previewScale;
        const y = slot.yMm * previewScale;
        const w = slot.widthMm * previewScale;
        const h = slot.heightMm * previewScale;
        const rc = renderedMap.get(slot.photoId);
        if (rc) {
          ctx.drawImage(rc, x, y, w, h);
        } else {
          ctx.fillStyle = '#e5e7eb';
          ctx.fillRect(x, y, w, h);
        }
        ctx.strokeStyle = '#262626';
        ctx.lineWidth = 0.85;
        ctx.strokeRect(x, y, w, h);
      }
    };

    void drawSheet().finally(() => {
      if (!cancelled) setRendering(false);
    });

    return () => {
      cancelled = true;
    };
  }, [open, layout, activePage, photoMap]);

  if (!open || !layout) return null;

  const qtySummary = photos
    .filter((p) => p.quantity > 0)
    .map((p, idx) => `#${idx + 1}: ×${p.quantity}`)
    .join(' · ');

  return (
    <div className="modal-backdrop" onClick={printing ? undefined : onClose}>
      <div className="modal-box pp-preview-modal" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <div>
            <h3 className="modal-title">Direct Print Preview — Passport Photo Sheet</h3>
            <div className="muted" style={{ fontSize: 12 }}>
              Exact physical layout sent at maximum available printer quality through the ePoint Windows Print Helper
            </div>
          </div>
          <button
            type="button"
            className="btn btn-ghost btn-icon"
            disabled={printing}
            onClick={onClose}
            aria-label="Close print preview"
          >
            <X size={16} />
          </button>
        </div>

        <div className="modal-body pp-print-preview-grid">
          {/* Left: Exact sheet canvas preview */}
          <div className="pp-sheet-preview-stage">
            <div className="pp-sheet-canvas-holder">
              {rendering && <div className="pp-crop-loading">Rendering accurate sheet preview...</div>}
              <canvas ref={canvasRef} className="pp-sheet-canvas" />
            </div>

            {layout.pageCount > 1 && (
              <div className="pp-page-pager">
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  disabled={pageIndex === 0}
                  onClick={() => setPageIndex((i) => Math.max(0, i - 1))}
                >
                  <ChevronLeft size={14} /> Previous Page
                </button>
                <span className="fw-bold" style={{ fontSize: 12.5 }}>
                  Page {pageIndex + 1} of {layout.pageCount}
                </span>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  disabled={pageIndex >= layout.pageCount - 1}
                  onClick={() => setPageIndex((i) => Math.min(layout.pageCount - 1, i + 1))}
                >
                  Next Page <ChevronRight size={14} />
                </button>
              </div>
            )}
          </div>

          {/* Right: Layout specs + Printer controls */}
          <div className="pp-print-preview-sidebar">
            <div className="kv-grid" style={{ gridTemplateColumns: '115px 1fr', fontSize: 12 }}>
              <div className="kv-key">Paper Size</div>
              <div className="kv-val fw-bold">{layout.paperSpec.label}</div>

              <div className="kv-key">Photo Size</div>
              <div className="kv-val fw-bold">
                {layout.sizeSpec.label}
                {layout.rotated ? ' (rotated on sheet)' : ''}
              </div>

              <div className="kv-key">Total Photos</div>
              <div className="kv-val fw-bold">{layout.totalPhotos} photo(s)</div>

              <div className="kv-key">Pages</div>
              <div className="kv-val fw-bold">{layout.pageCount} sheet(s)</div>

              <div className="kv-key">Grid Layout</div>
              <div className="kv-val">
                {layout.cols} cols × {layout.rows} rows ({layout.perPage}/page)
              </div>

              <div className="kv-key">Margins / Gap</div>
              <div className="kv-val">
                {layout.marginMm} mm margin · {layout.gapMm} mm spacing
              </div>

              <div className="kv-key">Quantities</div>
              <div className="kv-val" style={{ wordBreak: 'break-word' }}>{qtySummary || '—'}</div>
            </div>

            <div className="pp-divider" />

            <div className="field">
              <span className="field-label">Windows Printer</span>
              <select
                className="select"
                value={printerName}
                disabled={printing}
                onChange={(e) => onChangePrinter(e.target.value)}
              >
                {printers.length === 0 && <option value="">No Windows printers detected</option>}
                {printers.map((p) => (
                  <option key={p.name} value={p.name}>
                    {p.name}
                    {p.isDefault ? ' (Default)' : ''}
                    {p.isOffline ? ' [OFFLINE]' : ''}
                    {p.isInError ? ' [ERROR]' : ''}
                  </option>
                ))}
              </select>
            </div>

            <div className="field">
              <span className="field-label">Sheet Copies</span>
              <input
                type="number"
                className="input"
                min={1}
                max={99}
                disabled={printing}
                value={copies}
                onChange={(e) =>
                  onChangeCopies(Math.max(1, Math.min(99, Number.parseInt(e.target.value, 10) || 1)))
                }
              />
            </div>

            {selectedPrinter?.isOffline && (
              <div className="alert alert-danger" style={{ fontSize: 11.5 }}>
                <AlertTriangle size={15} style={{ flexShrink: 0, marginTop: 1 }} />
                <span>
                  <strong>{selectedPrinter.name}</strong> is Offline. Connect it or select another printer.
                </span>
              </div>
            )}

            {selectedPrinter?.isInError && !selectedPrinter.isOffline && (
              <div className="alert alert-warning" style={{ fontSize: 11.5 }}>
                <AlertTriangle size={15} style={{ flexShrink: 0, marginTop: 1 }} />
                <span>
                  <strong>{selectedPrinter.name}</strong> reports status: {selectedPrinter.statusText}.
                </span>
              </div>
            )}

            <div className="muted" style={{ fontSize: 11, lineHeight: 1.45 }}>
              Blue dashed border indicates printable margin and is not printed. Actual black cutting borders print cleanly around each photo.
              Job is added to the ePoint Print Queue as <strong>Passport Photo</strong>.
            </div>
          </div>
        </div>

        <div className="modal-footer">
          <button type="button" className="btn btn-secondary" disabled={printing} onClick={onClose}>
            Cancel
          </button>
          <button
            type="button"
            className="btn btn-primary"
            disabled={printing || !printerName || layout.totalPhotos === 0}
            onClick={onConfirmPrint}
          >
            <Printer size={15} />
            {printing ? 'Sending to Windows Printer...' : `Print ${layout.pageCount} Sheet${layout.pageCount === 1 ? '' : 's'} Now`}
          </button>
        </div>
      </div>
    </div>
  );
};
