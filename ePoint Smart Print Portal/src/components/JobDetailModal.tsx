import React from 'react';
import { AlertTriangle, Info, X } from 'lucide-react';
import type { PrintJobRecord } from '../types';
import { formatDateTime, formatPrintMode, safeJsonArray } from '../utils/format';
import { JobStatusBadge } from './StatusBadge';

interface JobDetailModalProps {
  job: PrintJobRecord | null;
  onClose: () => void;
}

export const JobDetailModal: React.FC<JobDetailModalProps> = ({ job, onClose }) => {
  if (!job) return null;

  const warnings = safeJsonArray<string>(job.warningsJson);
  const files = safeJsonArray<string>(job.filePathsJson);

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-box" style={{ maxWidth: 640 }} onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <div>
            <h3 className="modal-title">Print Job Details · {job.shortId}</h3>
            <div className="muted" style={{ fontSize: 12, marginTop: 2 }}>
              {job.documentName}
            </div>
          </div>
          <button type="button" className="btn btn-ghost btn-icon" onClick={onClose}>
            <X size={16} />
          </button>
        </div>

        <div className="modal-body" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <div className="kv-grid">
            <div className="kv-key">Job ID</div>
            <div className="kv-val mono">{job.shortId} ({job.id})</div>

            <div className="kv-key">Status</div>
            <div className="kv-val"><JobStatusBadge status={job.status} /></div>

            <div className="kv-key">Document Type</div>
            <div className="kv-val">
              {job.documentType === 'pdf'
                ? 'PDF Document (Independent Job)'
                : job.documentType === 'passport_photo'
                  ? `Passport Photo (${job.fileCount} source photo${job.fileCount === 1 ? '' : 's'})`
                  : job.documentType === 'aadhaar_card'
                    ? `Aadhaar Card Print (${job.fileCount} card${job.fileCount === 1 ? '' : 's'} — private, no PII stored)`
                    : job.documentType === 'pan_card'
                      ? `PAN Card Print (${job.fileCount} card${job.fileCount === 1 ? '' : 's'} — private, no PII stored)`
                      : job.documentType === 'ayushman_card'
                        ? `Ayushman Card Print (${job.fileCount} card${job.fileCount === 1 ? '' : 's'} — private, no PII stored)`
                        : job.documentType === 'voter_id'
                          ? `Voter ID Card Print (${job.fileCount} card${job.fileCount === 1 ? '' : 's'} — private, no PII stored)`
                          : `Image Sequence (${job.fileCount} images)`}
            </div>

            <div className="kv-key">Printer</div>
            <div className="kv-val fw-bold">{job.printerName}</div>

            <div className="kv-key">Copies</div>
            <div className="kv-val">{job.copies}</div>

            <div className="kv-key">Pages / Range</div>
            <div className="kv-val">{job.printedPages} of {job.totalPages} page(s) · Range: {job.pageRange}</div>

            <div className="kv-key">Print Mode</div>
            <div className="kv-val">{formatPrintMode(job.printSides, job.duplexBinding)}</div>

            <div className="kv-key">Paper & Orientation</div>
            <div className="kv-val">{job.paperSize} · {job.orientation}</div>

            <div className="kv-key">Windows Spooler ID</div>
            <div className="kv-val mono">{job.spoolerJobId ?? 'Not retained / completed immediately'}</div>

            <div className="kv-key">Spooler State</div>
            <div className="kv-val">{job.spoolerStatus || '—'}</div>

            <div className="kv-key">Submitted At</div>
            <div className="kv-val">{formatDateTime(job.submittedAt)}</div>

            <div className="kv-key">Completed / Updated</div>
            <div className="kv-val">{formatDateTime(job.completedAt ?? job.updatedAt)}</div>
          </div>

          {job.physicalVerificationNote && (
            <div className="alert alert-info">
              <Info size={16} style={{ flexShrink: 0, marginTop: 1 }} />
              <span>{job.physicalVerificationNote}</span>
            </div>
          )}

          {job.errorMessage && (
            <div className="alert alert-danger">
              <AlertTriangle size={16} style={{ flexShrink: 0, marginTop: 1 }} />
              <div>
                <strong>{job.errorCode || 'Error'}:</strong> {job.errorMessage}
              </div>
            </div>
          )}

          {warnings.length > 0 && (
            <div className="alert alert-warning">
              <AlertTriangle size={16} style={{ flexShrink: 0, marginTop: 1 }} />
              <div style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
                {warnings.map((w, i) => (
                  <div key={i}>{w}</div>
                ))}
              </div>
            </div>
          )}

          {files.length > 0 && (
            <div>
              <div className="field-label" style={{ marginBottom: 6 }}>
                Source File Reference(s) (contents are never permanently stored by ePoint)
              </div>
              <div
                style={{
                  background: 'var(--bg-subtle)',
                  border: '1px solid var(--border)',
                  borderRadius: 8,
                  padding: 10,
                  maxHeight: 150,
                  overflowY: 'auto',
                  fontSize: 11.5,
                }}
                className="mono"
              >
                {files.map((fp, i) => (
                  <div key={i} style={{ marginBottom: 3 }}>
                    {job.documentType === 'image_sequence' ? `#${i + 1} ` : ''}
                    {fp}
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>

        <div className="modal-footer">
          <button type="button" className="btn btn-primary" onClick={onClose}>
            Close
          </button>
        </div>
      </div>
    </div>
  );
};
