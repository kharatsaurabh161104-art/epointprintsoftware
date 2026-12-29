import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Clock,
  CreditCard,
  FileText,
  History,
  IdCard,
  Image as ImageIcon,
  ListOrdered,
  Printer,
  RefreshCw,
} from 'lucide-react';
import type { DashboardStats, NavPage, PrinterInfo, PrintJobRecord } from '../types';
import { formatPrintMode, formatTimeShort } from '../utils/format';
import { JobStatusBadge, PrinterStatusBadge } from '../components/StatusBadge';

interface DashboardPageProps {
  printers: PrinterInfo[];
  loadingPrinters: boolean;
  onRefreshPrinters: () => void;
  onNavigate: (page: NavPage) => void;
  queueJobs: PrintJobRecord[];
  onInspectJob: (job: PrintJobRecord) => void;
}

export const DashboardPage: React.FC<DashboardPageProps> = ({
  printers,
  loadingPrinters,
  onRefreshPrinters,
  onNavigate,
  queueJobs,
  onInspectJob,
}) => {
  const [stats, setStats] = useState<DashboardStats | null>(null);

  useEffect(() => {
    void window.epoint.getDashboardStats().then(setStats);
  }, [queueJobs]);

  const readyPrinters = printers.filter((p) => !p.isOffline && !p.isInError);
  const duplexPrinters = printers.filter((p) => p.supportsDuplex && !p.isVirtual);

  return (
    <div className="page-container">
      {/* Stats Row */}
      <div className="grid-4">
        <div className="stat-card">
          <div>
            <div className="stat-label">Jobs Today</div>
            <div className="stat-value">{stats?.todayTotal ?? 0}</div>
            <div className="stat-hint">{stats?.totalPagesToday ?? 0} page impressions</div>
          </div>
          <div className="stat-icon blue">
            <Clock size={22} />
          </div>
        </div>

        <div className="stat-card">
          <div>
            <div className="stat-label">Completed Today</div>
            <div className="stat-value">{stats?.todayCompleted ?? 0}</div>
            <div className="stat-hint">{stats?.totalHistoryCount ?? 0} total recorded</div>
          </div>
          <div className="stat-icon green">
            <CheckCircle2 size={22} />
          </div>
        </div>

        <div className="stat-card">
          <div>
            <div className="stat-label">Active Queue</div>
            <div className="stat-value">{stats?.activeQueueCount ?? 0}</div>
            <div className="stat-hint">Spooler monitored live</div>
          </div>
          <div className="stat-icon amber">
            <ListOrdered size={22} />
          </div>
        </div>

        <div className="stat-card">
          <div>
            <div className="stat-label">Failed Jobs</div>
            <div className="stat-value">{stats?.failedCount ?? 0}</div>
            <div className="stat-hint">{readyPrinters.length} of {printers.length} printers ready</div>
          </div>
          <div className="stat-icon red">
            <AlertTriangle size={22} />
          </div>
        </div>
      </div>

      {/* Quick Actions */}
      <div className="grid-3">
        <button type="button" className="action-tile" onClick={() => onNavigate('pdf')}>
          <div className="action-tile-icon">
            <FileText size={20} />
          </div>
          <div style={{ flex: 1 }}>
            <div className="action-tile-title">Document Printing</div>
            <div className="action-tile-desc">PDF, Office, Images &amp; TXT</div>
          </div>
          <ArrowRight size={16} color="#76859d" />
        </button>

        <button type="button" className="action-tile" onClick={() => onNavigate('images')}>
          <div className="action-tile-icon" style={{ background: 'linear-gradient(135deg, #0a84ff, #00c2ff)' }}>
            <ImageIcon size={20} />
          </div>
          <div style={{ flex: 1 }}>
            <div className="action-tile-title">Image Printing</div>
            <div className="action-tile-desc">Sequence sorting & duplex</div>
          </div>
          <ArrowRight size={16} color="#76859d" />
        </button>

        <button type="button" className="action-tile" onClick={() => onNavigate('passport')}>
          <div className="action-tile-icon" style={{ background: 'linear-gradient(135deg, #0057d9, #3b82f6)' }}>
            <IdCard size={20} />
          </div>
          <div style={{ flex: 1 }}>
            <div className="action-tile-title">Passport Photos</div>
            <div className="action-tile-desc">A4/4R sheets & PAN JPG</div>
          </div>
          <ArrowRight size={16} color="#76859d" />
        </button>

        <button type="button" className="action-tile" onClick={() => onNavigate('cards')}>
          <div className="action-tile-icon" style={{ background: 'linear-gradient(135deg, #1d4ed8, #0284c7)' }}>
            <CreditCard size={20} />
          </div>
          <div style={{ flex: 1 }}>
            <div className="action-tile-title">Card Print</div>
            <div className="action-tile-desc">Aadhaar front/back &amp; duplex</div>
          </div>
          <ArrowRight size={16} color="#76859d" />
        </button>

        <button type="button" className="action-tile" onClick={() => onNavigate('queue')}>
          <div className="action-tile-icon" style={{ background: 'linear-gradient(135deg, #0d8a55, #16b375)' }}>
            <ListOrdered size={20} />
          </div>
          <div style={{ flex: 1 }}>
            <div className="action-tile-title">Print Queue</div>
            <div className="action-tile-desc">Monitor & cancel spooler jobs</div>
          </div>
          <ArrowRight size={16} color="#76859d" />
        </button>

        <button type="button" className="action-tile" onClick={() => onNavigate('history')}>
          <div className="action-tile-icon" style={{ background: 'linear-gradient(135deg, #071936, #1b3b6f)' }}>
            <History size={20} />
          </div>
          <div style={{ flex: 1 }}>
            <div className="action-tile-title">Print History</div>
            <div className="action-tile-desc">Local SQLite records & CSV</div>
          </div>
          <ArrowRight size={16} color="#76859d" />
        </button>
      </div>

      <div className="grid-2" style={{ alignItems: 'start' }}>
        {/* Printers Snapshot */}
        <div className="card">
          <div className="card-header">
            <div>
              <h2 className="card-title">
                <Printer size={17} /> Installed Windows Printers
              </h2>
              <div className="card-subtitle">
                {readyPrinters.length} ready · {duplexPrinters.length} duplex-capable physical printer(s)
              </div>
            </div>
            <div className="row">
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                disabled={loadingPrinters}
                onClick={onRefreshPrinters}
              >
                <RefreshCw size={13} className={loadingPrinters ? 'spin' : ''} /> Refresh
              </button>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => onNavigate('printers')}
              >
                Manage All
              </button>
            </div>
          </div>

          {printers.length === 0 ? (
            <div className="muted" style={{ padding: '20px 0', textAlign: 'center' }}>
              {loadingPrinters ? 'Scanning Windows Print Spooler...' : 'No Windows printers detected.'}
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 9 }}>
              {printers.slice(0, 6).map((p) => (
                <div
                  key={p.name}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 10,
                    padding: '10px 12px',
                    borderRadius: 10,
                    border: '1px solid var(--border)',
                    background: p.isOffline ? '#fbfcfd' : '#ffffff',
                  }}
                >
                  <div style={{ minWidth: 0, flex: 1 }}>
                    <div style={{ fontWeight: 700, color: 'var(--brand-navy)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                      {p.name}
                    </div>
                    <div className="muted" style={{ fontSize: 11.5, marginTop: 2 }}>
                      {p.connectionType} · {p.portName || 'N/A'} ·{' '}
                      {p.supportsDuplex ? 'Duplex Supported' : 'Single Side Only'}
                      {p.isDefault ? ' · Default' : ''}
                    </div>
                  </div>
                  <PrinterStatusBadge printer={p} />
                </div>
              ))}
              {printers.length > 6 && (
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  onClick={() => onNavigate('printers')}
                >
                  View {printers.length - 6} more printer(s)...
                </button>
              )}
            </div>
          )}
        </div>

        {/* Recent Print Activity */}
        <div className="card">
          <div className="card-header">
            <div>
              <h2 className="card-title">
                <History size={17} /> Recent Print Jobs
              </h2>
              <div className="card-subtitle">Stored locally in SQLite — no document contents saved</div>
            </div>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => onNavigate('history')}>
              View History
            </button>
          </div>

          {!stats || stats.recentJobs.length === 0 ? (
            <div className="muted" style={{ padding: '26px 0', textAlign: 'center' }}>
              No print jobs submitted yet. Start with Document Printing or Image Printing.
            </div>
          ) : (
            <div className="table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Job</th>
                    <th>Document</th>
                    <th>Mode</th>
                    <th>Status</th>
                    <th>Time</th>
                  </tr>
                </thead>
                <tbody>
                  {stats.recentJobs.map((job) => (
                    <tr
                      key={job.id}
                      style={{ cursor: 'pointer' }}
                      onClick={() => onInspectJob(job)}
                    >
                      <td className="mono fw-bold">{job.shortId}</td>
                      <td style={{ maxWidth: 180, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {job.documentName}
                      </td>
                      <td style={{ whiteSpace: 'nowrap' }}>
                        {job.copies}× · {formatPrintMode(job.printSides, job.duplexBinding).split(' · ')[0]}
                      </td>
                      <td>
                        <JobStatusBadge status={job.status} />
                      </td>
                      <td className="muted" style={{ whiteSpace: 'nowrap' }}>
                        {formatTimeShort(job.submittedAt)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
