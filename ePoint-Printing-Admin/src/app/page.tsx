'use client';

import { useCallback, useEffect, useState } from 'react';
import {
  Store,
  CheckCircle2,
  Clock,
  ShieldBan,
  Monitor,
  Printer,
  FileText,
  Layers,
  RefreshCw,
} from 'lucide-react';
import {
  ResponsiveContainer,
  AreaChart,
  Area,
  BarChart,
  Bar,
  PieChart,
  Pie,
  Cell,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend,
} from 'recharts';
import AdminShell from '@/components/AdminShell';

interface DashboardPayload {
  summary: {
    totalShops: number;
    activeTrialShops: number;
    pendingApprovalShops?: number;
    expiredShops: number;
    blockedShops: number;
    authorizedDevices: number;
    totalJobs: number;
    totalPages: number;
    totalSheets: number;
  };
  charts: {
    daily: Array<{ date: string; jobs: number; pages: number; sheets: number }>;
    shopWise: Array<{ shopId: string; shopName: string; jobs: number; pages: number; sheets: number }>;
    moduleWise: Array<{ module: string; jobs: number; pages: number; sheets: number }>;
    formatDist: Array<{ format: string; count: number }>;
    statusDist: Array<{ name: string; value: number }>;
  };
  shops: Array<{ _id: string; shopName: string; shopCode: string }>;
}

const PIE_COLORS = ['#0057d9', '#0f766e', '#d97706', '#dc2626', '#7c3aed', '#0284c7', '#475569'];

