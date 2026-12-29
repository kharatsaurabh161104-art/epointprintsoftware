import React, { useEffect, useRef, useState } from 'react';
import {
  Check,
  Columns2,
  Crop,
  Download,
  Loader2,
  RotateCcw,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import type { EnhanceMode, ImageQueueItem, NormalizedRect } from '../types';
import type { ToastType } from '../hooks/useToast';
import { formatBytes } from '../utils/format';

export const ENHANCE_MODE_OPTIONS: Array<{ value: EnhanceMode; label: string; shortLabel: string }> = [
  { value: 'original', label: 'Original', shortLabel: 'Original' },
  { value: 'auto_enhance', label: 'Auto Enhance', shortLabel: 'Auto' },
  { value: 'magic_color', label: 'Magic Color', shortLabel: 'Magic' },
  { value: 'grayscale', label: 'Grayscale', shortLabel: 'Gray' },
  { value: 'bw', label: 'Black & White', shortLabel: 'B&W' },
  { value: 'black_to_white', label: 'Black to White', shortLabel: 'Blk→Wht' },
];

type ResizeHandle = 'move' | 'nw' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w';

const FULL_RECT: NormalizedRect = { x: 0, y: 0, w: 1, h: 1 };
const MIN_CROP_FRAC = 0.04;

function isFullRect(r: NormalizedRect): boolean {
  return r.x <= 0.002 && r.y <= 0.002 && r.w >= 0.996 && r.h >= 0.996;
}

function clampRect(r: NormalizedRect): NormalizedRect {
  const w = Math.max(MIN_CROP_FRAC, Math.min(1, r.w));
  const h = Math.max(MIN_CROP_FRAC, Math.min(1, r.h));
  const x = Math.max(0, Math.min(1 - w, r.x));
  const y = Math.max(0, Math.min(1 - h, r.y));
  return { x, y, w, h };
}

interface ImageCompareModalProps {
  item: ImageQueueItem | null;
  onClose: () => void;
  onSelectMode: (id: string, mode: EnhanceMode) => void;
  onThresholdChange: (id: string, threshold: number) => void;
  onCropChange: (id: string, cropRect: NormalizedRect | null) => void;
  onNotify?: (type: ToastType, title: string, message?: string) => void;
}

export const ImageCompareModal: React.FC<ImageCompareModalProps> = ({
  item,
  onClose,
  onSelectMode,
  onThresholdChange,
  onCropChange,
  onNotify,
}) => {
  const [viewMode, setViewMode] = useState<'split' | 'side' | 'crop'>('split');
  const [splitPct, setSplitPct] = useState(50);
  const [origHighRes, setOrigHighRes] = useState<string>('');
  const [enhHighRes, setEnhHighRes] = useState<string>('');
  const [uncroppedCropSrc, setUncroppedCropSrc] = useState<string>('');
  const [loadingOrig, setLoadingOrig] = useState(false);
  const [loadingEnh, setLoadingEnh] = useState(false);
  const [loadingCropSrc, setLoadingCropSrc] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [dragging, setDragging] = useState(false);

  const [draftCrop, setDraftCrop] = useState<NormalizedRect>(FULL_RECT);
  const dragStateRef = useRef<{
    handle: ResizeHandle;
    startX: number;
    startY: number;
    startRect: NormalizedRect;
    boxW: number;
    boxH: number;
  } | null>(null);

  const containerRef = useRef<HTMLDivElement | null>(null);
  const cropStageRef = useRef<HTMLDivElement | null>(null);
  const cropPreviewCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const cropImgElRef = useRef<HTMLImageElement | null>(null);

  // Reset to split view when opening a different image
  useEffect(() => {
    setViewMode('split');
    setSplitPct(50);
    setDraftCrop(item?.cropRect ?? FULL_RECT);
  }, [item?.id]);

  // Load crisp high-res original (with active crop applied) for Before/After comparison
  useEffect(() => {
    if (!item) return;
    let cancelled = false;
    setOrigHighRes(item.originalThumbnailDataUrl);
    setLoadingOrig(true);
    void window.epoint
      .enhanceImagePreview(item.path, 'original', 1100, item.cropRect ?? null)
      .then((res) => {
        if (!cancelled) setOrigHighRes(res.thumbnailDataUrl);
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setLoadingOrig(false);
      });
    return () => {
      cancelled = true;
    };
  }, [item?.id, item?.path, item?.cropRect]);

  // Load crisp high-res enhanced preview (with active crop applied)
  useEffect(() => {
    if (!item) return;
    if (item.enhanceMode === 'original') {
      setEnhHighRes(origHighRes || item.thumbnailDataUrl);
      setLoadingEnh(false);
      return;
    }

    let cancelled = false;
    setEnhHighRes(item.thumbnailDataUrl);
    setLoadingEnh(true);
    void window.epoint
      .enhanceImagePreview(
        item.path,
        item.enhanceMode,
        1100,
        item.cropRect ?? null,
        item.enhanceMode === 'black_to_white' ? (item.blackToWhiteThreshold ?? 70) : undefined
      )
      .then((res) => {
        if (!cancelled) setEnhHighRes(res.thumbnailDataUrl);
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setLoadingEnh(false);
      });
    return () => {
      cancelled = true;
    };
  }, [item?.id, item?.path, item?.enhanceMode, item?.cropRect, item?.blackToWhiteThreshold, origHighRes]);

  // When entering Crop mode, fetch full UNCROPPED preview with the active enhancement mode applied
  useEffect(() => {
    if (!item || viewMode !== 'crop') return;
    let cancelled = false;
    setLoadingCropSrc(true);
    void window.epoint
      .enhanceImagePreview(
        item.path,
        item.enhanceMode,
        1200,
        null,
        item.enhanceMode === 'black_to_white' ? (item.blackToWhiteThreshold ?? 70) : undefined
      )
      .then((res) => {
        if (!cancelled) setUncroppedCropSrc(res.thumbnailDataUrl);
      })
      .catch(() => {
        if (!cancelled) setUncroppedCropSrc(item.originalThumbnailDataUrl);
      })
      .finally(() => {
        if (!cancelled) setLoadingCropSrc(false);
      });
    return () => {
      cancelled = true;
    };
  }, [item?.id, item?.path, item?.enhanceMode, item?.blackToWhiteThreshold, viewMode]);

  // Draw real-time live crop preview canvas whenever draftCrop or uncroppedCropSrc updates
  useEffect(() => {
    if (viewMode !== 'crop' || !uncroppedCropSrc) return;
    const canvas = cropPreviewCanvasRef.current;
    if (!canvas) return;

    const draw = (img: HTMLImageElement) => {
      const natW = img.naturalWidth || img.width;
      const natH = img.naturalHeight || img.height;
      if (natW <= 0 || natH <= 0) return;

      const sx = Math.max(0, Math.min(natW - 1, Math.round(draftCrop.x * natW)));
      const sy = Math.max(0, Math.min(natH - 1, Math.round(draftCrop.y * natH)));
      const sw = Math.max(1, Math.min(natW - sx, Math.round(draftCrop.w * natW)));
      const sh = Math.max(1, Math.min(natH - sy, Math.round(draftCrop.h * natH)));

      const maxPreview = 260;
      const scale = Math.min(1, maxPreview / Math.max(sw, sh));
      const cw = Math.max(1, Math.round(sw * scale));
      const ch = Math.max(1, Math.round(sh * scale));
      canvas.width = cw;
      canvas.height = ch;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      ctx.clearRect(0, 0, cw, ch);
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(img, sx, sy, sw, sh, 0, 0, cw, ch);
    };

    const existing = cropImgElRef.current;
    if (existing && existing.src === uncroppedCropSrc && existing.complete) {
      draw(existing);
      return;
    }

    const img = new Image();
    img.onload = () => {
      cropImgElRef.current = img;
      draw(img);
    };
    img.src = uncroppedCropSrc;
  }, [viewMode, uncroppedCropSrc, draftCrop]);

  // Split slider drag handling
  useEffect(() => {
    if (!dragging) return;
    const onMove = (e: PointerEvent) => {
      const rect = containerRef.current?.getBoundingClientRect();
      if (!rect || rect.width <= 0) return;
      const pct = ((e.clientX - rect.left) / rect.width) * 100;
      setSplitPct(Math.max(0, Math.min(100, pct)));
    };
    const onUp = () => setDragging(false);
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
    };
  }, [dragging]);

  if (!item) return null;

  const activeLabel =
    ENHANCE_MODE_OPTIONS.find((m) => m.value === item.enhanceMode)?.label ?? 'Original';
  const hasSavedCrop = Boolean(item.cropRect);
  const effW = hasSavedCrop && item.cropRect ? Math.max(1, Math.round(item.width * item.cropRect.w)) : item.width;
  const effH = hasSavedCrop && item.cropRect ? Math.max(1, Math.round(item.height * item.cropRect.h)) : item.height;
  const draftWpx = Math.max(1, Math.round(draftCrop.w * item.width));
  const draftHpx = Math.max(1, Math.round(draftCrop.h * item.height));

  const startCropMode = () => {
    setDraftCrop(item.cropRect ? { ...item.cropRect } : { ...FULL_RECT });
    setViewMode('crop');
  };

  const handleApplyCrop = () => {
    const next = isFullRect(draftCrop) ? null : clampRect(draftCrop);
    onCropChange(item.id, next);
    setViewMode('split');
    onNotify?.(
      'success',
      next ? 'Crop applied' : 'Original framing restored',
      next
        ? `Cropped to ${draftWpx} × ${draftHpx} px for this image only. Original file untouched.`
        : 'Full original image framing is active.'
    );
  };

  const handleResetCrop = () => {
    setDraftCrop({ ...FULL_RECT });
    if (hasSavedCrop) {
      onCropChange(item.id, null);
      onNotify?.('info', 'Crop reset', 'Restored original uncropped image.');
    }
  };

  const handleDownload = async () => {
    setDownloading(true);
    try {
      const res = await window.epoint.exportProcessedImage(
        item.path,
        item.enhanceMode,
        item.cropRect ?? null,
        item.enhanceMode === 'black_to_white' ? (item.blackToWhiteThreshold ?? 70) : undefined
      );
      if (res.cancelled) return;
      if (res.saved) {
        onNotify?.(
          'success',
          'Image saved',
          `${res.width}×${res.height} px · ${formatBytes(res.byteSize ?? 0)} (original untouched)`
        );
      }
    } catch (err) {
      onNotify?.('error', 'Download failed', err instanceof Error ? err.message : undefined);
    } finally {
      setDownloading(false);
    }
  };

  const onCropPointerDown = (e: React.PointerEvent, handle: ResizeHandle) => {
    e.preventDefault();
    e.stopPropagation();
    const box = cropStageRef.current?.getBoundingClientRect();
    if (!box || box.width <= 0 || box.height <= 0) return;
    (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
    dragStateRef.current = {
      handle,
      startX: e.clientX,
      startY: e.clientY,
      startRect: { ...draftCrop },
      boxW: box.width,
      boxH: box.height,
    };
  };

  const onCropPointerMove = (e: React.PointerEvent) => {
    const st = dragStateRef.current;
    if (!st) return;
    const dx = (e.clientX - st.startX) / st.boxW;
    const dy = (e.clientY - st.startY) / st.boxH;
    const r = st.startRect;

    let left = r.x;
    let top = r.y;
    let right = r.x + r.w;
    let bottom = r.y + r.h;

    if (st.handle === 'move') {
      const nx = Math.max(0, Math.min(1 - r.w, r.x + dx));
      const ny = Math.max(0, Math.min(1 - r.h, r.y + dy));
      setDraftCrop({ x: nx, y: ny, w: r.w, h: r.h });
      return;
    }

    if (st.handle.includes('w')) left = Math.max(0, Math.min(right - MIN_CROP_FRAC, r.x + dx));
    if (st.handle.includes('e')) right = Math.min(1, Math.max(left + MIN_CROP_FRAC, r.x + r.w + dx));
    if (st.handle.includes('n')) top = Math.max(0, Math.min(bottom - MIN_CROP_FRAC, r.y + dy));
    if (st.handle.includes('s')) bottom = Math.min(1, Math.max(top + MIN_CROP_FRAC, r.y + r.h + dy));

    setDraftCrop({ x: left, y: top, w: right - left, h: bottom - top });
  };

  const onCropPointerUp = () => {
    dragStateRef.current = null;
  };

  const handles: ResizeHandle[] = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'];

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-box wide" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <div style={{ minWidth: 0 }}>
            <h3 className="modal-title" style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
              {viewMode === 'crop' ? 'Crop Image' : 'Before / After Comparison'} · {item.fileName}
            </h3>
            <div className="muted" style={{ fontSize: 12 }}>
              {viewMode === 'crop' ? (
                <>Drag corners, edges, or box to crop · Output: <strong>{draftWpx} × {draftHpx} px</strong> · Mode: <strong>{activeLabel}</strong></>
              ) : (
                <>
                  Left: Original · Right: <strong>{activeLabel}</strong> ({effW} × {effH} px
                  {hasSavedCrop ? ' cropped' : ''} · {item.format})
                </>
              )}
            </div>
          </div>

          <div className="row" style={{ gap: 8 }}>
            <div className="segmented">
              <button
                type="button"
                className={viewMode === 'split' ? 'active' : ''}
                onClick={() => setViewMode('split')}
              >
                <SlidersHorizontal size={13} style={{ marginRight: 4, verticalAlign: -2 }} /> Split Slider
              </button>
              <button
                type="button"
                className={viewMode === 'side' ? 'active' : ''}
                onClick={() => setViewMode('side')}
              >
                <Columns2 size={13} style={{ marginRight: 4, verticalAlign: -2 }} /> Side by Side
              </button>
            </div>
            <button
              type="button"
              className={`btn btn-sm ${viewMode === 'crop' || hasSavedCrop ? 'btn-primary' : 'btn-secondary'}`}
              onClick={startCropMode}
            >
              <Crop size={14} /> Crop Image
            </button>
            <button type="button" className="btn btn-ghost btn-icon" onClick={onClose} aria-label="Close comparison">
              <X size={18} />
            </button>
          </div>
        </div>

        <div className="modal-body compare-modal-body">
          {((viewMode !== 'crop' && (loadingOrig || loadingEnh)) || (viewMode === 'crop' && loadingCropSrc)) && (
            <div className="compare-loading-pill">
              <Loader2 size={14} className="spin" /> Processing high-resolution preview...
            </div>
          )}

          {viewMode === 'crop' ? (
            <div className="img-crop-workspace">
              <div className="img-crop-stage-wrap">
                <div
                  ref={cropStageRef}
                  className={`img-crop-stage ${item.hasAlpha ? 'checker-bg' : ''}`}
                  onPointerMove={onCropPointerMove}
                  onPointerUp={onCropPointerUp}
                  onPointerCancel={onCropPointerUp}
                >
                  <img
                    src={uncroppedCropSrc || item.originalThumbnailDataUrl}
                    alt="Crop workspace"
                    className="img-crop-source"
                    draggable={false}
                  />
                  <div
                    className="img-crop-selection"
                    style={{
                      left: `${draftCrop.x * 100}%`,
                      top: `${draftCrop.y * 100}%`,
                      width: `${draftCrop.w * 100}%`,
                      height: `${draftCrop.h * 100}%`,
                    }}
                    onPointerDown={(e) => onCropPointerDown(e, 'move')}
                  >
                    <div className="img-crop-grid-v1" />
                    <div className="img-crop-grid-v2" />
                    <div className="img-crop-grid-h1" />
                    <div className="img-crop-grid-h2" />
                    {handles.map((h) => (
                      <div
                        key={h}
                        className={`img-crop-handle handle-${h}`}
                        onPointerDown={(e) => onCropPointerDown(e, h)}
                      />
                    ))}
                  </div>
                </div>
              </div>

              <div className="img-crop-sidebar">
                <div className="field-label">Live Crop Preview</div>
                <div className={`img-crop-preview-box ${item.hasAlpha ? 'checker-bg' : ''}`}>
                  <canvas ref={cropPreviewCanvasRef} className="img-crop-preview-canvas" />
                </div>
                <div className="kv-grid" style={{ gridTemplateColumns: '88px 1fr', fontSize: 12 }}>
                  <div className="kv-key">Original</div>
                  <div className="kv-val">{item.width} × {item.height} px</div>
                  <div className="kv-key">Cropped</div>
                  <div className="kv-val fw-bold">{draftWpx} × {draftHpx} px</div>
                  <div className="kv-key">Scan Mode</div>
                  <div className="kv-val">{activeLabel}</div>
                </div>
                <div className="muted" style={{ fontSize: 11.5, lineHeight: 1.45 }}>
                  Applies only to <strong>{item.fileName}</strong>. Cropping runs losslessly from the original file during printing and downloading.
                </div>
              </div>
            </div>
          ) : viewMode === 'split' ? (
            <div className="compare-split-outer">
              <div
                ref={containerRef}
                className={`compare-split-stage ${item.hasAlpha ? 'checker-bg' : ''}`}
                onPointerDown={(e) => {
                  const rect = containerRef.current?.getBoundingClientRect();
                  if (rect && rect.width > 0) {
                    setSplitPct(Math.max(0, Math.min(100, ((e.clientX - rect.left) / rect.width) * 100)));
                  }
                  setDragging(true);
                }}
              >
                {/* Enhanced base layer (right side visible) */}
                <img src={enhHighRes || item.thumbnailDataUrl} alt="Enhanced" className="compare-img" draggable={false} />
                {/* Original clipped overlay (left side visible) */}
                <img
                  src={origHighRes || item.originalThumbnailDataUrl}
                  alt="Original"
                  className="compare-img compare-img-overlay"
                  style={{ clipPath: `inset(0 ${100 - splitPct}% 0 0)` }}
                  draggable={false}
                />
                <span className="compare-tag left">Original</span>
                <span className="compare-tag right">{activeLabel}</span>
                <div className="compare-divider" style={{ left: `${splitPct}%` }}>
                  <div className="compare-handle">⇄</div>
                </div>
              </div>
              <div className="muted" style={{ fontSize: 11.5, marginTop: 8, textAlign: 'center' }}>
                Drag the slider handle left or right to inspect text clarity, shadows, stamps, and signatures.
              </div>
            </div>
          ) : (
            <div className="compare-side-grid">
              <div className="compare-side-pane">
                <div className="compare-side-title">Original{hasSavedCrop ? ' (Cropped)' : ''}</div>
                <div className={`compare-side-img-wrap ${item.hasAlpha ? 'checker-bg' : ''}`}>
                  <img src={origHighRes || item.originalThumbnailDataUrl} alt="Original" />
                </div>
              </div>
              <div className="compare-side-pane">
                <div className="compare-side-title">{activeLabel} (Print Output)</div>
                <div className={`compare-side-img-wrap ${item.hasAlpha ? 'checker-bg' : ''}`}>
                  <img src={enhHighRes || item.thumbnailDataUrl} alt={activeLabel} />
                </div>
              </div>
            </div>
          )}
        </div>

        <div className="modal-footer" style={{ justifyContent: 'space-between', flexWrap: 'wrap', gap: 10 }}>
          {viewMode === 'crop' ? (
            <>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={handleResetCrop}
                disabled={isFullRect(draftCrop) && !hasSavedCrop}
              >
                <RotateCcw size={14} /> Reset Crop
              </button>
              <div className="row" style={{ gap: 8 }}>
                <button
                  type="button"
                  className="btn btn-ghost"
                  onClick={() => {
                    setDraftCrop(item.cropRect ? { ...item.cropRect } : { ...FULL_RECT });
                    setViewMode('split');
                  }}
                >
                  Cancel
                </button>
                <button type="button" className="btn btn-primary" onClick={handleApplyCrop}>
                  <Check size={15} /> Apply Crop
                </button>
              </div>
            </>
          ) : (
            <>
              <div className="row wrap" style={{ gap: 10 }}>
                <div className="row wrap" style={{ gap: 6 }}>
                  <span className="muted" style={{ fontSize: 12, fontWeight: 600 }}>Enhancement Mode:</span>
                  <div className="segmented">
                    {ENHANCE_MODE_OPTIONS.map((opt) => (
                      <button
                        key={opt.value}
                        type="button"
                        className={item.enhanceMode === opt.value ? 'active' : ''}
                        onClick={() => onSelectMode(item.id, opt.value)}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>
                {item.enhanceMode === 'black_to_white' && (
                  <label className="row" style={{ gap: 6, fontSize: 12, fontWeight: 600, color: 'var(--brand-navy)' }}>
                    <span>Threshold: {item.blackToWhiteThreshold ?? 70}</span>
                    <input
                      type="range"
                      min={5}
                      max={230}
                      step={1}
                      style={{ width: 110 }}
                      value={item.blackToWhiteThreshold ?? 70}
                      onChange={(e) => onThresholdChange(item.id, Number(e.target.value))}
                    />
                  </label>
                )}
              </div>

              <div className="row" style={{ gap: 8 }}>
                {hasSavedCrop && (
                  <button type="button" className="btn btn-ghost btn-sm" onClick={handleResetCrop}>
                    <RotateCcw size={13} /> Reset Crop
                  </button>
                )}
                <button
                  type="button"
                  className="btn btn-secondary"
                  disabled={downloading}
                  onClick={() => void handleDownload()}
                >
                  <Download size={14} /> {downloading ? 'Saving...' : 'Download'}
                </button>
                <button type="button" className="btn btn-primary" onClick={onClose}>
                  Done
                </button>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
