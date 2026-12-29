import React, { useState } from 'react';
import { FolderOpen, UploadCloud } from 'lucide-react';

interface DropZoneProps {
  title: string;
  hint: string;
  buttonLabel: string;
  acceptExtensions: string[];
  compact?: boolean;
  progress?: { active: boolean; done: number; total: number; label: string };
  onPick: () => void;
  onDropFiles: (paths: string[], rejectedNames: string[]) => void;
}

export const DropZone: React.FC<DropZoneProps> = ({
  title,
  hint,
  buttonLabel,
  acceptExtensions,
  compact,
  progress,
  onPick,
  onDropFiles,
}) => {
  const [dragging, setDragging] = useState(false);

  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (!dragging) setDragging(true);
  };

  const handleDragLeave = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (e.currentTarget.contains(e.relatedTarget as Node)) return;
    setDragging(false);
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setDragging(false);

    const files = Array.from(e.dataTransfer.files);
    if (files.length === 0) return;

    const validPaths: string[] = [];
    const rejectedNames: string[] = [];

    for (const file of files) {
      const lower = file.name.toLowerCase();
      const allowed = acceptExtensions.some((ext) => lower.endsWith(ext));
      const fullPath = window.epoint.getPathForFile(file);
      if (allowed && fullPath) {
        validPaths.push(fullPath);
      } else {
        rejectedNames.push(file.name);
      }
    }

    onDropFiles(validPaths, rejectedNames);
  };

  const pct =
    progress && progress.total > 0
      ? Math.min(100, Math.round((progress.done / progress.total) * 100))
      : 0;

  return (
    <div
      className={`dropzone ${compact ? 'compact' : ''} ${dragging ? 'dragging' : ''}`}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
    >
      <div style={{ flex: 1, minWidth: 0 }}>
        <div className="dropzone-left">
          <div className="dropzone-icon">
            <UploadCloud size={compact ? 22 : 26} />
          </div>
          <div>
            <div className="dropzone-title">
              {dragging ? 'Drop files to add to queue' : title}
            </div>
            <div className="dropzone-hint">{hint}</div>
          </div>
        </div>

        {progress?.active && (
          <div style={{ marginTop: 10 }}>
            <div className="row-between" style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
              <span>{progress.label}</span>
              <span className="fw-bold">{pct}%</span>
            </div>
            <div className="progress-bar-track">
              <div className="progress-bar-fill" style={{ width: `${Math.max(8, pct)}%` }} />
            </div>
          </div>
        )}
      </div>

      <button type="button" className="btn btn-primary" onClick={onPick}>
        <FolderOpen size={16} />
        {buttonLabel}
      </button>
    </div>
  );
};
