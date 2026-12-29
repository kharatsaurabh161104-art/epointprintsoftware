import React, { useEffect, useRef, useState } from 'react';
import { AlertTriangle, ChevronLeft, ChevronRight, Printer, X } from 'lucide-react';
import type { CardFitMode, PrinterInfo } from '../types';
import type { AyushmanLayoutPlan } from '../utils/ayushmanLayout';
import { loadHtmlImageCached } from '../utils/passportCanvas';

interface AyushmanPrintPreviewModalProps {
  open: boolean;
  layout: AyushmanLayoutPlan | null;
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

interface FrontBannerPreview {
  topColor: string | null;
  bottomColor: string | null;
  trimTopPx: number;
  trimBotPx: number;
  trimLeftPx: number;
  trimRightPx: number;
}

function sampleFrontBannerPreview(img: HTMLImageElement): FrontBannerPreview {
  const natW = img.naturalWidth || img.width;
  const natH = img.naturalHeight || img.height;
  if (natW < 8 || natH < 8) {
    return { topColor: null, bottomColor: null, trimTopPx: 0, trimBotPx: 0, trimLeftPx: 0, trimRightPx: 0 };
  }
  const c = document.createElement('canvas');
  c.width = natW;
  c.height = natH;
  const ctx = c.getContext('2d');
  if (!ctx) return { topColor: null, bottomColor: null, trimTopPx: 0, trimBotPx: 0, trimLeftPx: 0, trimRightPx: 0 };
  ctx.drawImage(img, 0, 0);
  const { data } = ctx.getImageData(0, 0, natW, natH);
  c.width = 0;
  c.height = 0;

  const findModal = (yStart: number, yEnd: number): { r: number; g: number; b: number } | null => {
    const counts = new Map<number, { count: number; rSum: number; gSum: number; bSum: number }>();
    let total = 0;
    let chromatic = 0;
    const xStep = Math.max(1, Math.floor(natW / 320));
    const yStep = Math.max(1, Math.floor((yEnd - yStart) / 36));
    for (let y = yStart; y < yEnd; y += yStep) {
      const rowOff = y * natW * 4;
      for (let x = 0; x < natW; x += xStep) {
        total++;
        const o = rowOff + x * 4;
        const r = data[o];
        const g = data[o + 1];
        const b = data[o + 2];
        const maxC = Math.max(r, g, b);
        const minC = Math.min(r, g, b);
        if (maxC - minC < 25) continue;
        chromatic++;
        const key = ((r >> 2) << 12) | ((g >> 2) << 6) | (b >> 2);
        const cur = counts.get(key);
        if (cur) {
          cur.count++;
          cur.rSum += r;
          cur.gSum += g;
          cur.bSum += b;
        } else {
          counts.set(key, { count: 1, rSum: r, gSum: g, bSum: b });
        }
      }
    }
    if (total === 0 || chromatic / total < 0.35 || counts.size === 0) return null;
    let best: { count: number; rSum: number; gSum: number; bSum: number } | null = null;
    for (const entry of counts.values()) {
      if (!best || entry.count > best.count) best = entry;
    }
    if (!best || best.count / total < 0.28) return null;
    return {
      r: Math.round(best.rSum / best.count),
      g: Math.round(best.gSum / best.count),
      b: Math.round(best.bSum / best.count),
    };
  };

  const depth = Math.max(4, Math.round(natH * 0.08));
  const top = findModal(0, Math.min(natH, depth));
  const bot = findModal(Math.max(0, natH - depth), natH);
  const maxTrim = Math.min(28, Math.max(2, Math.round(natH * 0.012)));
  const xStep = Math.max(1, Math.floor(natW / 240));
  const matchRatio = (y: number, col: { r: number; g: number; b: number }): number => {
    let matched = 0;
    let checked = 0;
    const rowOff = y * natW * 4;
    const xStart = Math.floor(natW * 0.03);
    const xEnd = Math.ceil(natW * 0.97);
    for (let x = xStart; x < xEnd; x += xStep) {
      checked++;
      const o = rowOff + x * 4;
      const dist = Math.hypot(data[o] - col.r, data[o + 1] - col.g, data[o + 2] - col.b);
      if (dist <= 18) matched++;
    }
    return checked > 0 ? matched / checked : 0;
  };

  let trimTopPx = 0;
  if (top) {
    for (let y = 0; y < maxTrim; y++) {
      if (matchRatio(y, top) >= 0.85) {
        trimTopPx = y;
        break;
      }
    }
  }
  let trimBotPx = 0;
  if (bot) {
    for (let i = 0; i < maxTrim; i++) {
      if (matchRatio(natH - 1 - i, bot) >= 0.85) {
        trimBotPx = i;
        break;
      }
    }
  }

  let trimLeftPx = 0;
  let trimRightPx = 0;
  if (top && bot) {
    const maxTrimX = Math.min(20, Math.max(2, Math.round(natW * 0.01)));
    const topBandY = Math.min(natH - 1, trimTopPx + Math.max(2, Math.round(natH * 0.015)));
    const botBandY = Math.max(0, natH - 1 - trimBotPx - Math.max(2, Math.round(natH * 0.015)));
    const isSolid = (x: number): boolean => {
      const oT = (topBandY * natW + x) * 4;
      const oB = (botBandY * natW + x) * 4;
      return (
        Math.hypot(data[oT] - top.r, data[oT + 1] - top.g, data[oT + 2] - top.b) <= 18 &&
        Math.hypot(data[oB] - bot.r, data[oB + 1] - bot.g, data[oB + 2] - bot.b) <= 18
      );
    };
    for (let x = 0; x < maxTrimX; x++) {
      if (isSolid(x)) {
        trimLeftPx = x;
        break;
      }
    }
    for (let i = 0; i < maxTrimX; i++) {
      if (isSolid(natW - 1 - i)) {
        trimRightPx = i;
        break;
      }
    }
  }

  return {
    topColor: top ? `rgb(${top.r}, ${top.g}, ${top.b})` : null,
    bottomColor: bot ? `rgb(${bot.r}, ${bot.g}, ${bot.b})` : null,
    trimTopPx,
    trimBotPx,
    trimLeftPx,
    trimRightPx,
  };
}

export const AyushmanPrintPreviewModal: React.FC<AyushmanPrintPreviewModalProps> = ({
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

      const scale = layout.paperSize === '4R' ? 4.4 : 2.65;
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

          let sx = 0;
          let sw = natW;
          let sy = 0;
          let sh = natH;
          let banners: FrontBannerPreview | null = null;
          if (slot.side === 'front' && fitMode === 'contain') {
            banners = sampleFrontBannerPreview(img);
            if (
              natW - banners.trimLeftPx - banners.trimRightPx >= Math.round(natW * 0.95) &&
              natH - banners.trimTopPx - banners.trimBotPx >= Math.round(natH * 0.9)
            ) {
              sx = banners.trimLeftPx;
              sw = natW - banners.trimLeftPx - banners.trimRightPx;
              sy = banners.trimTopPx;
              sh = natH - banners.trimTopPx - banners.trimBotPx;
            }
          }

          const ratio =
            fitMode === 'cover'
              ? Math.max(w / Math.max(1, sw), h / Math.max(1, sh))
              : Math.min(w / Math.max(1, sw), h / Math.max(1, sh));
          const dw = sw * ratio;
          const dh = sh * ratio;
          const dx = x + (w - dw) / 2;
          const dy = y + (h - dh) / 2;

          // Match PDF/JPG/Direct Print: fill top orange & bottom dark green strips on Front card only
          if (
            slot.side === 'front' &&
            fitMode === 'contain' &&
            dh < h - 0.5 &&
            banners?.topColor &&
            banners?.bottomColor
          ) {
            const fillX = dw >= w - 0.5 ? x : dx;
            const fillW = dw >= w - 0.5 ? w : dw;
            ctx.fillStyle = banners.topColor;
            ctx.fillRect(fillX, y, fillW, h / 2);
            ctx.fillStyle = banners.bottomColor;
            ctx.fillRect(fillX, y + h / 2, fillW, h / 2);
          }

          ctx.drawImage(img, sx, sy, sw, sh, dx, dy, dw, dh);
          ctx.restore();
        } catch {
          ctx.fillStyle = '#f1f5f9';
          ctx.fillRect(x, y, w, h);
        }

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
            <h3 className="modal-title">Direct Print Preview — Ayushman Card Print</h3>
            <div className="muted" style={{ fontSize: 12 }}>
              Exact physical layout ({layout.cardWidthMm} × {layout.cardHeightMm} mm) at maximum available printer quality · Temp files deleted after spooling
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

              <div className="kv-key">Margins / Gap</div>
              <div className="kv-val">
                {layout.marginMm} mm · {layout.gapMm} mm
              </div>

              <div className="kv-key">Ayushman Cards</div>
              <div className="kv-val fw-bold">{layout.cardCount} card(s)</div>

              <div className="kv-key">Pages</div>
              <div className="kv-val fw-bold">{layout.pageCount} page(s)</div>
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
                  <strong>{selectedPrinter?.name}</strong> does not report duplex support. Printing will send separate front/reverse pages if you continue single-sided.
                </span>
              </div>
            )}

            <div className="muted" style={{ fontSize: 11, lineHeight: 1.45 }}>
              Queue Job Type: <strong>Ayushman Card Print</strong>. No personal names, IDs, or filenames are saved in print history.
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
