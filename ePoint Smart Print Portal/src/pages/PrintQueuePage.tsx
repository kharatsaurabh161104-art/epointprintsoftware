import React, { useState } from 'react';
import {
  Ban,
  Eye,
  Info,
  ListOrdered,
  RefreshCw,
} from 'lucide-react';
import type { PrintJobRecord } from '../types';
import { formatDateTime, formatPrintMode } from '../utils/format';
import { JobStatusBadge } from '../components/StatusBadge';
import type { ToastType } from '../hooks/useToast';

interface PrintQueuePageProps {
  jobs: PrintJobRecord[];
  refreshing: boolean;
  onRefresh: () => Promise<PrintJobRecord[]>;
  onInspectJob: (job: PrintJobRecord) => void;
  onNotify: (type: ToastType, title: string, message?: string) => void;
}

export const PrintQueuePage: React.FC<PrintQueuePageProps> = ({
  jobs,
  refreshing,
  onRefresh,
  onInspectJob,
  onNotify,
}) => {
  const [filter, setFilter] = useState<'all' | 'active' | 'completed' | 'failed'>('all');
  const [cancellingId, setCancellingId] = useState<string | null>(null);

  const activeJobs = jobs.filter(
    (j) => j.status === 'waiting' || j.status === 'processing' || j.status === 'submitted'
  );
  const completedJobs = jobs.filter((j) => j.status === 'completed');
  const failedJobs = jobs.filter((j) => j.status === 'failed' || j.status === 'cancelled');

  const visibleJobs =
    filter === 'active'
      ? activeJobs
      : filter === 'completed'
        ? completedJobs
        : filter === 'failed'
          ? failedJobs
          : jobs;

  const handleCancel = async (job: PrintJobRecord) => {
    setCancellingId(job.id);
    try {
      const res = await window.epoint.cancelJob(job.id);
      if (res.ok) {
        onNotify('success', `Cancellation sent · ${job.shortId}`, res.message);
      } else {
        onNotify('warning', `Cannot cancel ${job.shortId}`, res.message);
      }
      await onRefresh();
    } catch (err) {
      onNotify('error', 'Cancel failed', err instanceof Error ? err.message : 'Unable to cancel job.');
    } finally {
      setCancellingId(null);
    }
  };

  return (
    <div className="page-container">
      <div className="alert alert-info">
        <Info size={16} style={{ flexShrink: 0, marginTop: 1 }} />
        <span>
          <strong>Spooler vs. Physical Print Notice:</strong> Standard Windows printer drivers confirm when a job leaves the Windows Print Spooler without error, not when physical ink hits paper. ePoint marks jobs <em>Completed</em> only after spooler completion and notes that physical output is not sensor-verified.
        </span>
      </div>

      <div className="toolbar">
        <div className="segmented">
          <button type="button" className={filter === 'all' ? 'active' : ''} onClick={() => setFilter('all')}>
            All ({jobs.length})
          </button>
          <button type="button" className={filter === 'active' ? 'active' : ''} onClick={() => setFilter('active')}>
            Active ({activeJobs.length})
          </button>
          <button type="button" className={filter === 'completed' ? 'active' : ''} onClick={() => setFilter('completed')}>
            Completed ({completedJobs.length})
          </button>
          <button type="button" className={filter === 'failed' ? 'active' : ''} onClick={() => setFilter('failed')}>
            Failed / Cancelled ({failedJobs.length})
          </button>
        </div>

        <button
          type="button"
          className="btn btn-secondary btn-sm"
          disabled={refreshing}
          onClick={() => void onRefresh()}
        >
          <RefreshCw size={14} className={refreshing ? 'spin' : ''} /> Refresh Spooler Status
        </button>
      </div>

      {visibleJobs.length === 0 ? (
        <div className="empty-state">
          <div className="empty-state-icon">
            <ListOrdered size={28} />
          </div>
          <h3 className="empty-state-title">Print queue is empty</h3>
          <p className="empty-state-desc">
            Jobs submitted from PDF Printing, Image Printing, Passport Photo Printing, or Card Print will appear here with real-time Windows spooler monitoring.
          </p>
        </div>
      ) : (
        <div className="card" style={{ padding: 0, overflow: 'hidden' }}>
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Job ID</th>
                  <th>Document</th>
                  <th>Type</th>
                  <th>Printer</th>
                  <th>Copies</th>
                  <th>Print Mode</th>
                  <th>Status / Spooler</th>
                  <th>Submitted</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {visibleJobs.map((job) => {
                  const canCancel =
                    job.status === 'waiting' ||
                    (job.status === 'submitted' && job.spoolerJobId !== null);
                  return (
                    <tr key={job.id}>
                      <td className="mono fw-bold">{job.shortId}</td>
                      <td>
                        <div style={{ fontWeight: 600, maxWidth: 230, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                          {job.documentName}
                        </div>
                        <div className="muted" style={{ fontSize: 11.5 }}>
                          {job.printedPages} page(s) · Range: {job.pageRange}
                        </div>
                      </td>
                      <td>
                        <span
                          className={`badge ${
                            job.documentType === 'passport_photo' ||
                            job.documentType === 'aadhaar_card' ||
                            job.documentType === 'pan_card' ||
                            job.documentType === 'ayushman_card' ||
                            job.documentType === 'voter_id'
                              ? 'badge-info'
                              : 'badge-neutral'
                          }`}
                        >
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
                        </span>
                      </td>
                      <td style={{ maxWidth: 190, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {job.printerName}
                      </td>
                      <td className="fw-bold">{job.copies}</td>
                      <td style={{ whiteSpace: 'nowrap' }}>
                        {formatPrintMode(job.printSides, job.duplexBinding)}
                      </td>
                      <td>
                        <JobStatusBadge status={job.status} />
                        <div className="muted" style={{ fontSize: 11, marginTop: 3, maxWidth: 200 }}>
                          {job.spoolerStatus}
                          {job.spoolerJobId ? ` (#${job.spoolerJobId})` : ''}
                        </div>
                      </td>
                      <td style={{ whiteSpace: 'nowrap', fontSize: 12 }}>
                        {formatDateTime(job.submittedAt)}
                      </td>
                      <td>
                        <div className="row" style={{ gap: 4 }}>
                          <button
                            type="button"
                            className="btn btn-ghost btn-icon"
                            title="View job details"
                            onClick={() => onInspectJob(job)}
                          >
                            <Eye size={15} />
                          </button>
                          {canCancel && (
                            <button
                              type="button"
                              className="btn btn-danger btn-sm"
                              disabled={cancellingId === job.id}
                              onClick={() => void handleCancel(job)}
                            >
                              <Ban size={13} /> Cancel
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
};
