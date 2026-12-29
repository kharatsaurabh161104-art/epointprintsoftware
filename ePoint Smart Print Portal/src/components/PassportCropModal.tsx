import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Check,
  FlipHorizontal2,
  FlipVertical2,
  RotateCcw,
  RotateCw,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import type { PassportEditParams, PassportPhotoItem } from '../types';
import { buildTransformedCanvas, loadHtmlImageCached } from '../utils/passportCanvas';

interface PassportCropModalProps {
  open: boolean;
  photo: PassportPhotoItem | null;
  targetWidthMm: number;
  targetHeightMm: number;
  targetLabel: string;
  onApply: (patch: Partial<PassportEditParams>) => void;
  onClose: () => void;
}

interface CropRect {
  x: number; // normalized [0..1] in transformed image
  y: number;
  w: number;
  h: number;
}

type DragHandle = 'move' | 'nw' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w';

function buildInitialCrop(
  txW: number,
  txH: number,
  aspect: number,
  edit: PassportEditParams,
  useExisting: boolean
): CropRect {
  if (useExisting && edit.hasCustomCrop && edit.cropW > 0.02 && edit.cropH > 0.02) {
    return clampCrop({ x: edit.cropX, y: edit.cropY, w: edit.cropW, h: edit.cropH }, txW, txH, aspect);
  }
  const srcAspect = txW / Math.max(1, txH);
  let wPx = txW * 0.86;
  let hPx = wPx / aspect;
  if (hPx > txH * 0.86) {
    hPx = txH * 0.86;
    wPx = hPx * aspect;
  }
  if (srcAspect > aspect) {
    wPx = Math.min(txW, hPx * aspect);
  }
  const w = Math.max(0.05, Math.min(1, wPx / txW));
  const h = Math.max(0.05, Math.min(1, hPx / txH));
  return {
    x: (1 - w) / 2,
    y: (1 - h) / 2,
    w,
    h,
  };
}

function clampCrop(r: CropRect, txW: number, txH: number, aspect: number): CropRect {
  // Enforce locked aspect ratio inside pixel space: (w*txW)/(h*txH) = aspect
  const normAspect = (aspect * txH) / Math.max(1, txW); // w / h in normalized units
  let w = r.w;
  let h = w / Math.max(0.0001, normAspect);
  if (w > 1) {
    w = 1;
    h = w / normAspect;
  }
  if (h > 1) {
    h = 1;
    w = h * normAspect;
  }
  const minW = Math.min(0.08, 1);
  if (w < minW) {
    w = minW;
    h = w / normAspect;
  }
  const x = Math.max(0, Math.min(1 - w, r.x));
  const y = Math.max(0, Math.min(1 - h, r.y));
  return { x, y, w, h };
}

