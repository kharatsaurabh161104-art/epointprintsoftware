import React, { useEffect, useRef, useState } from 'react';
import { Check, RotateCcw, X } from 'lucide-react';
import type { NormalizedRect, VoterCardItem } from '../types';
import { recropVoterFromPagePreview } from '../utils/voterPdf';

interface VoterCropModalProps {
  open: boolean;
  card: VoterCardItem | null;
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
  const h = Math.max(0.06, Math.min(0.90, r.h));
  const x = Math.max(0, Math.min(1 - w, r.x));
  const y = Math.max(0, Math.min(1 - h, r.y));
  return { x, y, w, h };
}

export const VoterCropModal: React.FC<VoterCropModalProps> = ({ open, card, onApply, onClose }) => {
  const [frontRect, setFrontRect] = useState<NormalizedRect>({ x: 0.052, y: 0.112, w: 0.415, h: 0.184 });
  const [backRect, setBackRect] = useState<NormalizedRect>({ x: 0.544, y: 0.112, w: 0.415, h: 0.184 });
  const [activeSide, setActiveSide] = useState<SideKey>('front');
  const [stageSize, setStageSize] = useState<{ w: number; h: number }>({ w: 480, h: 640 });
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
    setFrontRect(card.frontCropRect ?? { x: 0.052, y: 0.112, w: 0.415, h: 0.184 });
    setBackRect(card.backCropRect ?? { x: 0.544, y: 0.112, w: 0.415, h: 0.184 });
    setActiveSide('front');
  }, [open, card?.id]);

  const handleImgLoad = () => {
    const el = imgRef.current;
    if (!el) return;
    const natW = el.naturalWidth || 1000;
    const natH = el.naturalHeight || 1414;
    const maxW = 540;
    const maxH = 620;
    const scale = Math.min(maxW / natW, maxH / natH);
    setStageSize({
      w: Math.max(240, Math.round(natW * scale)),
      h: Math.max(260, Math.round(natH * scale)),
    });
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
    const dy = (e.clientY - drag.startY) / stageSize.h;
    const s = drag.startRect;
    const next = { ...s };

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
      const cropped = await recropVoterFromPagePreview(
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
              <strong style={{ color: '#0d8a55' }}>BACK</strong> (green) boxes over the upper-left and upper-right Voter ID cards only.
            </div>
          </div>
          <button type="button" className="btn btn-ghost btn-icon" disabled={applying} onClick={onClose}>
            <X size={16} />
          </button>
        </div>

        <div className="modal-body" style={{ display: 'flex', flexDirection: 'column', gap: 12, alignItems: 'center' }}>
          <div className="row wrap" style={{ gap: 8 }}>
            <button
              type="button"
              className={`btn btn-sm ${activeSide === 'front' ? 'btn-primary' : 'btn-secondary'}`}
              onClick={() => setActiveSide('front')}
            >
              Adjust Front Box
            </button>
            <button
              type="button"
              className={`btn btn-sm ${activeSide === 'back' ? 'btn-primary' : 'btn-secondary'}`}
              onClick={() => setActiveSide('back')}
            >
              Adjust Back Box
            </button>
            <button type="button" className="btn btn-secondary btn-sm" onClick={handleResetAuto}>
              <RotateCcw size={13} /> Reset Auto-Detect
            </button>
          </div>

          <div
            style={{
              position: 'relative',
              width: stageSize.w,
              height: stageSize.h,
              border: '1px solid var(--border-strong)',
              borderRadius: 6,
              overflow: 'hidden',
              background: '#ffffff',
              userSelect: 'none',
              touchAction: 'none',
            }}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            onPointerCancel={handlePointerUp}
          >
            <img
              ref={imgRef}
              src={card.pagePreviewDataUrl}
              alt="e-EPIC PDF page"
              onLoad={handleImgLoad}
              draggable={false}
              style={{ width: '100%', height: '100%', display: 'block', pointerEvents: 'none' }}
            />

            {(['front', 'back'] as SideKey[]).map((side) => {
              const r = side === 'front' ? frontRect : backRect;
              const isActive = activeSide === side;
              const color = side === 'front' ? '#0057d9' : '#0d8a55';
              const bg = side === 'front' ? 'rgba(0,87,217,0.12)' : 'rgba(13,138,85,0.12)';
              const handles: DragHandle[] = ['nw', 'ne', 'se', 'sw'];
              return (
                <div
                  key={side}
                  style={{
                    position: 'absolute',
                    left: `${r.x * 100}%`,
                    top: `${r.y * 100}%`,
                    width: `${r.w * 100}%`,
                    height: `${r.h * 100}%`,
                    border: `${isActive ? 2.5 : 2}px solid ${color}`,
                    background: bg,
                    cursor: 'move',
                    zIndex: isActive ? 5 : 4,
                    boxSizing: 'border-box',
                  }}
                  onPointerDown={(e) => handlePointerDown(e, side, 'move')}
                >
                  <div
                    style={{
                      position: 'absolute',
                      top: -19,
                      left: 0,
                      fontSize: 10,
                      fontWeight: 700,
                      color: '#fff',
                      background: color,
                      padding: '1px 6px',
                      borderRadius: '4px 4px 0 0',
                      whiteSpace: 'nowrap',
                    }}
                  >
                    {side === 'front' ? 'FRONT' : 'BACK'}
                  </div>

                  {handles.map((h) => (
                    <div
                      key={h}
                      onPointerDown={(e) => handlePointerDown(e, side, h)}
                      style={{
                        position: 'absolute',
                        width: 11,
                        height: 11,
                        background: '#ffffff',
                        border: `2px solid ${color}`,
                        borderRadius: 2,
                        top: h.includes('n') ? -5 : undefined,
                        bottom: h.includes('s') ? -5 : undefined,
                        left: h.includes('w') ? -5 : undefined,
                        right: h.includes('e') ? -5 : undefined,
                        cursor:
                          h === 'nw' || h === 'se' ? 'nwse-resize' : 'nesw-resize',
                      }}
                    />
                  ))}
                </div>
              );
            })}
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
