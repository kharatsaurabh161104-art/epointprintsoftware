import React, { useEffect, useRef, useState } from 'react';
import { AlertTriangle, ChevronLeft, ChevronRight, Printer, X } from 'lucide-react';
import type { CardFitMode, PrinterInfo } from '../types';
import type { CardLayoutPlan } from '../utils/aadhaarLayout';
import { loadHtmlImageCached } from '../utils/passportCanvas';

interface AadhaarPrintPreviewModalProps {
  open: boolean;
  layout: CardLayoutPlan | null;
  fitMode: CardFitMode;
  printers: PrinterInfo[];
  printerName: string;
  copies: number;
  printing: boolean;
  onChangePrinter: (name: string) => void;
  onChangeCopies: (copies: number) => void;
  onConfirmPrint: (allowFallbackToSimplex: boolean) => void;
  onClose: () => void;
}

export const AadhaarPrintPreviewModal: React.FC<AadhaarPrintPreviewModalProps> = ({
  open,
  layout,
  fitMode,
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

  const activePage = layout?.pages[Math.min(pageIndex, Math.max(0, (layout?.pageCount ?? 1) - 1))] ?? null;
  const selectedPrinter = printers.find((p) => p.name === printerName);
  const duplexUnsupported =
    layout?.printSides === 'duplex' && selectedPrinter && !selectedPrinter.supportsDuplex;

  useEffect(() => {
    if (!open || !layout || !activePage) return;
    let cancelled = false;
    setRendering(true);

    const drawPage = async () => {
      const canvas = canvasRef.current;
      if (!canvas) return;

      const scale = layout.paperSize === '4R' ? 4.4 : 2.65; // px per mm
      const sheetW = Math.round(layout.paperWidthMm * scale);
      const sheetH = Math.round(layout.paperHeightMm * scale);
      canvas.width = sheetW;
      canvas.height = sheetH;

      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, sheetW, sheetH);

      for (const slot of activePage.slots) {
        const x = slot.xMm * scale;
        const y = slot.yMm * scale;
        const w = slot.widthMm * scale;
        const h = slot.heightMm * scale;

        try {
          const img = await loadHtmlImageCached(slot.dataUrl);
          if (cancelled) return;

          const natW = img.naturalWidth || img.width;
          const natH = img.naturalHeight || img.height;
          ctx.save();
          ctx.beginPath();
          ctx.rect(x, y, w, h);
          ctx.clip();

          if (fitMode === 'cover') {
            const ratio = Math.max(w / Math.max(1, natW), h / Math.max(1, natH));
            const dw = natW * ratio;
            const dh = natH * ratio;
            ctx.drawImage(img, x + (w - dw) / 2, y + (h - dh) / 2, dw, dh);
          } else {
            const ratio = Math.min(w / Math.max(1, natW), h / Math.max(1, natH));
            const dw = natW * ratio;
            const dh = natH * ratio;
            ctx.drawImage(img, x + (w - dw) / 2, y + (h - dh) / 2, dw, dh);
          }
          ctx.restore();
        } catch {
          ctx.fillStyle = '#f1f5f9';
          ctx.fillRect(x, y, w, h);
        }

        // Crisp 0.2 mm black cutting border
        ctx.strokeStyle = '#000000';
        ctx.lineWidth = Math.max(0.8, 0.2 * scale);
        ctx.strokeRect(x, y, w, h);
      }
    };

    void drawPage().finally(() => {
      if (!cancelled) setRendering(false);
    });

    return () => {
      cancelled = true;
    };
  }, [open, layout, activePage, fitMode]);

  if (!open || !layout || !activePage) return null;

  return (
    <div className="modal-backdrop" onClick={printing ? undefined : onClose}>
      <div className="modal-box cp-preview-modal" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <div>
            <h3 className="modal-title">Direct Print Preview — Aadhaar Card Print</h3>
            <div className="muted" style={{ fontSize: 12 }}>
              Exact physical layout ({layout.cardWidthMm} × {layout.cardHeightMm} mm per card) at maximum available printer quality · Temp files auto-deleted after spooling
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

        <div className="modal-body cp-preview-grid">
          <div className="cp-sheet-stage">
            <div className="badge badge-info">{activePage.label}</div>
            <div style={{ position: 'relative', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
              {rendering && <div className="pp-crop-loading">Rendering accurate preview...</div>}
              <canvas ref={canvasRef} className="cp-sheet-canvas" />
            </div>

            {layout.pageCount > 1 && (
              <div className="pp-page-pager">
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  disabled={pageIndex === 0}
                  onClick={() => setPageIndex((i) => Math.max(0, i - 1))}
                >
                  <ChevronLeft size={14} /> Previous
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
                  Next <ChevronRight size={14} />
                </button>
              </div>
            )}
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <div className="kv-grid" style={{ gridTemplateColumns: '108px 1fr', fontSize: 12 }}>
              <div className="kv-key">Paper Size</div>
              <div className="kv-val fw-bold">{layout.paperSpec.label}</div>

              <div className="kv-key">Card Size</div>
              <div className="kv-val fw-bold">
                {layout.cardWidthMm} × {layout.cardHeightMm} mm
              </div>

              <div className="kv-key">Print Mode</div>
              <div className="kv-val fw-bold">
                {layout.printSides === 'duplex' ? 'Both Sides (Long Edge Duplex)' : 'Single Side'}
              </div>

              <div className="kv-key">Aadhaar Cards</div>
              <div className="kv-val fw-bold">{layout.cardCount} card(s)</div>

              <div className="kv-key">Pages</div>
              <div className="kv-val fw-bold">{layout.pageCount} page(s)</div>

              <div className="kv-key">Fit Mode</div>
              <div className="kv-val">
                {fitMode === 'cover' ? 'Fill Card Box' : 'Keep Proportions'}
              </div>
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
                    {p.supportsDuplex ? ' · Duplex' : ' · Simplex Only'}
                  </option>
                ))}
              </select>
            </div>

            <div className="field">
              <span className="field-label">Copies</span>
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
                  <strong>{selectedPrinter.name}</strong> is Offline. Connect it or pick another printer.
                </span>
              </div>
            )}

            {duplexUnsupported && (
              <div className="alert alert-warning" style={{ fontSize: 11.5 }}>
                <AlertTriangle size={15} style={{ flexShrink: 0, marginTop: 1 }} />
                <span>
                  <strong>{selectedPrinter?.name}</strong> does not report duplex support. Printing will send separate front/back pages if you continue single-sided.
                </span>
              </div>
            )}

            <div className="muted" style={{ fontSize: 11, lineHeight: 1.45 }}>
              Queue Job Type: <strong>Aadhaar Card Print</strong>. No passwords, Aadhaar numbers, or filenames are saved in print history.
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
            disabled={printing || !printerName}
            onClick={() => onConfirmPrint(Boolean(duplexUnsupported))}
          >
            <Printer size={15} />
            {printing
              ? 'Sending to Windows Printer...'
              : duplexUnsupported
                ? 'Print Pages (Simplex)'
                : `Print ${layout.pageCount} Page${layout.pageCount === 1 ? '' : 's'} Now`}
          </button>
        </div>
      </div>
    </div>
  );
};
