'use client';

import { useEffect, useState, type FormEvent } from 'react';
import { ShieldCheck, KeyRound } from 'lucide-react';
import AdminShell from '@/components/AdminShell';

export default function SettingsPage() {
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [pubInfo, setPubInfo] = useState<{
    publicKeyPem: string;
    prefix: string;
    policy: {
      defaultTrialDays: number;
      onlineCheckIntervalHours: number;
      offlineGracePeriodHours: number;
      maxDevicesPerShop: number;
    };
  } | null>(null);

  useEffect(() => {
    fetch('/api/desktop/public-key')
      .then((r) => r.json())
      .then((d) => {
        if (d.ok) setPubInfo(d);
      })
      .catch(() => {});
  }, []);

  const handleChangePassword = async (e: FormEvent) => {
    e.preventDefault();
    setError('');
    setNotice('');
    if (newPassword !== confirmPassword) {
      setError('New password and confirm password do not match.');
      return;
    }
    setSaving(true);
    try {
      const res = await fetch('/api/admin/change-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ currentPassword, newPassword }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        setError(data.error || 'Could not change password.');
      } else {
        setNotice('Administrator password updated successfully.');
        setCurrentPassword('');
        setNewPassword('');
        setConfirmPassword('');
      }
    } finally {
      setSaving(false);
    }
  };

  return (
    <AdminShell
      title="Admin Settings & Security Policy"
      subtitle="Manage your super admin password and inspect the active Ed25519 desktop lease policy."
    >
      <div className="charts-grid">
        <div className="card">
          <h2 className="card-title" style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 14 }}>
            <KeyRound size={16} />
            <span>Change Admin Password</span>
          </h2>
          {error && <div className="alert alert-error">{error}</div>}
          {notice && <div className="alert alert-success">{notice}</div>}
          <form onSubmit={handleChangePassword} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <div className="form-field">
              <label>Current Password</label>
              <input className="input" type="password" required value={currentPassword} onChange={(e) => setCurrentPassword(e.target.value)} />
            </div>
            <div className="form-field">
              <label>New Password (min 8 characters)</label>
              <input className="input" type="password" required minLength={8} value={newPassword} onChange={(e) => setNewPassword(e.target.value)} />
            </div>
            <div className="form-field">
              <label>Confirm New Password</label>
              <input className="input" type="password" required minLength={8} value={confirmPassword} onChange={(e) => setConfirmPassword(e.target.value)} />
            </div>
            <button type="submit" className="btn btn-primary" disabled={saving}>
              {saving ? 'Updating...' : 'Update Password'}
            </button>
          </form>
        </div>

        <div className="card">
          <h2 className="card-title" style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 14 }}>
            <ShieldCheck size={16} />
            <span>Active Trial Lease Policy</span>
          </h2>
          {pubInfo ? (
            <>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10, fontSize: 13, marginBottom: 14 }}>
                <div className="card" style={{ padding: 12 }}>
                  <div className="kpi-label">Default Trial</div>
                  <div style={{ fontWeight: 800, fontSize: 18, marginTop: 4 }}>{pubInfo.policy.defaultTrialDays} days</div>
                </div>
                <div className="card" style={{ padding: 12 }}>
                  <div className="kpi-label">Max PCs / Shop</div>
                  <div style={{ fontWeight: 800, fontSize: 18, marginTop: 4 }}>{pubInfo.policy.maxDevicesPerShop}</div>
                </div>
                <div className="card" style={{ padding: 12 }}>
                  <div className="kpi-label">Online Check</div>
                  <div style={{ fontWeight: 800, fontSize: 18, marginTop: 4 }}>Every {pubInfo.policy.onlineCheckIntervalHours}h</div>
                </div>
                <div className="card" style={{ padding: 12 }}>
                  <div className="kpi-label">Offline Grace</div>
                  <div style={{ fontWeight: 800, fontSize: 18, marginTop: 4 }}>{pubInfo.policy.offlineGracePeriodHours}h max</div>
                </div>
              </div>
              <div className="form-field">
                <label>Embedded Desktop Ed25519 Public Key ({pubInfo.prefix})</label>
                <textarea className="textarea mono" readOnly rows={5} value={pubInfo.publicKeyPem} />
              </div>
            </>
          ) : (
            <div className="empty-state">Loading key policy...</div>
          )}
        </div>
      </div>
    </AdminShell>
  );
}
