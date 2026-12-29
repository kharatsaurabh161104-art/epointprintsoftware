import React from 'react';
import { History, Trash2, X } from 'lucide-react';
import type { PassportHistoryRecord } from '../types';
import { formatDateTime } from '../utils/format';

interface PassportHistoryPanelProps {
  open: boolean;
  logoDataUrl: string | null;
  entries: PassportHistoryRecord[];
  onDelete: (id: string) => void;
  onClearAll: () => void;
  onClose: () => void;
}

export const PassportHistoryPanel: React.FC<PassportHistoryPanelProps> = ({
  open,
  logoDataUrl,
  entries,
  onDelete,
  onClearAll,
  onClose,
}) => {
  if (!open) return null;

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-box" style={{ maxWidth: 860 }} onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <div className="row" style={{ gap: 10 }}>
            {logoDataUrl && (
              <img
                src={logoDataUrl}
                alt="ePoint"
                style={{ width: 32, height: 32, objectFit: 'contain', borderRadius: 6 }}
              />
            )}
            <div>
              <h3 className="modal-title">ePoint Passport Photo History</h3>
              <div className="muted" style={{ fontSize: 12 }}>
                Metadata only — original photographs are never stored permanently
              </div>
            </div>
          </div>
          <button type="button" className="btn btn-ghost btn-icon" onClick={onClose} aria-label="Close history">
            <X size={16} />
          </button>
        </div>

        <div className="modal-body" style={{ padding: entries.length ? 0 : 28 }}>
          {entries.length === 0 ? (
            <div className="empty-state" style={{ border: 'none', padding: 24 }}>
              <div className="empty-state-icon">
                <History size={26} />
              </div>
              <h4 className="empty-state-title">No passport photo jobs recorded yet</h4>
              <p className="empty-state-desc">
                Exports and direct print submissions from ePoint Passport Photo Printing will appear here.
              </p>
            </div>
          ) : (
            <div className="table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Date & Time</th>
                    <th>Photo Size</th>
                    <th>Paper Size</th>
                    <th>Uploaded</th>
                    <th>Total Out</th>
                    <th>Pages</th>
                    <th>Output Type</th>
                    <th>Status</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {entries.map((entry) => (
                    <tr key={entry.id}>
                      <td style={{ whiteSpace: 'nowrap', fontSize: 12 }}>{formatDateTime(entry.dateTime)}</td>
                      <td className="fw-bold">{entry.photoSize}</td>
                      <td>{entry.paperSize}</td>
                      <td>{entry.uploadedPhotos}</td>
                      <td className="fw-bold">{entry.totalOutputPhotos}</td>
                      <td>{entry.pages}</td>
                      <td>
                        <span className="badge badge-info">{entry.outputType}</span>
                      </td>
                      <td>
                        <span
                          className={`badge ${
                            entry.status.toLowerCase().includes('fail') || entry.status.toLowerCase().includes('warn')
                              ? 'badge-danger'
                              : 'badge-success'
                          }`}
                        >
                          {entry.status}
                        </span>
                      </td>
                      <td>
                        <button
                          type="button"
                          className="btn btn-ghost btn-icon"
                          title="Delete record"
                          onClick={() => onDelete(entry.id)}
                        >
                          <Trash2 size={14} />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        <div className="modal-footer" style={{ justifyContent: 'space-between' }}>
          <button
            type="button"
            className="btn btn-danger btn-sm"
            disabled={entries.length === 0}
            onClick={onClearAll}
          >
            <Trash2 size={14} /> Clear All History
          </button>
          <button type="button" className="btn btn-primary" onClick={onClose}>
            Close
          </button>
        </div>
      </div>
    </div>
  );
};
