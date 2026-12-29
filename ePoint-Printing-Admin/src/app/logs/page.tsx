'use client';

import { useCallback, useEffect, useState } from 'react';
import { RefreshCw, Search } from 'lucide-react';
import AdminShell from '@/components/AdminShell';

interface ActivityRow {
  _id: string;
  shopCode: string;
  shopName: string;
  deviceId: string;
  eventType: string;
  module: string;
  status: string;
  message: string;
  timestamp: string;
  metadata?: Record<string, string | number | boolean | null>;
}

interface AuditRow {
  _id: string;
  adminUsername: string;
  action: string;
  targetShopCode: string | null;
  details: string;
  createdAt: string;
}

export default function LogsPage() {
  const [tab, setTab] = useState<'activity' | 'audit'>('activity');
  const [search, setSearch] = useState('');
  const [mod, setMod] = useState('all');
  const [activity, setActivity] = useState<ActivityRow[]>([]);
  const [audit, setAudit] = useState<AuditRow[]>([]);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    const qs = new URLSearchParams({ type: tab, limit: '150' });
    if (search.trim()) qs.set('search', search.trim());
    if (tab === 'activity' && mod !== 'all') qs.set('module', mod);
    try {
      const res = await fetch(`/api/admin/logs?${qs.toString()}`, { cache: 'no-store' });
      const data = await res.json();
      if (data.ok) {
        if (tab === 'activity') setActivity(data.items);
        else setAudit(data.items);
      }
    } finally {
      setLoading(false);
    }
  }, [tab, search, mod]);

  useEffect(() => {
    load();
  }, [load]);

  return (
    <AdminShell
      title="Activity & Admin Audit Logs"
      subtitle="Searchable device telemetry and every administrative action taken on shops or trials."
      actions={
        <button className="btn btn-secondary btn-sm" onClick={load} disabled={loading}>
          <RefreshCw size={14} />
          <span>Refresh</span>
        </button>
      }
    >
      <div className="tabs">
        <button className={`tab-btn ${tab === 'activity' ? 'active' : ''}`} onClick={() => setTab('activity')}>
          Shop Activity Logs
        </button>
        <button className={`tab-btn ${tab === 'audit' ? 'active' : ''}`} onClick={() => setTab('audit')}>
          Admin Audit Trail
        </button>
      </div>

      <div className="filters-bar">
        <div style={{ position: 'relative', flex: '1 1 240px', maxWidth: 380 }}>
          <Search size={15} style={{ position: 'absolute', left: 10, top: '50%', transform: 'translateY(-50%)', color: '#64748b' }} />
          <input
            className="input"
            style={{ width: '100%', paddingLeft: 32 }}
            placeholder="Search shop ID, event, device, details..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
        {tab === 'activity' && (
          <select className="select" value={mod} onChange={(e) => setMod(e.target.value)}>
            <option value="all">All Modules</option>
            <option value="general">General</option>
            <option value="document">Document</option>
            <option value="image">Image</option>
            <option value="passport">Passport Photo</option>
            <option value="aadhaar">Aadhaar</option>
            <option value="pan">PAN</option>
            <option value="ayushman">Ayushman</option>
            <option value="voter">Voter ID</option>
          </select>
        )}
      </div>

      <div className="card" style={{ padding: 0 }}>
        <div className="table-wrap">
          {tab === 'activity' ? (
            <table>
              <thead>
                <tr>
                  <th>Time</th>
                  <th>Shop</th>
                  <th>Device ID</th>
                  <th>Module</th>
                  <th>Event</th>
                  <th>Status</th>
                  <th>Details</th>
                </tr>
              </thead>
              <tbody>
                {loading ? (
                  <tr><td colSpan={7} className="empty-state">Loading logs...</td></tr>
                ) : activity.length === 0 ? (
                  <tr><td colSpan={7} className="empty-state">No activity events match the current filter.</td></tr>
                ) : (
                  activity.map((r) => (
                    <tr key={r._id}>
                      <td style={{ fontSize: 12, whiteSpace: 'nowrap' }}>{new Date(r.timestamp).toLocaleString('en-IN')}</td>
                      <td>
                        <div style={{ fontWeight: 600 }}>{r.shopName}</div>
                        <div className="mono" style={{ color: '#64748b' }}>{r.shopCode}</div>
                      </td>
                      <td className="mono">{r.deviceId}</td>
                      <td style={{ textTransform: 'capitalize' }}>{r.module}</td>
                      <td className="mono">{r.eventType}</td>
                      <td><span className={`badge badge-${r.status}`}>{r.status}</span></td>
                      <td style={{ fontSize: 12.5 }}>{r.message}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          ) : (
            <table>
              <thead>
                <tr>
                  <th>Time</th>
                  <th>Admin</th>
                  <th>Action</th>
                  <th>Target Shop</th>
                  <th>Details</th>
                </tr>
              </thead>
              <tbody>
                {loading ? (
                  <tr><td colSpan={5} className="empty-state">Loading audit logs...</td></tr>
                ) : audit.length === 0 ? (
                  <tr><td colSpan={5} className="empty-state">No audit records found.</td></tr>
                ) : (
                  audit.map((r) => (
                    <tr key={r._id}>
                      <td style={{ fontSize: 12, whiteSpace: 'nowrap' }}>{new Date(r.createdAt).toLocaleString('en-IN')}</td>
                      <td className="mono">@{r.adminUsername}</td>
                      <td className="mono">{r.action}</td>
                      <td className="mono">{r.targetShopCode || '–'}</td>
                      <td style={{ fontSize: 12.5 }}>{r.details}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          )}
        </div>
      </div>
    </AdminShell>
  );
}
