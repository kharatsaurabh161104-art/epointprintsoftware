import React, { useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Columns2,
  Crop,
  Eye,
  GripVertical,
  Loader2,
  Sparkles,
  Trash2,
} from 'lucide-react';
import type { EnhanceMode, ImageQueueItem } from '../types';
import { formatBytes } from '../utils/format';
import { ENHANCE_MODE_OPTIONS } from './ImageCompareModal';

interface ImageCardProps {
  item: ImageQueueItem;
  index: number;
  total: number;
  dragOver: boolean;
  onEnhanceModeChange: (id: string, mode: EnhanceMode) => void;
  onThresholdChange: (id: string, threshold: number) => void;
  onCompare: (item: ImageQueueItem) => void;
  onMove: (id: string, dir: 'up' | 'down') => void;
  onRemove: (id: string) => void;
  onDragStart: (index: number) => void;
  onDragEnter: (index: number) => void;
  onDragEnd: () => void;
}

export const ImageCard: React.FC<ImageCardProps> = ({
  item,
  index,
  total,
  dragOver,
  onEnhanceModeChange,
  onThresholdChange,
  onCompare,
  onMove,
  onRemove,
  onDragStart,
  onDragEnter,
  onDragEnd,
}) => {
  const [peekOriginal, setPeekOriginal] = useState(false);

  const isEnhanced = item.enhanceMode !== 'original';
  const isCropped = Boolean(item.cropRect);
  const activeOption = ENHANCE_MODE_OPTIONS.find((m) => m.value === item.enhanceMode);
  const shownSrc = peekOriginal && (isEnhanced || isCropped) ? item.originalThumbnailDataUrl : item.thumbnailDataUrl;
  const effW = isCropped && item.cropRect ? Math.max(1, Math.round(item.width * item.cropRect.w)) : item.width;
  const effH = isCropped && item.cropRect ? Math.max(1, Math.round(item.height * item.cropRect.h)) : item.height;

  return (
    <div
      className={`image-card ${dragOver ? 'drag-over' : ''}`}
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
      <div className={`image-card-preview ${item.hasAlpha ? 'checker-bg' : ''}`}>
        <img src={shownSrc} alt={item.fileName} draggable={false} />
        <span className="image-seq-badge">#{index + 1}</span>
        <span className="image-orient-badge">
          {item.detectedOrientation === 'landscape'
            ? 'Landscape'
            : item.detectedOrientation === 'portrait'
              ? 'Portrait'
              : 'Square'}
        </span>

        {(isEnhanced || isCropped) && (
          <button
            type="button"
            className={`image-mode-pill ${peekOriginal ? 'orig' : ''}`}
            title="Click to toggle Original vs Processed preview"
            onClick={(e) => {
              e.stopPropagation();
              setPeekOriginal((p) => !p);
            }}
          >
            {isCropped && !peekOriginal ? <Crop size={10} /> : <Eye size={10} />}
            {peekOriginal
              ? 'Original'
              : isEnhanced && isCropped
                ? `${activeOption?.shortLabel ?? 'Enh'} · Crop`
                : isCropped
                  ? 'Cropped'
                  : activeOption?.shortLabel ?? 'Enhanced'}
          </button>
        )}

        <button
          type="button"
          className="image-compare-btn"
          title="Open Before / After comparison"
          onClick={(e) => {
            e.stopPropagation();
            onCompare(item);
          }}
        >
          <Columns2 size={12} /> Compare
        </button>

        {item.enhancing && (
          <div className="image-enhancing-overlay" aria-label="Enhancing document">
            <Loader2 size={20} className="spin" />
            <span>Enhancing...</span>
          </div>
        )}
      </div>

      <div className="image-card-body">
        <div className="image-filename" title={item.path}>
          {item.fileName}
        </div>
        <div className="image-meta">
          {effW} × {effH} px{isCropped ? ' (cropped)' : ''} · {item.format}
          {item.hasAlpha ? ' · Alpha' : ''} · {formatBytes(item.fileSize)}
        </div>
      </div>

      <div
        className="card-enhance"
        draggable={false}
        onDragStart={(e) => {
          e.preventDefault();
          e.stopPropagation();
        }}
      >
        <div className="card-enhance-head">
          <span className="card-enhance-label">
            <Sparkles size={11} /> Scan Mode
          </span>
          <span className={`enhance-status-tag ${isEnhanced ? 'active' : ''}`}>
            {activeOption?.label ?? 'Original'}
          </span>
        </div>
        <div className="card-enhance-grid" role="group" aria-label={`Enhancement mode for ${item.fileName}`}>
          {ENHANCE_MODE_OPTIONS.map((opt) => (
            <button
              key={opt.value}
              type="button"
              disabled={item.enhancing}
              className={`enhance-chip ${item.enhanceMode === opt.value ? 'active' : ''}`}
              title={opt.label}
              onClick={() => {
                setPeekOriginal(false);
                onEnhanceModeChange(item.id, opt.value);
              }}
            >
              {opt.shortLabel}
            </button>
          ))}
        </div>
        {item.enhanceMode === 'black_to_white' && (
          <div className="row-between" style={{ gap: 6, marginTop: 6, fontSize: 10.5, color: 'var(--text-secondary)' }}>
            <span style={{ whiteSpace: 'nowrap', fontWeight: 600 }}>Threshold: {item.blackToWhiteThreshold ?? 70}</span>
            <input
              type="range"
              min={5}
              max={230}
              step={1}
              style={{ flex: 1, minWidth: 60 }}
              title="Near-black threshold (lower = stricter black, higher = includes darker greys)"
              value={item.blackToWhiteThreshold ?? 70}
              onChange={(e) => {
                setPeekOriginal(false);
                onThresholdChange(item.id, Number(e.target.value));
              }}
            />
          </div>
        )}
      </div>

      <div className="image-card-actions">
        <div className="drag-handle" title="Drag to change print sequence">
          <GripVertical size={15} />
        </div>
        <div className="row" style={{ gap: 2 }}>
          <button
            type="button"
            className="btn btn-ghost btn-icon"
            disabled={index === 0}
            title="Move up in sequence"
            onClick={() => onMove(item.id, 'up')}
          >
            <ArrowUp size={14} />
          </button>
          <button
            type="button"
            className="btn btn-ghost btn-icon"
            disabled={index === total - 1}
            title="Move down in sequence"
            onClick={() => onMove(item.id, 'down')}
          >
            <ArrowDown size={14} />
          </button>
          <button
            type="button"
            className="btn btn-danger btn-icon"
            title="Remove image"
            onClick={() => onRemove(item.id)}
          >
            <Trash2 size={14} />
          </button>
        </div>
      </div>
    </div>
  );
};
