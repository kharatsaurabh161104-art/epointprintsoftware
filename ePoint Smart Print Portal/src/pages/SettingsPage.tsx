import React, { useEffect, useState } from 'react';
import { KeyRound, RefreshCw, Save, ShieldCheck } from 'lucide-react';
import type { AppSettings, LicenseStatusInfo, PrinterInfo, PrintQualityMode, TrialAuthStatusInfo } from '../types';
import type { ToastType } from '../hooks/useToast';

interface SettingsPageProps {
  settings: AppSettings;
  printers: PrinterInfo[];
  licenseStatus: LicenseStatusInfo | null;
  trialStatus: TrialAuthStatusInfo | null;
  onLicenseStatusChange: (status: LicenseStatusInfo) => void;
  onTrialStatusChange: (status: TrialAuthStatusInfo) => void;
  onSaveSettings: (partial: Partial<AppSettings>) => Promise<AppSettings>;
  onNotify: (type: ToastType, title: string, message?: string) => void;
}

export const SettingsPage: React.FC<SettingsPageProps> = ({
  settings,
  printers,
  licenseStatus,
  trialStatus,
  onLicenseStatusChange,
  onTrialStatusChange,
  onSaveSettings,
  onNotify,
}) => {
  const [draft, setDraft] = useState<AppSettings>(settings);
  const [saving, setSaving] = useState(false);
  const [verifyingLicense, setVerifyingLicense] = useState(false);
  const [checkingTrial, setCheckingTrial] = useState(false);

  useEffect(() => {
    setDraft(settings);
  }, [settings]);

  const handleSave = async () => {
    setSaving(true);
    try {
      await onSaveSettings(draft);
      onNotify('success', 'Settings saved', 'Preferences persisted to local SQLite database.');
    } catch (err) {
      onNotify('error', 'Failed to save settings', err instanceof Error ? err.message : undefined);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="page-container" style={{ maxWidth: 920 }}>
      <div className="card" style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
        <div className="card-header" style={{ marginBottom: 0 }}>
          <div>
            <h2 className="card-title">Printer & Rendering Defaults</h2>
            <div className="card-subtitle">Applied only as initial defaults for newly uploaded documents</div>
          </div>
        </div>

        <div className="grid-2">
          <div className="field">
            <span className="field-label">Default PDF Printer</span>
            <select
              className="select"
              value={draft.defaultPdfPrinter}
              onChange={(e) => setDraft((d) => ({ ...d, defaultPdfPrinter: e.target.value }))}
            >
              <option value="">Auto (Windows Default / First Ready)</option>
              {printers.map((p) => (
                <option key={p.name} value={p.name}>
                  {p.name} {p.supportsDuplex ? '(Duplex)' : '(Simplex)'}
                </option>
              ))}
            </select>
          </div>

          <div className="field">
            <span className="field-label">Default Image Printer</span>
            <select
              className="select"
              value={draft.defaultImagePrinter}
              onChange={(e) => setDraft((d) => ({ ...d, defaultImagePrinter: e.target.value }))}
            >
              <option value="">Auto (Windows Default / First Ready)</option>
              {printers.map((p) => (
                <option key={p.name} value={p.name}>
                  {p.name} {p.supportsColor ? '(Color)' : '(Mono)'}
                </option>
              ))}
            </select>
          </div>

          <div className="field">
            <span className="field-label">Default Image Paper Size</span>
            <select
              className="select"
              value={draft.defaultImagePaperSize}
              onChange={(e) => setDraft((d) => ({ ...d, defaultImagePaperSize: e.target.value }))}
            >
              <option value="A4">A4</option>
              <option value="A5">A5</option>
              <option value="4×6 in">4×6 in</option>
              <option value="5×7 in">5×7 in</option>
              <option value="Letter">Letter</option>
              <option value="Legal">Legal</option>
              <option value="A3">A3</option>
            </select>
          </div>

          <div className="field">
            <span className="field-label">Print Quality (Global Default)</span>
            <select
              className="select"
              value={draft.printQuality}
              onChange={(e) => setDraft((d) => ({ ...d, printQuality: e.target.value as PrintQualityMode }))}
            >
              <option value="maximum">Maximum Quality (Default — Highest Driver &amp; Source Detail)</option>
              <option value="high">High Quality (Up to 600 DPI / Driver Limit)</option>
              <option value="standard">Standard Quality (Up to 300 DPI — Faster Spooling)</option>
            </select>
            <div className="muted" style={{ fontSize: 11.5, marginTop: 4 }}>
              Applies globally to PDF, Image, Passport Photo, Aadhaar, PAN, and future card modules. No 300 DPI ceiling: uses lossless intermediates and each printer&apos;s highest driver-reported resolution.
            </div>
          </div>

          <div className="field">
            <span className="field-label">Fallback Render DPI (If Driver Omits Numeric DPI)</span>
            <select
              className="select"
              value={draft.pdfRenderDpi}
              onChange={(e) => setDraft((d) => ({ ...d, pdfRenderDpi: Number(e.target.value) }))}
            >
              <option value={300}>300 DPI</option>
              <option value={600}>600 DPI (Recommended Fallback)</option>
              <option value={1200}>1200 DPI (Ultra High — Driver Dependent)</option>
            </select>
            <div className="muted" style={{ fontSize: 11.5, marginTop: 4 }}>
              Retained for legacy compatibility. Printers that report real resolutions (e.g. 600, 1200 DPI+) use their actual driver capability automatically.
            </div>
          </div>
        </div>
      </div>

      <div className="card">
        <h2 className="card-title" style={{ marginBottom: 8 }}>Safety & Reliability</h2>

        <div className="toggle-row">
          <div>
            <div className="fw-bold">Prevent accidental duplicate submissions</div>
            <div className="muted" style={{ fontSize: 12 }}>
              Warns if the exact same file, sequence, printer, and settings are submitted twice within the guard window.
            </div>
          </div>
          <input
            type="checkbox"
            className="checkbox"
            checked={draft.duplicateGuardEnabled}
            onChange={(e) => setDraft((d) => ({ ...d, duplicateGuardEnabled: e.target.checked }))}
          />
        </div>

        <div className="toggle-row">
          <div>
            <div className="fw-bold">Duplicate guard window (seconds)</div>
            <div className="muted" style={{ fontSize: 12 }}>How long identical jobs trigger a confirmation prompt.</div>
          </div>
          <input
            type="number"
            min={5}
            max={3600}
            className="input"
            style={{ width: 96, textAlign: 'center' }}
            value={draft.duplicateGuardWindowSec}
            onChange={(e) =>
              setDraft((d) => ({
                ...d,
                duplicateGuardWindowSec: Math.max(5, Math.min(3600, Number.parseInt(e.target.value, 10) || 60)),
              }))
            }
          />
        </div>

        <div className="toggle-row">
          <div>
            <div className="fw-bold">Confirm before clearing print queues</div>
            <div className="muted" style={{ fontSize: 12 }}>
              Prevents accidental clearing of uploaded PDF or image queues during busy shop hours.
            </div>
          </div>
          <input
            type="checkbox"
            className="checkbox"
            checked={draft.confirmBeforeClearQueue}
            onChange={(e) => setDraft((d) => ({ ...d, confirmBeforeClearQueue: e.target.checked }))}
          />
        </div>

        <div className="toggle-row">
          <div>
            <div className="fw-bold">Automatically delete temporary print files</div>
            <div className="muted" style={{ fontSize: 12 }}>
              Removes temporary image-sequence layout PDFs immediately after the Windows Spooler receives the job.
            </div>
          </div>
          <input
            type="checkbox"
            className="checkbox"
            checked={draft.autoCleanTempFiles}
            onChange={(e) => setDraft((d) => ({ ...d, autoCleanTempFiles: e.target.checked }))}
          />
        </div>

        <div className="toggle-row">
          <div>
            <div className="fw-bold">Allow spooling to offline printers</div>
            <div className="muted" style={{ fontSize: 12 }}>
              When disabled (recommended), ePoint blocks printing to disconnected printers and reports an explicit error.
            </div>
          </div>
          <input
            type="checkbox"
            className="checkbox"
            checked={draft.allowOfflineSpooling}
            onChange={(e) => setDraft((d) => ({ ...d, allowOfflineSpooling: e.target.checked }))}
          />
        </div>
      </div>

      <div className="card" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        <div className="card-header" style={{ marginBottom: 0 }}>
          <div>
            <h2 className="card-title" style={{ display: 'inline-flex', alignItems: 'center', gap: 7 }}>
              <KeyRound size={16} /> License &amp; Activation
            </h2>
            <div className="card-subtitle">
              {!licenseStatus || licenseStatus.state === 'testing_disabled'
                ? 'Temporary Testing Mode — activation and license checks are disabled'
                : licenseStatus.mode === 'offline_permanent'
                  ? 'Permanent Offline Activation (valid locally; not remotely revocable)'
                  : 'Online Revocable Activation (7-day check · 30-day offline grace period)'}
            </div>
          </div>
          <span
            className={`badge ${
              !licenseStatus || licenseStatus.state === 'testing_disabled'
                ? 'badge-info'
                : licenseStatus.state === 'active'
                  ? 'badge-success'
                  : 'badge-warning'
            }`}
          >
            {!licenseStatus || licenseStatus.state === 'testing_disabled'
              ? 'Testing Build'
              : licenseStatus.state === 'active'
                ? 'Active'
                : licenseStatus.state === 'grace'
                  ? 'Offline Grace'
                  : licenseStatus.state}
          </span>
        </div>
        {!licenseStatus || licenseStatus.state === 'testing_disabled' ? (
          <div className="muted" style={{ fontSize: 12.5, lineHeight: 1.55 }}>
            All modules, printing, PDF/image processing, and exports work offline without an Activation Key in this temporary testing version. Existing user data and settings remain untouched, and the licensing subsystem is kept separate so it can be re-enabled in a future release.
          </div>
        ) : (
          <>
            <div className="kv-grid" style={{ gridTemplateColumns: '140px 1fr', fontSize: 12.5 }}>
              <div className="kv-key">Device ID</div>
              <div className="kv-val mono">{licenseStatus.deviceId}</div>
              <div className="kv-key">License Key</div>
              <div className="kv-val mono">{licenseStatus.keyHint || 'Signed Token'}</div>
              <div className="kv-key">Expiry</div>
              <div className="kv-val">{licenseStatus.expiresAt ? licenseStatus.expiresAt.slice(0, 10) : 'No expiry'}</div>
              <div className="kv-key">Last Verified</div>
              <div className="kv-val">{licenseStatus.lastVerifiedAt ? new Date(licenseStatus.lastVerifiedAt).toLocaleString() : '—'}</div>
              {licenseStatus.graceDaysRemaining !== null && licenseStatus.graceDaysRemaining !== undefined && (
                <>
                  <div className="kv-key">Offline Grace</div>
                  <div className="kv-val">{licenseStatus.graceDaysRemaining} day(s) remaining</div>
                </>
              )}
            </div>
            <div className="row wrap" style={{ gap: 8 }}>
              {licenseStatus.mode !== 'offline_permanent' && (
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  disabled={verifyingLicense}
                  onClick={() => {
                    setVerifyingLicense(true);
                    void window.epoint
                      .verifyLicenseNow()
                      .then((res) => {
                        onLicenseStatusChange(res.status);
                        if (res.ok) onNotify('success', 'License verified', 'Online verification succeeded.');
                        else onNotify('warning', 'Verification notice', res.error || res.status.message);
                      })
                      .finally(() => setVerifyingLicense(false));
                  }}
                >
                  <RefreshCw size={13} className={verifyingLicense ? 'spin' : ''} /> Re-verify Now
                </button>
              )}
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => {
                  if (!window.confirm('Deactivate this device locally and return to the activation screen?')) return;
                  void window.epoint.deactivateLicense().then(onLicenseStatusChange);
                }}
              >
                Change / Deactivate Key
              </button>
            </div>
          </>
        )}
      </div>

      {trialStatus && trialStatus.enabled && (
        <div className="card" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div className="card-header" style={{ marginBottom: 0 }}>
            <div>
              <h2 className="card-title">Testing Shop Account (15-Day Trial)</h2>
              <div className="card-subtitle">
                Connected to ePoint Trial Admin · 6-hour online check · 12-hour offline grace
              </div>
            </div>
            <span className={`badge ${trialStatus.state === 'active' ? 'badge-success' : 'badge-warning'}`}>
              {trialStatus.state === 'grace' ? 'Offline Grace' : trialStatus.state}
            </span>
          </div>
          <div className="kv-grid" style={{ gridTemplateColumns: '140px 1fr', fontSize: 12.5 }}>
            <div className="kv-key">Shop</div>
            <div className="kv-val">{trialStatus.shopName || '—'} ({trialStatus.shopCode || '—'})</div>
            <div className="kv-key">Username</div>
            <div className="kv-val mono">@{trialStatus.username || '—'}</div>
            <div className="kv-key">Remaining Days</div>
            <div className="kv-val">{trialStatus.remainingDays ?? '—'} day(s)</div>
            <div className="kv-key">Trial Expiry</div>
            <div className="kv-val">{trialStatus.trialExpiresAt ? new Date(trialStatus.trialExpiresAt).toLocaleString() : '—'}</div>
            <div className="kv-key">Device ID</div>
            <div className="kv-val mono">{trialStatus.deviceId}</div>
          </div>
          <div className="row wrap" style={{ gap: 8 }}>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              disabled={checkingTrial}
              onClick={() => {
                setCheckingTrial(true);
                void window.epoint
                  .verifyTrialNow()
                  .then((res) => {
                    onTrialStatusChange(res.status);
                    if (res.ok) onNotify('success', 'Trial verified', res.status.message);
                    else onNotify('warning', 'Verification notice', res.error || res.status.message);
                  })
                  .finally(() => setCheckingTrial(false));
              }}
            >
              <RefreshCw size={13} className={checkingTrial ? 'spin' : ''} /> Sync Status Now
            </button>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() => {
                if (!window.confirm('Sign out of this shop account on this computer?')) return;
                void window.epoint.logoutShop().then(onTrialStatusChange);
              }}
            >
              Sign Out Shop
            </button>
          </div>
        </div>
      )}

      <div className="alert alert-success">
        <ShieldCheck size={17} style={{ flexShrink: 0, marginTop: 1 }} />
        <span>
          <strong>100% Local & Private:</strong> All print processing, PDF previews, image layout, and SQLite history stay strictly on this Windows PC. Zero documents are uploaded to external servers.
        </span>
      </div>

      <div className="row" style={{ justifyContent: 'flex-end' }}>
        <button type="button" className="btn btn-primary btn-lg" disabled={saving} onClick={() => void handleSave()}>
          <Save size={16} /> {saving ? 'Saving...' : 'Save Settings'}
        </button>
      </div>
    </div>
  );
};
