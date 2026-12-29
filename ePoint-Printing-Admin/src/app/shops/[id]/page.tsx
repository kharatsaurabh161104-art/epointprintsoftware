'use client';

import { useCallback, useEffect, useState } from 'react';
import { useParams } from 'next/navigation';
import Link from 'next/link';
import { ArrowLeft, Download, FileSpreadsheet, Monitor, RefreshCw } from 'lucide-react';
import { ResponsiveContainer, BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, Legend } from 'recharts';
import AdminShell from '@/components/AdminShell';

interface ReportPayload {
  shop: {
    _id: string;
    shopCode: string;
    shopName: string;
    ownerName: string;
    mobileNumber: string;
    email: string;
    address: string;
    username: string;
    effectiveStatus: string;
    maxDevices: number;
    lastLoginAt: string | null;
    lastOnlineAt: string | null;
    lastAppVersion: string;
  };
  trial: {
    durationDays: number;
    trialStartedAt: string | null;
    trialExpiresAt: string | null;
    extendedDaysTotal: number;
  } | null;
  remainingDays: number | null;
  devices: Array<{
    _id: string;
    deviceId: string;
    deviceName: string;
    appVersion: string;
    status: string;
    registeredAt: string;
    lastOnlineAt: string;
  }>;
  totals: {
    totalJobs: number;
    totalPages: number;
    totalSheets: number;
    failedJobs: number;
    completedJobs: number;
    submittedJobs: number;
  };
  moduleStats: Record<string, { jobs: number; pages: number; sheets: number; cards: number; failed: number }>;
  daily: Array<{ date: string; jobs: number; pages: number; sheets: number }>;
  recentFailedJobs: Array<{
    jobShortId: string;
    module: string;
    fileFormat: string;
    errorCode: string;
    submittedAt: string;
  }>;
  recentJobs: Array<{
    jobShortId: string;
    module: string;
    fileFormat: string;
    pagesCount: number;
    sheetsCount: number;
    copies: number;
    printSides: string;
    paperSize: string;
    printerModel: string;
    status: string;
    spoolerConfirmed: boolean;
    submittedAt: string;
  }>;
}

function fmt(v: string | null | undefined) {
  if (!v) return '–';
  return new Date(v).toLocaleString('en-IN');
}

