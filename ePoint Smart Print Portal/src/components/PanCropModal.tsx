import React, { useEffect, useRef, useState } from 'react';
import { Check, RotateCcw, X } from 'lucide-react';
import type { NormalizedRect, PanCardItem } from '../types';
import { recropFromPagePreview } from '../utils/panPdf';

interface PanCropModalProps {
  open: boolean;
  card: PanCardItem | null;
  onApply: (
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
  ) => void;
  onClose: () => void;
}

type SideKey = 'front' | 'back';
type DragHandle = 'move' | 'nw' | 'ne' | 'se' | 'sw';

function clampRect(r: NormalizedRect): NormalizedRect {
  const w = Math.max(0.08, Math.min(0.95, r.w));
  const h = Math.max(0.05, Math.min(0.60, r.h));
  const x = Math.max(0, Math.min(1 - w, r.x));
  const y = Math.max(0, Math.min(1 - h, r.y));
  return { x, y, w, h };
}

export const PanCropModal: React.FC<PanCropModalProps> = ({ open, card, onApply, onClose }) => {
  const [frontRect, setFrontRect] = useState<NormalizedRect>({ x: 0.115, y: 0.772, w: 0.393, h: 0.175 });
  const [backRect, setBackRect] = useState<NormalizedRect>({ x: 0.518, y: 0.772, w: 0.393, h: 0.175 });
  const [activeSide, setActiveSide] = useState<SideKey>('front');
  const [stageSize, setStageSize] = useState<{ w: number; h: number }>({ w: 620, h: 320 });
  const [applying, setApplying] = useState(false);

  const imgRef = useRef<HTMLImageElement | null>(null);
  const dragRef = useRef<{
    side: SideKey;
    handle: DragHandle;
    startX: number;
    startY: number;
    startRect: NormalizedRect;
  } | null>(null);

  useEffect(() => {
    if (!open || !card) return;
    setFrontRect(card.frontCropRect ?? { x: 0.115, y: 0.772, w: 0.393, h: 0.175 });
    setBackRect(card.backCropRect ?? { x: 0.518, y: 0.772, w: 0.393, h: 0.175 });
    setActiveSide('front');
  }, [open, card?.id]);

  // Display zoomed lower band of the page (y from 55% to 100%) so card edges are large & easy to fine-tune!
  const VIEW_Y_START = 0.55;
  const VIEW_Y_SPAN = 1 - VIEW_Y_START;

  const toViewTopPct = (ny: number) => ((ny - VIEW_Y_START) / VIEW_Y_SPAN) * 100;
  const toViewHeightPct = (nh: number) => (nh / VIEW_Y_SPAN) * 100;

  const handleImgLoad = () => {
    const el = imgRef.current;
    if (!el) return;
    const natW = el.naturalWidth || 1000;
    const natH = el.naturalHeight || 1414;
    const displayW = 760;
    const displayH = Math.round(displayW * ((natH * VIEW_Y_SPAN) / natW));
    setStageSize({ w: displayW, h: Math.max(220, Math.min(440, displayH)) });
  };

  const handlePointerDown = (e: React.PointerEvent, side: SideKey, handle: DragHandle) => {
    e.preventDefault();
    e.stopPropagation();
    setActiveSide(side);
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    dragRef.current = {
      side,
      handle,
      startX: e.clientX,
      startY: e.clientY,
      startRect: side === 'front' ? { ...frontRect } : { ...backRect },
    };
  };

  const handlePointerMove = (e: React.PointerEvent) => {
    const drag = dragRef.current;
    if (!drag || stageSize.w <= 0 || stageSize.h <= 0) return;

    const dx = (e.clientX - drag.startX) / stageSize.w;
    const dy = ((e.clientY - drag.startY) / stageSize.h) * VIEW_Y_SPAN;
    const s = drag.startRect;
    let next = { ...s };

    if (drag.handle === 'move') {
      next.x = s.x + dx;
      next.y = s.y + dy;
    } else {
      if (drag.handle.includes('e')) next.w = s.w + dx;
      if (drag.handle.includes('w')) {
        next.x = s.x + dx;
        next.w = s.w - dx;
      }
      if (drag.handle.includes('s')) next.h = s.h + dy;
      if (drag.handle.includes('n')) {
        next.y = s.y + dy;
        next.h = s.h - dy;
      }
    }

    const clamped = clampRect(next);
    if (drag.side === 'front') setFrontRect(clamped);
    else setBackRect(clamped);
  };

  const handlePointerUp = (e: React.PointerEvent) => {
    if (dragRef.current) {
      try {
        (e.currentTarget as HTMLElement).releasePointerCapture(e.pointerId);
      } catch {
        // ignore
      }
      dragRef.current = null;
    }
  };

  const handleResetAuto = () => {
    if (!card) return;
    if (card.autoFrontCropRect) setFrontRect(card.autoFrontCropRect);
    if (card.autoBackCropRect) setBackRect(card.autoBackCropRect);
  };

  const handleConfirm = async () => {
    if (!card?.pagePreviewDataUrl) return;
    setApplying(true);
    try {
      const cropped = await recropFromPagePreview(
        card.pagePreviewDataUrl,
        frontRect,
        backRect,
        card.pageWidthMm ?? 210,
        card.pageHeightMm ?? 297
      );
      onApply(frontRect, backRect, cropped);
      onClose();
    } finally {
      setApplying(false);
    }
  };

  if (!open || !card?.pagePreviewDataUrl) return null;

  return (
    <div className="modal-backdrop" onClick={applying ? undefined : onClose}>
      <div className="modal-box" style={{ maxWidth: 860 }} onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <div>
            <h3 className="modal-title">Manual Crop Adjustment · {card.label}</h3>
            <div className="muted" style={{ fontSize: 12 }}>
              Drag the <strong style={{ color: '#0057d9' }}>FRONT</strong> (blue) and{' '}
              <strong style={{ color: '#0d8a55' }}>BACK</strong> (green) boxes inside the dotted cutting boundary
            </div>
          </div>
          <button type="button" className="btn btn-ghost btn-icon" disabled={applying} onClick={onClose}>
            <X size={16} />
          </button>
        </div>

        <div className="modal-body" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div className="row-between wrap" style={{ gap: 8 }}>
            <div className="segmented">
              <button
                type="button"
                className={activeSide === 'front' ? 'active' : ''}
                onClick={() => setActiveSide('front')}
              >
                Front Box (Blue)
              </button>
              <button
                type="button"
                className={activeSide === 'back' ? 'active' : ''}
                onClick={() => setActiveSide('back')}
              >
                Back Box (Green)
              </button>
            </div>
            <button type="button" className="btn btn-secondary btn-sm" onClick={handleResetAuto}>
              <RotateCcw size={13} /> Reset to Auto-Detected Bounds
            </button>
          </div>

          <div
            className="cp-pan-crop-stage"
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            onPointerCancel={handlePointerUp}
          >
            <div
              className="cp-pan-crop-viewport"
              style={{ width: stageSize.w, height: stageSize.h }}
            >
              <img
                ref={imgRef}
                src={card.pagePreviewDataUrl}
                alt="Lower half of PAN PDF page"
                onLoad={handleImgLoad}
                style={{
                  position: 'absolute',
                  left: 0,
                  width: '100%',
                  top: `${(-VIEW_Y_START / VIEW_Y_SPAN) * 100}%`,
                  userSelect: 'none',
                  pointerEvents: 'none',
                }}
              />

              {(['front', 'back'] as const).map((side) => {
                const r = side === 'front' ? frontRect : backRect;
                const isFront = side === 'front';
                return (
                  <div
                    key={side}
                    className={`cp-pan-crop-box ${isFront ? 'front' : 'back'} ${activeSide === side ? 'selected' : ''}`}
                    style={{
                      left: `${r.x * 100}%`,
                      top: `${toViewTopPct(r.y)}%`,
                      width: `${r.w * 100}%`,
                      height: `${toViewHeightPct(r.h)}%`,
                    }}
                    onPointerDown={(e) => handlePointerDown(e, side, 'move')}
                  >
                    <span className="cp-pan-crop-tag">{isFront ? 'FRONT' : 'BACK'}</span>
                    {(['nw', 'ne', 'se', 'sw'] as const).map((h) => (
                      <div
                        key={h}
                        className={`cp-pan-handle cp-pan-h-${h}`}
                        onPointerDown={(e) => handlePointerDown(e, side, h)}
                      />
                    ))}
                  </div>
                );
              })}
            </div>
          </div>

          <div className="muted" style={{ fontSize: 11.5, textAlign: 'center' }}>
            Keep card corners, photo, signature, and QR code cleanly inside each box without the dotted outer boundary.
          </div>
        </div>

        <div className="modal-footer">
          <button type="button" className="btn btn-secondary" disabled={applying} onClick={onClose}>
            Cancel
          </button>
          <button type="button" className="btn btn-primary" disabled={applying} onClick={() => void handleConfirm()}>
            <Check size={15} /> {applying ? 'Applying Crop...' : 'Apply Crop'}
          </button>
        </div>
      </div>
    </div>
  );
};