export const PassportCropModal: React.FC<PassportCropModalProps> = ({
  open,
  photo,
  targetWidthMm,
  targetHeightMm,
  targetLabel,
  onApply,
  onClose,
}) => {
  const aspect = targetWidthMm / Math.max(0.1, targetHeightMm);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);

  const [rotation, setRotation] = useState(0);
  const [flipH, setFlipH] = useState(false);
  const [flipV, setFlipV] = useState(false);
  const [crop, setCrop] = useState<CropRect>({ x: 0.1, y: 0.1, w: 0.8, h: 0.8 });
  const [txDims, setTxDims] = useState<{ w: number; h: number }>({ w: 1, h: 1 });
  const [displaySize, setDisplaySize] = useState<{ w: number; h: number }>({ w: 400, h: 400 });
  const [loading, setLoading] = useState(false);

  const dragRef = useRef<{
    handle: DragHandle;
    startX: number;
    startY: number;
    startCrop: CropRect;
  } | null>(null);

  const txCanvasRef = useRef<HTMLCanvasElement | null>(null);

  // Sync draft transform state when opening modal
  useEffect(() => {
    if (!open || !photo) return;
    setRotation(photo.edit.rotation);
    setFlipH(photo.edit.flipH);
    setFlipV(photo.edit.flipV);
  }, [open, photo?.id]);

  // Build transformed preview canvas whenever source photo or transform changes
  useEffect(() => {
    if (!open || !photo) return;
    let active = true;
    setLoading(true);
    void loadHtmlImageCached(photo.previewDataUrl)
      .then((img) => {
        if (!active) return;
        const tx = buildTransformedCanvas(img, rotation, flipH, flipV, photo.edit.bgColor);
        txCanvasRef.current = tx;
        setTxDims({ w: tx.width, h: tx.height });

        // Compute display fit inside max stage area (660 × 440)
        const maxW = 660;
        const maxH = 440;
        const scale = Math.min(maxW / Math.max(1, tx.width), maxH / Math.max(1, tx.height), 1);
        const dw = Math.max(120, Math.round(tx.width * scale));
        const dh = Math.max(120, Math.round(tx.height * scale));
        setDisplaySize({ w: dw, h: dh });

        const useExisting =
          rotation === photo.edit.rotation &&
          flipH === photo.edit.flipH &&
          flipV === photo.edit.flipV;
        setCrop(buildInitialCrop(tx.width, tx.height, aspect, photo.edit, useExisting));

        const dest = canvasRef.current;
        if (dest) {
          dest.width = dw;
          dest.height = dh;
          const ctx = dest.getContext('2d');
          if (ctx) {
            ctx.imageSmoothingEnabled = true;
            ctx.imageSmoothingQuality = 'high';
            ctx.clearRect(0, 0, dw, dh);
            ctx.drawImage(tx, 0, 0, dw, dh);
          }
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [open, photo?.id, photo?.previewDataUrl, photo?.edit.bgColor, rotation, flipH, flipV, aspect]);

  const zoomCrop = useCallback(
    (factor: number) => {
      setCrop((prev) => {
        const cx = prev.x + prev.w / 2;
        const cy = prev.y + prev.h / 2;
        const newW = prev.w * factor;
        const normAspect = (aspect * txDims.h) / Math.max(1, txDims.w);
        const newH = newW / Math.max(0.0001, normAspect);
        return clampCrop(
          { x: cx - newW / 2, y: cy - newH / 2, w: newW, h: newH },
          txDims.w,
          txDims.h,
          aspect
        );
      });
    },
    [aspect, txDims.w, txDims.h]
  );

  const handleResetCrop = () => {
    setRotation(0);
    setFlipH(false);
    setFlipV(false);
    if (txCanvasRef.current) {
      setCrop(buildInitialCrop(txDims.w, txDims.h, aspect, photo!.edit, false));
    }
  };

  const handlePointerDown = (e: React.PointerEvent, handle: DragHandle) => {
    e.preventDefault();
    e.stopPropagation();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    dragRef.current = {
      handle,
      startX: e.clientX,
      startY: e.clientY,
      startCrop: { ...crop },
    };
  };

  const handlePointerMove = (e: React.PointerEvent) => {
    const drag = dragRef.current;
    if (!drag || displaySize.w <= 0 || displaySize.h <= 0) return;

    const dx = (e.clientX - drag.startX) / displaySize.w;
    const dy = (e.clientY - drag.startY) / displaySize.h;
    const s = drag.startCrop;
    const normAspect = (aspect * txDims.h) / Math.max(1, txDims.w);

    if (drag.handle === 'move') {
      setCrop(clampCrop({ x: s.x + dx, y: s.y + dy, w: s.w, h: s.h }, txDims.w, txDims.h, aspect));
      return;
    }

    let nextW = s.w;
    let nextX = s.x;
    let nextY = s.y;

    const isEast = drag.handle.includes('e');
    const isWest = drag.handle.includes('w');
    const isSouth = drag.handle.includes('s');
    const isNorth = drag.handle.includes('n');

    if (isEast) {
      nextW = s.w + dx;
    } else if (isWest) {
      nextW = s.w - dx;
    } else if (isSouth) {
      nextW = (s.h + dy) * normAspect;
    } else if (isNorth) {
      nextW = (s.h - dy) * normAspect;
    }

    const maxWFromRight = isWest ? s.x + s.w : 1 - s.x;
    const maxWByTop = isNorth ? (s.y + s.h) * normAspect : (1 - s.y) * normAspect;
    const maxW = Math.min(1, maxWFromRight, maxWByTop);
    const minW = Math.min(0.08, maxW);
    nextW = Math.max(minW, Math.min(maxW, nextW));
    const nextH = nextW / Math.max(0.0001, normAspect);

    if (isWest) {
      nextX = s.x + (s.w - nextW);
    } else if (!isEast) {
      nextX = s.x + (s.w - nextW) / 2;
    }

    if (isNorth) {
      nextY = s.y + (s.h - nextH);
    } else if (!isSouth) {
      nextY = s.y + (s.h - nextH) / 2;
    }

    setCrop(clampCrop({ x: nextX, y: nextY, w: nextW, h: nextH }, txDims.w, txDims.h, aspect));
  };

  const handlePointerUp = (e: React.PointerEvent) => {
    if (dragRef.current) {
      try {
        (e.currentTarget as HTMLElement).releasePointerCapture(e.pointerId);
      } catch {
        // ignore release error
      }
      dragRef.current = null;
    }
  };

  const handleWheel = (e: React.WheelEvent) => {
    e.preventDefault();
    zoomCrop(e.deltaY > 0 ? 1.06 : 0.94);
  };

  if (!open || !photo) return null;

  const handleApply = () => {
    onApply({
      rotation,
      flipH,
      flipV,
      zoom: 1,
      cropX: crop.x,
      cropY: crop.y,
      cropW: crop.w,
      cropH: crop.h,
      hasCustomCrop: true,
    });
    onClose();
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-box pp-crop-modal" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <div>
            <h3 className="modal-title">Crop Photo · {targetLabel}</h3>
            <div className="muted" style={{ fontSize: 12 }}>
              Drag box to reposition · Drag corners/edges to resize (aspect ratio locked) · Mouse wheel zooms
            </div>
          </div>
          <button type="button" className="btn btn-ghost btn-icon" onClick={onClose} aria-label="Close crop modal">
            <X size={16} />
          </button>
        </div>

        <div className="modal-body pp-crop-body">
          <div className="pp-crop-toolbar">
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => setRotation((r) => (r + 90) % 360)}>
              <RotateCw size={14} /> Rotate 90°
            </button>
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => setFlipH((f) => !f)}>
              <FlipHorizontal2 size={14} /> Flip H
            </button>
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => setFlipV((f) => !f)}>
              <FlipVertical2 size={14} /> Flip V
            </button>
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => zoomCrop(0.88)}>
              <ZoomIn size={14} /> Zoom In
            </button>
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => zoomCrop(1.14)}>
              <ZoomOut size={14} /> Zoom Out
            </button>
            <button type="button" className="btn btn-ghost btn-sm" onClick={handleResetCrop}>
              <RotateCcw size={14} /> Reset Crop
            </button>
          </div>

          <div
            ref={stageRef}
            className="pp-crop-stage"
            onWheel={handleWheel}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            onPointerCancel={handlePointerUp}
          >
            {loading && <div className="pp-crop-loading">Loading high-resolution preview...</div>}
            <div
              className="pp-crop-canvas-wrap"
              style={{ width: displaySize.w, height: displaySize.h }}
            >
              <canvas ref={canvasRef} className="pp-crop-canvas" />

              {/* Interactive locked-aspect crop overlay */}
              <div
                className="pp-crop-box"
                style={{
                  left: `${crop.x * 100}%`,
                  top: `${crop.y * 100}%`,
                  width: `${crop.w * 100}%`,
                  height: `${crop.h * 100}%`,
                }}
                onPointerDown={(e) => handlePointerDown(e, 'move')}
              >
                <div className="pp-crop-grid-v pp-crop-grid-v1" />
                <div className="pp-crop-grid-v pp-crop-grid-v2" />
                <div className="pp-crop-grid-h pp-crop-grid-h1" />
                <div className="pp-crop-grid-h pp-crop-grid-h2" />
                <div className="pp-crop-center" />

                {(['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'] as const).map((h) => (
                  <div
                    key={h}
                    className={`pp-crop-handle pp-handle-${h}`}
                    onPointerDown={(e) => handlePointerDown(e, h)}
                  />
                ))}
              </div>
            </div>
          </div>

          <div className="muted" style={{ fontSize: 11.5, textAlign: 'center' }}>
            Source edits are non-destructive — original uploaded file ({photo.fileName}) is never altered.
            Aspect locked to {targetWidthMm} × {targetHeightMm} mm.
          </div>
        </div>

        <div className="modal-footer">
          <button type="button" className="btn btn-secondary" onClick={onClose}>
            Cancel
          </button>
          <button type="button" className="btn btn-primary" onClick={handleApply}>
            <Check size={15} /> Apply Crop
          </button>
        </div>
      </div>
    </div>
  );
};