export default function ShopReportPage() {
  const params = useParams<{ id: string }>();
  const shopId = params.id;
  const [report, setReport] = useState<ReportPayload | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await fetch(`/api/admin/shops/${shopId}/report`, { cache: 'no-store' });
      const data = await res.json();
      if (!res.ok || !data.ok) setError(data.error || 'Could not load shop report.');
      else setReport(data);
    } catch {
      setError('Network error loading report.');
    } finally {
      setLoading(false);
    }
  }, [shopId]);

  useEffect(() => {
    load();
  }, [load]);

  const deviceAction = async (deviceId: string, action: 'deactivate' | 'reactivate' | 'release') => {
    setError('');
    const res = await fetch(`/api/admin/shops/${shopId}/devices/${encodeURIComponent(deviceId)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action }),
    });
    const data = await res.json();
    if (!res.ok || !data.ok) setError(data.error || 'Device update failed.');
    else load();
  };

  return (
    <AdminShell
      title={report ? `${report.shop.shopName} (${report.shop.shopCode})` : 'Shop Report'}
      subtitle={report ? `Owner: ${report.shop.ownerName} • @${report.shop.username} • App v${report.shop.lastAppVersion || '–'}` : ''}
      actions={
        <>
          <Link href="/shops" className="btn btn-secondary btn-sm">
            <ArrowLeft size={14} />
            <span>Back</span>
          </Link>
          {report?.shop.effectiveStatus === 'pending_approval' && (
            <>
              <button
                className="btn btn-success btn-sm"
                onClick={async () => {
                  const res = await fetch(`/api/admin/shops/${shopId}`, {
                    method: 'PATCH',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ action: 'approve' }),
                  });
                  if (res.ok) load();
                }}
              >
                Approve Account
              </button>
              <button
                className="btn btn-danger btn-sm"
                onClick={async () => {
                  const reason = window.prompt('Rejection reason (optional):', '') || '';
                  const res = await fetch(`/api/admin/shops/${shopId}`, {
                    method: 'PATCH',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ action: 'reject', reason }),
                  });
                  if (res.ok) load();
                }}
              >
                Reject
              </button>
            </>
          )}
          <a href={`/api/admin/shops/${shopId}/export/csv`} className="btn btn-secondary btn-sm">
            <FileSpreadsheet size={14} />
            <span>Export CSV</span>
          </a>
          <a href={`/api/admin/shops/${shopId}/export/pdf`} className="btn btn-primary btn-sm">
            <Download size={14} />
            <span>Export PDF</span>
          </a>
          <button className="btn btn-secondary btn-sm" onClick={load}>
            <RefreshCw size={14} />
          </button>
        </>
      }
    >
      {error && <div className="alert alert-error">{error}</div>}
      {loading && !report ? (
        <div className="card empty-state">Loading shop report...</div>
      ) : report ? (
        <>
          <div className="kpi-grid">
            <div className="kpi-card">
              <div>
                <div className="kpi-label">Status & Trial</div>
                <div style={{ marginTop: 8 }}>
                  <span className={`badge badge-${report.shop.effectiveStatus}`}>{report.shop.effectiveStatus}</span>
                </div>
                <div style={{ fontSize: 12, color: '#64748b', marginTop: 6 }}>
                  {report.remainingDays === null ? 'Pending 1st login' : `${report.remainingDays} day(s) left`}
                </div>
              </div>
            </div>
            <div className="kpi-card">
              <div>
                <div className="kpi-label">Total Jobs</div>
                <div className="kpi-value">{report.totals.totalJobs}</div>
                <div style={{ fontSize: 11.5, color: '#64748b', marginTop: 4 }}>
                  Spooler Done: {report.totals.completedJobs} • Failed: {report.totals.failedJobs}
                </div>
              </div>
            </div>
            <div className="kpi-card">
              <div>
                <div className="kpi-label">Total Pages</div>
                <div className="kpi-value">{report.totals.totalPages}</div>
              </div>
            </div>
            <div className="kpi-card">
              <div>
                <div className="kpi-label">Physical Sheets</div>
                <div className="kpi-value">{report.totals.totalSheets}</div>
              </div>
            </div>
          </div>

          <div className="charts-grid">
            <div className="card">
              <h2 className="card-title" style={{ marginBottom: 12 }}>Shop Profile & Trial Timeline</h2>
              <div style={{ display: 'grid', gridTemplateColumns: '140px 1fr', gap: '8px 12px', fontSize: 13 }}>
                <strong>Mobile:</strong><span>{report.shop.mobileNumber}</span>
                <strong>Email:</strong><span>{report.shop.email || '–'}</span>
                <strong>Address:</strong><span>{report.shop.address}</span>
                <strong>Trial Started:</strong><span>{report.trial?.trialStartedAt ? fmt(report.trial.trialStartedAt) : 'Starts on first desktop login'}</span>
                <strong>Trial Expires:</strong><span>{report.trial?.trialExpiresAt ? fmt(report.trial.trialExpiresAt) : 'Pending'}</span>
                <strong>Extended Days:</strong><span>{report.trial?.extendedDaysTotal ?? 0} day(s)</span>
                <strong>Last Login:</strong><span>{fmt(report.shop.lastLoginAt)}</span>
                <strong>Last Online:</strong><span>{fmt(report.shop.lastOnlineAt)}</span>
              </div>
            </div>

            <div className="card">
              <h2 className="card-title" style={{ marginBottom: 12 }}>Module-wise Breakdown</h2>
              {Object.keys(report.moduleStats).length === 0 ? (
                <div className="empty-state">No module usage recorded yet.</div>
              ) : (
                <div className="table-wrap">
                  <table>
                    <thead>
                      <tr>
                        <th>Module</th>
                        <th>Jobs</th>
                        <th>Pages</th>
                        <th>Sheets</th>
                        <th>Cards</th>
                        <th>Failed</th>
                      </tr>
                    </thead>
                    <tbody>
                      {Object.entries(report.moduleStats).map(([mod, st]) => (
                        <tr key={mod}>
                          <td style={{ fontWeight: 600, textTransform: 'capitalize' }}>{mod}</td>
                          <td>{st.jobs}</td>
                          <td>{st.pages}</td>
                          <td>{st.sheets}</td>
                          <td>{st.cards}</td>
                          <td>{st.failed}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>

          <div className="card" style={{ marginBottom: 18 }}>
            <div className="card-header">
              <h2 className="card-title" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <Monitor size={16} />
                <span>Authorized Computers ({report.devices.filter((d) => d.status === 'active').length}/{report.shop.maxDevices} active)</span>
              </h2>
            </div>
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Device ID</th>
                    <th>Computer Name</th>
                    <th>Version</th>
                    <th>Status</th>
                    <th>Registered</th>
                    <th>Last Online</th>
                    <th>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {report.devices.length === 0 ? (
                    <tr><td colSpan={7} className="empty-state">No computers have logged in for this shop yet.</td></tr>
                  ) : (
                    report.devices.map((d) => (
                      <tr key={d._id}>
                        <td className="mono">{d.deviceId}</td>
                        <td>{d.deviceName}</td>
                        <td>v{d.appVersion || '–'}</td>
                        <td><span className={`badge badge-${d.status}`}>{d.status}</span></td>
                        <td style={{ fontSize: 12 }}>{fmt(d.registeredAt)}</td>
                        <td style={{ fontSize: 12 }}>{fmt(d.lastOnlineAt)}</td>
                        <td>
                          <div style={{ display: 'flex', gap: 6 }}>
                            {d.status === 'active' ? (
                              <>
                                <button className="btn btn-warn btn-sm" onClick={() => deviceAction(d.deviceId, 'deactivate')}>
                                  Deactivate
                                </button>
                                <button className="btn btn-danger btn-sm" onClick={() => deviceAction(d.deviceId, 'release')}>
                                  Release Slot
                                </button>
                              </>
                            ) : (
                              <button className="btn btn-success btn-sm" onClick={() => deviceAction(d.deviceId, 'reactivate')}>
                                Reactivate
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>

          <div className="card" style={{ marginBottom: 18 }}>
            <h2 className="card-title" style={{ marginBottom: 12 }}>Daily Activity History</h2>
            {report.daily.length === 0 ? (
              <div className="empty-state">No daily activity yet.</div>
            ) : (
              <ResponsiveContainer width="100%" height={240}>
                <BarChart data={report.daily}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                  <XAxis dataKey="date" fontSize={12} />
                  <YAxis fontSize={12} />
                  <Tooltip />
                  <Legend />
                  <Bar dataKey="jobs" name="Jobs" fill="#0d2752" />
                  <Bar dataKey="sheets" name="Physical Sheets" fill="#0057d9" />
                </BarChart>
              </ResponsiveContainer>
            )}
          </div>

          <div className="card">
            <h2 className="card-title" style={{ marginBottom: 12 }}>Recent Print Job Summaries (Metadata Only)</h2>
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Job ID</th>
                    <th>Module</th>
                    <th>Format</th>
                    <th>Pages</th>
                    <th>Sheets</th>
                    <th>Sides / Paper</th>
                    <th>Printer</th>
                    <th>Status</th>
                    <th>Spooler Confirmed</th>
                    <th>Submitted</th>
                  </tr>
                </thead>
                <tbody>
                  {report.recentJobs.length === 0 ? (
                    <tr><td colSpan={10} className="empty-state">No jobs reported yet.</td></tr>
                  ) : (
                    report.recentJobs.map((j) => (
                      <tr key={j.jobShortId}>
                        <td className="mono">{j.jobShortId}</td>
                        <td style={{ textTransform: 'capitalize' }}>{j.module}</td>
                        <td>{j.fileFormat || '–'}</td>
                        <td>{j.pagesCount}</td>
                        <td>{j.sheetsCount}</td>
                        <td>{j.printSides} / {j.paperSize}</td>
                        <td>{j.printerModel || '–'}</td>
                        <td><span className={`badge badge-${j.status}`}>{j.status}</span></td>
                        <td>{j.spoolerConfirmed ? 'Yes' : 'No (Submitted)'}</td>
                        <td style={{ fontSize: 12 }}>{fmt(j.submittedAt)}</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </>
      ) : null}
    </AdminShell>
  );
}