export default function DashboardPage() {
  const [range, setRange] = useState<'all' | 'today' | '7d' | '15d' | 'custom'>('15d');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [shopId, setShopId] = useState('all');
  const [mod, setMod] = useState('all');
  const [data, setData] = useState<DashboardPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    const qs = new URLSearchParams();
    qs.set('range', range);
    if (range === 'custom') {
      if (from) qs.set('from', from);
      if (to) qs.set('to', to);
    }
    if (shopId !== 'all') qs.set('shopId', shopId);
    if (mod !== 'all') qs.set('module', mod);

    try {
      const res = await fetch(`/api/admin/dashboard?${qs.toString()}`, { cache: 'no-store' });
      const json = await res.json();
      if (!res.ok || !json.ok) {
        setError(json.error || 'Failed to load dashboard.');
      } else {
        setData(json);
      }
    } catch {
      setError('Could not connect to dashboard API.');
    } finally {
      setLoading(false);
    }
  }, [range, from, to, shopId, mod]);

  useEffect(() => {
    load();
  }, [load]);

  const s = data?.summary;
  const kpis = [
    { label: 'Total Registered Shops', value: s?.totalShops ?? '–', icon: Store, bg: '#e8f1ff', fg: '#0057d9' },
    { label: 'Pending Approval', value: s?.pendingApprovalShops ?? '–', icon: Clock, bg: '#ede9fe', fg: '#6d28d9' },
    { label: 'Active Trial Shops', value: s?.activeTrialShops ?? '–', icon: CheckCircle2, bg: '#e6f7f5', fg: '#0f766e' },
    { label: 'Expired Shops', value: s?.expiredShops ?? '–', icon: Clock, bg: '#fef3c7', fg: '#b45309' },
    { label: 'Blocked / Revoked', value: s?.blockedShops ?? '–', icon: ShieldBan, bg: '#fee2e2', fg: '#b91c1c' },
    { label: 'Authorized Computers', value: s?.authorizedDevices ?? '–', icon: Monitor, bg: '#ede9fe', fg: '#6d28d9' },
    { label: 'Total Print Jobs', value: s?.totalJobs ?? '–', icon: Printer, bg: '#e0f2fe', fg: '#0369a1' },
    { label: 'Total Pages', value: s?.totalPages ?? '–', icon: FileText, bg: '#f1f5f9', fg: '#334155' },
    { label: 'Total Physical Sheets', value: s?.totalSheets ?? '–', icon: Layers, bg: '#dcfce7', fg: '#15803d' },
  ];

  return (
    <AdminShell
      title="Testing Fleet Dashboard"
      subtitle="Aggregated metadata only — no customer documents or personal IDs are ever uploaded."
      actions={
        <button className="btn btn-secondary btn-sm" onClick={load} disabled={loading}>
          <RefreshCw size={14} />
          <span>{loading ? 'Refreshing...' : 'Refresh'}</span>
        </button>
      }
    >
      <div className="filters-bar">
        <select className="select" value={range} onChange={(e) => setRange(e.target.value as typeof range)}>
          <option value="today">Today</option>
          <option value="7d">Last 7 Days</option>
          <option value="15d">Last 15 Days</option>
          <option value="all">All Time</option>
          <option value="custom">Custom Date Range</option>
        </select>

        {range === 'custom' && (
          <>
            <input className="input" type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
            <input className="input" type="date" value={to} onChange={(e) => setTo(e.target.value)} />
          </>
        )}

        <select className="select" value={shopId} onChange={(e) => setShopId(e.target.value)}>
          <option value="all">All Shops</option>
          {(data?.shops || []).map((sh) => (
            <option key={sh._id} value={sh._id}>
              {sh.shopName} ({sh.shopCode})
            </option>
          ))}
        </select>

        <select className="select" value={mod} onChange={(e) => setMod(e.target.value)}>
          <option value="all">All Modules</option>
          <option value="document">Document Printing</option>
          <option value="image">Image Printing</option>
          <option value="passport">Passport Photo</option>
          <option value="aadhaar">Aadhaar Card</option>
          <option value="pan">PAN Card</option>
          <option value="ayushman">Ayushman Card</option>
          <option value="voter">Voter ID Card</option>
        </select>
      </div>

      {error && <div className="alert alert-error">{error}</div>}

      <section className="kpi-grid">
        {kpis.map((k) => {
          const Icon = k.icon;
          return (
            <div key={k.label} className="kpi-card">
              <div>
                <div className="kpi-label">{k.label}</div>
                <div className="kpi-value">{k.value}</div>
              </div>
              <div className="kpi-icon" style={{ background: k.bg, color: k.fg }}>
                <Icon size={20} />
              </div>
            </div>
          );
        })}
      </section>

      <section className="charts-grid">
        <div className="card span-2">
          <div className="card-header">
            <h2 className="card-title">Daily Printing Activity (Jobs & Physical Sheets)</h2>
          </div>
          {!data || data.charts.daily.length === 0 ? (
            <div className="empty-state">No printing activity in the selected window yet.</div>
          ) : (
            <ResponsiveContainer width="100%" height={270}>
              <AreaChart data={data.charts.daily}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                <XAxis dataKey="date" fontSize={12} />
                <YAxis fontSize={12} />
                <Tooltip />
                <Legend />
                <Area type="monotone" dataKey="sheets" name="Physical Sheets" stroke="#0057d9" fill="#bfdbfe" />
                <Area type="monotone" dataKey="jobs" name="Print Jobs" stroke="#0f766e" fill="#99f6e4" />
              </AreaChart>
            </ResponsiveContainer>
          )}
        </div>

        <div className="card">
          <div className="card-header">
            <h2 className="card-title">Shop-wise Usage (Sheets)</h2>
          </div>
          {!data || data.charts.shopWise.length === 0 ? (
            <div className="empty-state">No shop usage data yet.</div>
          ) : (
            <ResponsiveContainer width="100%" height={260}>
              <BarChart data={data.charts.shopWise} layout="vertical" margin={{ left: 20 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                <XAxis type="number" fontSize={12} />
                <YAxis type="category" dataKey="shopName" width={110} fontSize={11} />
                <Tooltip />
                <Bar dataKey="sheets" name="Physical Sheets" fill="#0057d9" radius={[0, 4, 4, 0]} />
              </BarChart>
            </ResponsiveContainer>
          )}
        </div>

        <div className="card">
          <div className="card-header">
            <h2 className="card-title">Module-wise Usage (Jobs)</h2>
          </div>
          {!data || data.charts.moduleWise.length === 0 ? (
            <div className="empty-state">No module data yet.</div>
          ) : (
            <ResponsiveContainer width="100%" height={260}>
              <BarChart data={data.charts.moduleWise}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                <XAxis dataKey="module" fontSize={12} />
                <YAxis fontSize={12} />
                <Tooltip />
                <Legend />
                <Bar dataKey="jobs" name="Jobs" fill="#0d2752" radius={[4, 4, 0, 0]} />
                <Bar dataKey="sheets" name="Sheets" fill="#0057d9" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          )}
        </div>

        <div className="card">
          <div className="card-header">
            <h2 className="card-title">Document Format Distribution</h2>
          </div>
          {!data || data.charts.formatDist.length === 0 ? (
            <div className="empty-state">No format data yet.</div>
          ) : (
            <ResponsiveContainer width="100%" height={250}>
              <PieChart>
                <Pie data={data.charts.formatDist} dataKey="count" nameKey="format" outerRadius={88} label>
                  {data.charts.formatDist.map((item, idx) => (
                    <Cell key={item.format} fill={PIE_COLORS[idx % PIE_COLORS.length]} />
                  ))}
                </Pie>
                <Tooltip />
                <Legend />
              </PieChart>
            </ResponsiveContainer>
          )}
        </div>

        <div className="card">
          <div className="card-header">
            <h2 className="card-title">Job Status Breakdown (Spooler Truth)</h2>
          </div>
          {!data || data.charts.statusDist.every((x) => x.value === 0) ? (
            <div className="empty-state">No jobs submitted yet.</div>
          ) : (
            <ResponsiveContainer width="100%" height={250}>
              <PieChart>
                <Pie data={data.charts.statusDist} dataKey="value" nameKey="name" outerRadius={88} label>
                  {data.charts.statusDist.map((item, idx) => (
                    <Cell key={item.name} fill={['#0f766e', '#0057d9', '#dc2626', '#64748b'][idx % 4]} />
                  ))}
                </Pie>
                <Tooltip />
                <Legend />
              </PieChart>
            </ResponsiveContainer>
          )}
        </div>
      </section>
    </AdminShell>
  );
}
