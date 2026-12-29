'use client';

import { useCallback, useEffect, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { Plus, Search, Eye, ShieldBan, CheckCircle2, Trash2, KeyRound, CalendarPlus, Ban } from 'lucide-react';
import AdminShell from '@/components/AdminShell';

interface ShopRow {
  _id: string;
  shopCode: string;
  shopName: string;
  ownerName: string;
  mobileNumber: string;
  email: string;
  address: string;
  username: string;
  status: string;
  effectiveStatus: string;
  maxDevices: number;
  activeDevices: number;
  remainingDays: number | null;
  lastOnlineAt: string | null;
  lastAppVersion: string;
  notes: string;
  trial: {
    durationDays: number;
    trialStartedAt: string | null;
    trialExpiresAt: string | null;
    status: string;
    extendedDaysTotal: number;
  } | null;
  usage: { jobs: number; pages: number; sheets: number };
  signupDeviceId?: string | null;
  hasPriorDeviceTrial?: boolean;
}

function fmtShortDate(v: string | null | undefined) {
  if (!v) return 'Pending 1st login';
  return new Date(v).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
}

export default function ShopsPage() {
  const [shops, setShops] = useState<ShopRow[]>([]);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [showCreate, setShowCreate] = useState(false);
  const [editing, setEditing] = useState<ShopRow | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const [form, setForm] = useState({
    shopName: '',
    ownerName: '',
    mobileNumber: '',
    email: '',
    address: '',
    username: '',
    password: '',
    trialDurationDays: 15,
    notes: '',
  });

  const load = useCallback(async () => {
    setLoading(true);
    const qs = new URLSearchParams();
    if (search.trim()) qs.set('search', search.trim());
    if (statusFilter !== 'all') qs.set('status', statusFilter);
    try {
      const res = await fetch(`/api/admin/shops?${qs.toString()}`, { cache: 'no-store' });
      const data = await res.json();
      if (data.ok) setShops(data.shops);
      else setError(data.error || 'Failed to fetch shops.');
    } catch {
      setError('Network error loading shops.');
    } finally {
      setLoading(false);
    }
  }, [search, statusFilter]);

  useEffect(() => {
    load();
  }, [load]);

  const handleCreate = async (e: FormEvent) => {
    e.preventDefault();
    setError('');
    setNotice('');
    const res = await fetch('/api/admin/shops', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(form),
    });
    const data = await res.json();
    if (!res.ok || !data.ok) {
      setError(data.error || 'Failed to create shop.');
      return;
    }
    setNotice(`Registered "${data.shop.shopName}" (${data.shop.shopCode}). Trial starts on first desktop login.`);
    setShowCreate(false);
    setForm({ shopName: '', ownerName: '', mobileNumber: '', email: '', address: '', username: '', password: '', trialDurationDays: 15, notes: '' });
    load();
  };

  const handleEditSave = async (e: FormEvent) => {
    e.preventDefault();
    if (!editing) return;
    setError('');
    setNotice('');
    const res = await fetch(`/api/admin/shops/${editing._id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'edit',
        shopName: editing.shopName,
        ownerName: editing.ownerName,
        mobileNumber: editing.mobileNumber,
        email: editing.email,
        address: editing.address,
        notes: editing.notes,
      }),
    });
    const data = await res.json();
    if (!res.ok || !data.ok) {
      setError(data.error || 'Update failed.');
      return;
    }
    setNotice(`Updated "${editing.shopName}".`);
    setEditing(null);
    load();
  };

  const runAction = async (shop: ShopRow, body: Record<string, unknown>, okMsg: string) => {
    setBusyId(shop._id);
    setError('');
    setNotice('');
    try {
      const res = await fetch(`/api/admin/shops/${shop._id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) setError(data.error || 'Action failed.');
      else {
        setNotice(okMsg);
        load();
      }
    } finally {
      setBusyId(null);
    }
  };

  const handleDelete = async (shop: ShopRow) => {
    if (!window.confirm(`Delete shop "${shop.shopName}" (${shop.shopCode})? Usage history logs will be preserved.`)) return;
    setBusyId(shop._id);
    setError('');
    const res = await fetch(`/api/admin/shops/${shop._id}`, { method: 'DELETE' });
    const data = await res.json();
    setBusyId(null);
    if (!res.ok || !data.ok) setError(data.error || 'Delete failed.');
    else {
      setNotice(`Deleted "${shop.shopName}". Historical usage retained.`);
      load();
    }
  };

  return (
    <AdminShell
      title="Shops & Authorized Devices"
      subtitle="Create shop logins, control 15-day trials (auto-start on first login), and manage up to 2 PCs per shop."
      actions={
        <button className="btn btn-primary btn-sm" onClick={() => setShowCreate(true)}>
          <Plus size={15} />
          <span>Register New Shop</span>
        </button>
      }
    >
      {error && <div className="alert alert-error">{error}</div>}
      {notice && <div className="alert alert-success">{notice}</div>}

      <div className="filters-bar">
        <div style={{ position: 'relative', flex: '1 1 240px', maxWidth: 360 }}>
          <Search size={15} style={{ position: 'absolute', left: 10, top: '50%', transform: 'translateY(-50%)', color: '#64748b' }} />
          <input
            className="input"
            style={{ width: '100%', paddingLeft: 32 }}
            placeholder="Search shop name, ID, owner, mobile, username..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
        <select className="select" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
          <option value="all">All Statuses</option>
          <option value="pending_approval">Pending Approval</option>
          <option value="active">Active</option>
          <option value="expired">Expired</option>
          <option value="blocked">Blocked</option>
          <option value="rejected">Rejected</option>
          <option value="revoked">Revoked</option>
        </select>
      </div>

      <div className="card" style={{ padding: 0 }}>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Shop</th>
                <th>Owner & Contact</th>
                <th>Login</th>
                <th>Status</th>
                <th>Trial Expiry</th>
                <th>Devices</th>
                <th>Usage</th>
                <th style={{ minWidth: 260 }}>Actions</th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr><td colSpan={8} className="empty-state">Loading shops...</td></tr>
              ) : shops.length === 0 ? (
                <tr><td colSpan={8} className="empty-state">No shops registered yet. Click &ldquo;Register New Shop&rdquo; to add one.</td></tr>
              ) : (
                shops.map((s) => (
                  <tr key={s._id}>
                    <td>
                      <div style={{ fontWeight: 700, color: '#071936' }}>{s.shopName}</div>
                      <div className="mono" style={{ color: '#64748b' }}>{s.shopCode}</div>
                      {s.hasPriorDeviceTrial && (
                        <span
                          className="badge badge-blocked"
                          style={{ marginTop: 4, fontSize: 10 }}
                          title="This computer previously started another trial — review before approving."
                        >
                          Prior Trial PC
                        </span>
                      )}
                    </td>
                    <td>
                      <div>{s.ownerName}</div>
                      <div style={{ fontSize: 12, color: '#64748b' }}>{s.email || s.mobileNumber}</div>
                    </td>
                    <td className="mono">{s.email || `@${s.username}`}</td>
                    <td>
                      <span className={`badge badge-${s.effectiveStatus}`}>
                        {s.effectiveStatus.replace(/_/g, ' ')}
                      </span>
                    </td>
                    <td>
                      <div style={{ fontSize: 12.5 }}>{fmtShortDate(s.trial?.trialExpiresAt)}</div>
                      <div style={{ fontSize: 11.5, color: '#64748b' }}>
                        {s.remainingDays === null ? `${s.trial?.durationDays ?? 15}d pending` : `${s.remainingDays} day(s) left`}
                      </div>
                    </td>
                    <td>
                      <span className="mono">{s.activeDevices}/{s.maxDevices}</span>
                    </td>
                    <td>
                      <div style={{ fontSize: 12 }}>{s.usage.jobs} jobs</div>
                      <div style={{ fontSize: 11.5, color: '#64748b' }}>{s.usage.sheets} sheets</div>
                    </td>
                    <td>
                      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                        <Link href={`/shops/${s._id}`} className="btn btn-secondary btn-sm" title="View report & devices">
                          <Eye size={13} />
                          <span>Report</span>
                        </Link>
                        {s.effectiveStatus === 'pending_approval' && (
                          <>
                            <button
                              className="btn btn-success btn-sm"
                              disabled={busyId === s._id}
                              onClick={() => runAction(s, { action: 'approve' }, `Approved "${s.shopName}". 15-day trial starts on first login.`)}
                            >
                              Approve
                            </button>
                            <button
                              className="btn btn-danger btn-sm"
                              disabled={busyId === s._id}
                              onClick={() => {
                                const reason = window.prompt(`Reason for rejecting "${s.shopName}" (optional):`, '') || '';
                                runAction(s, { action: 'reject', reason }, `Rejected "${s.shopName}".`);
                              }}
                            >
                              Reject
                            </button>
                          </>
                        )}
                        <button className="btn btn-secondary btn-sm" onClick={() => setEditing(s)} disabled={busyId === s._id}>
                          Edit
                        </button>
                        <button
                          className="btn btn-secondary btn-sm"
                          disabled={busyId === s._id}
                          title="Extend trial"
                          onClick={() => {
                            const val = window.prompt('Add how many extra trial days?', '7');
                            if (!val) return;
                            const n = Number(val);
                            if (!Number.isInteger(n) || n < 1 || n > 365) return;
                            const reason = window.prompt('Reason (recorded in audit log):', 'Extended testing period') || '';
                            runAction(s, { action: 'extend_trial', extendDays: n, reason }, `Extended "${s.shopName}" by ${n} day(s).`);
                          }}
                        >
                          <CalendarPlus size={13} />
                        </button>
                        <button
                          className="btn btn-secondary btn-sm"
                          disabled={busyId === s._id}
                          title="Reset password"
                          onClick={() => {
                            const pwd = window.prompt(`New password for ${s.email || s.username} (min 8 chars):`);
                            if (!pwd || pwd.length < 8) {
                              if (pwd) setError('Password must be at least 8 characters.');
                              return;
                            }
                            runAction(s, { action: 'reset_password', newPassword: pwd }, `Password reset for ${s.email || s.username}.`);
                          }}
                        >
                          <KeyRound size={13} />
                        </button>
                        {s.effectiveStatus === 'blocked' || s.effectiveStatus === 'revoked' ? (
                          <button
                            className="btn btn-success btn-sm"
                            disabled={busyId === s._id}
                            title="Activate shop"
                            onClick={() => runAction(s, { action: 'activate' }, `Activated "${s.shopName}".`)}
                          >
                            <CheckCircle2 size={13} />
                          </button>
                        ) : (
                          <button
                            className="btn btn-warn btn-sm"
                            disabled={busyId === s._id}
                            title="Temporarily block"
                            onClick={() => runAction(s, { action: 'block', reason: 'Admin pause' }, `Temporarily blocked "${s.shopName}".`)}
                          >
                            <ShieldBan size={13} />
                          </button>
                        )}
                        {s.effectiveStatus !== 'revoked' && (
                          <button
                            className="btn btn-danger btn-sm"
                            disabled={busyId === s._id}
                            title="Permanently revoke access"
                            onClick={() => {
                              if (window.confirm(`Permanently revoke access for "${s.shopName}"?`)) {
                                runAction(s, { action: 'revoke', reason: 'Revoked by admin' }, `Revoked "${s.shopName}".`);
                              }
                            }}
                          >
                            <Ban size={13} />
                          </button>
                        )}
                        <button
                          className="btn btn-secondary btn-sm"
                          disabled={busyId === s._id}
                          title="Delete shop account"
                          onClick={() => handleDelete(s)}
                        >
                          <Trash2 size={13} color="#b91c1c" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {showCreate && (
        <div className="modal-backdrop">
          <div className="modal-box">
            <h2 style={{ margin: '0 0 6px', fontSize: 18, color: '#071936' }}>Register New Testing Shop</h2>
            <p style={{ margin: '0 0 16px', fontSize: 12.5, color: '#64748b' }}>
              The trial timer starts strictly on the shop&rsquo;s <strong>first successful desktop login</strong>.
            </p>
            <form onSubmit={handleCreate} className="form-grid">
              <div className="form-field">
                <label>Shop Name *</label>
                <input className="input" required value={form.shopName} onChange={(e) => setForm({ ...form, shopName: e.target.value })} />
              </div>
              <div className="form-field">
                <label>Owner Name *</label>
                <input className="input" required value={form.ownerName} onChange={(e) => setForm({ ...form, ownerName: e.target.value })} />
              </div>
              <div className="form-field">
                <label>Mobile Number *</label>
                <input className="input" required value={form.mobileNumber} onChange={(e) => setForm({ ...form, mobileNumber: e.target.value })} />
              </div>
              <div className="form-field">
                <label>Email (Optional)</label>
                <input className="input" type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />
              </div>
              <div className="form-field full">
                <label>Shop Address *</label>
                <input className="input" required value={form.address} onChange={(e) => setForm({ ...form, address: e.target.value })} />
              </div>
              <div className="form-field">
                <label>Username *</label>
                <input className="input" required pattern="[a-zA-Z0-9._-]+" value={form.username} onChange={(e) => setForm({ ...form, username: e.target.value })} placeholder="e.g. shree_xerox" />
              </div>
              <div className="form-field">
                <label>Temporary Password *</label>
                <input className="input" type="text" required minLength={6} value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} placeholder="Min 6 characters" />
              </div>
              <div className="form-field">
                <label>Trial Duration (Days)</label>
                <input className="input" type="number" min={1} max={365} value={form.trialDurationDays} onChange={(e) => setForm({ ...form, trialDurationDays: Number(e.target.value) || 15 })} />
              </div>
              <div className="form-field">
                <label>Notes</label>
                <input className="input" value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} placeholder="Optional" />
              </div>
              <div className="form-field full" style={{ flexDirection: 'row', justifyContent: 'flex-end', gap: 10, marginTop: 8 }}>
                <button type="button" className="btn btn-secondary" onClick={() => setShowCreate(false)}>Cancel</button>
                <button type="submit" className="btn btn-primary">Create Shop Account</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {editing && (
        <div className="modal-backdrop">
          <div className="modal-box">
            <h2 style={{ margin: '0 0 14px', fontSize: 18, color: '#071936' }}>Edit Shop ({editing.shopCode})</h2>
            <form onSubmit={handleEditSave} className="form-grid">
              <div className="form-field">
                <label>Shop Name *</label>
                <input className="input" required value={editing.shopName} onChange={(e) => setEditing({ ...editing, shopName: e.target.value })} />
              </div>
              <div className="form-field">
                <label>Owner Name *</label>
                <input className="input" required value={editing.ownerName} onChange={(e) => setEditing({ ...editing, ownerName: e.target.value })} />
              </div>
              <div className="form-field">
                <label>Mobile *</label>
                <input className="input" required value={editing.mobileNumber} onChange={(e) => setEditing({ ...editing, mobileNumber: e.target.value })} />
              </div>
              <div className="form-field">
                <label>Email</label>
                <input className="input" type="email" value={editing.email} onChange={(e) => setEditing({ ...editing, email: e.target.value })} />
              </div>
              <div className="form-field full">
                <label>Address *</label>
                <input className="input" required value={editing.address} onChange={(e) => setEditing({ ...editing, address: e.target.value })} />
              </div>
              <div className="form-field full">
                <label>Notes</label>
                <input className="input" value={editing.notes || ''} onChange={(e) => setEditing({ ...editing, notes: e.target.value })} />
              </div>
              <div className="form-field full" style={{ flexDirection: 'row', justifyContent: 'flex-end', gap: 10, marginTop: 8 }}>
                <button type="button" className="btn btn-secondary" onClick={() => setEditing(null)}>Cancel</button>
                <button type="submit" className="btn btn-primary">Save Changes</button>
              </div>
            </form>
          </div>
        </div>
      )}
    </AdminShell>
  );
}
