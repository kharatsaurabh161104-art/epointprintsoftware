import React, { useCallback, useEffect, useState } from 'react';
import {
  Download,
  Eye,
  History,
  RefreshCw,
  Search,
  Trash2,
} from 'lucide-react';
import type { JobStatus, PrintJobRecord } from '../types';
import { formatDateTime, formatPrintMode } from '../utils/format';
import { JobStatusBadge } from '../components/StatusBadge';
import { ConfirmModal } from '../components/ConfirmModal';
import type { ToastType } from '../hooks/useToast';

interface PrintHistoryPageProps {
  onInspectJob: (job: PrintJobRecord) => void;
  onNotify: (type: ToastType, title: string, message?: string) => void;
  refreshTrigger: number;
}

export const PrintHistoryPage: React.FC<PrintHistoryPageProps> = ({
  onInspectJob,
  onNotify,
  refreshTrigger,
}) => {
  const [rows, setRows] = useState<PrintJobRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState<JobStatus | 'all'>('all');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [confirmClear, setConfirmClear] = useState(false);

  const loadHistory = useCallback(async () => {
    setLoading(true);
    try {
      const list = await window.epoint.listHistory({
        search: search || undefined,
        status,
        dateFrom: dateFrom || undefined,
        dateTo: dateTo || undefined,
        limit: 500,
      });
      setRows(list);
    } finally {
      setLoading(false);
    }
  }, [search, status, dateFrom, dateTo]);

  useEffect(() => {
    void loadHistory();
  }, [loadHistory, refreshTrigger]);

  const handleExport = async () => {
    try {
      const res = await window.epoint.exportHistoryCsv({
        search: search || undefined,
        status,
        dateFrom: dateFrom || undefined,
        dateTo: dateTo || undefined,
      });
      if (res.saved) {
        onNotify('success', 'CSV Exported', `Saved ${res.count} record(s) to ${res.path}`);
      }
    } catch (err) {
      onNotify('error', 'Export failed', err instanceof Error ? err.message : 'Unable to export CSV.');
    }
  };

  const handleClear = async () => {
    setConfirmClear(false);
    try {
      const res = await window.epoint.clearHistory();
      onNotify('success', 'History cleared', `Removed ${res.removed} completed/failed/cancelled record(s).`);
      void loadHistory();
    } catch (err) {
      onNotify('error', 'Clear failed', err instanceof Error ? err.message : 'Unable to clear history.');
    }
  };

  return (
    <div className="page-container">
      <div className="card" style={{ padding: 14 }}>
        <div className="row wrap" style={{ gap: 10 }}>
          <div style={{ position: 'relative', flex: '1 1 240px' }}>
            <Search
              size={15}
              color="#76859d"
              style={{ position: 'absolute', left: 10, top: '50%', transform: 'translateY(-50%)' }}
            />
            <input
              type="text"
              className="input"
              style={{ paddingLeft: 34 }}
              placeholder="Search filename, Job ID, or printer..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>

          <select
            className="select"
            style={{ width: 155 }}
            value={status}
            onChange={(e) => setStatus(e.target.value as JobStatus | 'all')}
          >
            <option value="all">All Statuses</option>
            <option value="waiting">Waiting</option>
            <option value="processing">Processing</option>
            <option value="submitted">Submitted</option>
            <option value="completed">Completed</option>
            <option value="failed">Failed</option>
            <option value="cancelled">Cancelled</option>
          </select>

          <input
            type="date"
            className="input"
            style={{ width: 150 }}
            value={dateFrom}
            onChange={(e) => setDateFrom(e.target.value)}
            title="From date"
          />
          <input
            type="date"
            className="input"
            style={{ width: 150 }}
            value={dateTo}
            onChange={(e) => setDateTo(e.target.value)}
            title="To date"
          />

          <button type="button" className="btn btn-secondary btn-sm" onClick={() => void loadHistory()}>
            <RefreshCw size={14} className={loading ? 'spin' : ''} /> Refresh
          </button>

          <button
            type="button"
            className="btn btn-secondary btn-sm"
            disabled={rows.length === 0}
            onClick={() => void handleExport()}
          >
            <Download size={14} /> Export CSV
          </button>

          <button
            type="button"
            className="btn btn-danger btn-sm"
            disabled={rows.length === 0}
            onClick={() => setConfirmClear(true)}
          >
            <Trash2 size={14} /> Clear History
          </button>
        </div>
      </div>

      {rows.length === 0 ? (
        <div className="empty-state">
          <div className="empty-state-icon">
            <History size={28} />
          </div>
          <h3 className="empty-state-title">No matching print history</h3>
          <p className="empty-state-desc">
            {loading
              ? 'Loading local SQLite print records...'
              : 'No print jobs match your current filters. ePoint stores metadata only — uploaded document contents are never saved.'}
          </p>
        </div>
      ) : (
        <div className="card" style={{ padding: 0, overflow: 'hidden' }}>
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Job ID</th>
                  <th>Filename</th>
                  <th>Type</th>
                  <th>Copies</th>
                  <th>Printer</th>
                  <th>Sides / Binding</th>
                  <th>Status</th>
                  <th>Date & Time</th>
                  <th>Details</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((job) => (
                  <tr key={job.id}>
                    <td className="mono fw-bold">{job.shortId}</td>
                    <td style={{ maxWidth: 230, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', fontWeight: 600 }}>
                      {job.documentName}
                    </td>
                    <td>
                      {job.documentType === 'pdf'
                        ? (() => {
                            const m = job.documentName.match(/\.([a-z0-9]+)$/i);
                            return m ? m[1].toUpperCase() : 'PDF';
                          })()
                        : job.documentType === 'passport_photo'
                          ? 'Passport Photo'
                          : job.documentType === 'aadhaar_card'
                            ? 'Aadhaar Card Print'
                            : job.documentType === 'pan_card'
                              ? 'PAN Card Print'
                              : job.documentType === 'ayushman_card'
                                ? 'Ayushman Card Print'
                                : job.documentType === 'voter_id'
                                  ? 'Voter ID Card Print'
                                  : `Images (${job.fileCount})`}
                    </td>
                    <td className="fw-bold">{job.copies}</td>
                    <td style={{ maxWidth: 190, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      {job.printerName}
                    </td>
                    <td style={{ whiteSpace: 'nowrap' }}>
                      {formatPrintMode(job.printSides, job.duplexBinding)}
                    </td>
                    <td>
                      <JobStatusBadge status={job.status} />
                    </td>
                    <td style={{ whiteSpace: 'nowrap', fontSize: 12 }}>
                      {formatDateTime(job.submittedAt)}
                    </td>
                    <td>
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        onClick={() => onInspectJob(job)}
                      >
                        <Eye size={13} /> View
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      <ConfirmModal
        open={confirmClear}
        title="Clear Print History"
        message="Delete all completed, failed, and cancelled print records from local SQLite history? Active spooler jobs are preserved."
        confirmLabel="Clear History"
        danger
        onConfirm={() => void handleClear()}
        onCancel={() => setConfirmClear(false)}
      />
    </div>
  );
};
