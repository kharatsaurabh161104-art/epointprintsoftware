import React, { useState } from 'react';
import {
  AlertTriangle,
  Check,
  Copy,
  KeyRound,
  Loader2,
  Server,
  ShieldCheck,
  WifiOff,
} from 'lucide-react';
import type { LicenseStatusInfo } from '../types';

interface ActivationPageProps {
  logoDataUrl: string | null;
  status: LicenseStatusInfo;
  appVersion?: string;
  onActivated: (nextStatus: LicenseStatusInfo) => void;
  onExit: () => void;
}

const STATE_LABEL: Record<LicenseStatusInfo['state'], { text: string; badgeClass: string }> = {
  testing_disabled: { text: 'Testing Mode', badgeClass: 'badge-info' },
  unactivated: { text: 'Activation Required', badgeClass: 'badge-warning' },
  active: { text: 'Active', badgeClass: 'badge-success' },
  grace: { text: 'Offline Grace', badgeClass: 'badge-warning' },
  grace_expired: { text: 'Re-verification Required', badgeClass: 'badge-danger' },
  revoked: { text: 'License Revoked', badgeClass: 'badge-danger' },
  device_reset: { text: 'Device Reset', badgeClass: 'badge-warning' },
  expired: { text: 'License Expired', badgeClass: 'badge-danger' },
  device_mismatch: { text: 'Different Device', badgeClass: 'badge-danger' },
  clock_tampered: { text: 'Clock Verification Required', badgeClass: 'badge-danger' },
  invalid: { text: 'Invalid License', badgeClass: 'badge-danger' },
};

export const ActivationPage: React.FC<ActivationPageProps> = ({
  logoDataUrl,
  status,
  appVersion = '1.0.0-beta.1',
  onActivated,
  onExit,
}) => {
  const [keyInput, setKeyInput] = useState('');
  const [serverUrl, setServerUrl] = useState(status.serverUrl || '');
  const [showServerField, setShowServerField] = useState(!status.serverUrl);
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const isOfflineToken = keyInput.trim().startsWith('EPOINT1.');
  const badge = STATE_LABEL[status.state] ?? STATE_LABEL.unactivated;

  const handleCopyDeviceId = async () => {
    try {
      await navigator.clipboard.writeText(status.deviceId);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      // clipboard fallback ignored
    }
  };

  const handleActivate = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    const trimmed = keyInput.trim();
    if (!trimmed) {
      setErrorMsg('Please enter your activation key or signed offline token.');
      return;
    }
    setBusy(true);
    try {
      const res = await window.epoint.activateLicense(trimmed, isOfflineToken ? undefined : serverUrl.trim());
      if (res.ok && res.status.licensed) {
        onActivated(res.status);
      } else {
        setErrorMsg(res.error || res.status.message || 'Activation failed.');
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to complete activation.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="activation-shell">
      <div className="activation-card">
        <div className="activation-brand">
          {logoDataUrl ? (
            <img src={logoDataUrl} alt="ePoint Smart Print Portal" className="activation-logo" />
          ) : (
            <div className="activation-logo-fallback">ePoint</div>
          )}
          <div>
            <div className="activation-kicker">SK Tech Services &amp; Solutions</div>
            <h1 className="activation-title">ePoint Smart Print Portal</h1>
            <div className="muted" style={{ fontSize: 12.5 }}>
              Private Personal Beta · Version {appVersion}
            </div>
          </div>
          <span className={`badge ${badge.badgeClass}`} style={{ marginLeft: 'auto' }}>
            {badge.text}
          </span>
        </div>

        {status.message && status.state !== 'unactivated' && (
          <div className="alert alert-warning" style={{ fontSize: 12.5 }}>
            <AlertTriangle size={16} style={{ flexShrink: 0, marginTop: 1 }} />
            <span>{status.message}</span>
          </div>
        )}

        <div className="activation-device-box">
          <div style={{ minWidth: 0 }}>
            <div className="field-label" style={{ marginBottom: 2 }}>
              Your Device ID (share this with the administrator)
            </div>
            <div className="mono activation-device-id">{status.deviceId}</div>
          </div>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={() => void handleCopyDeviceId()}
          >
            {copied ? <Check size={14} /> : <Copy size={14} />}
            {copied ? 'Copied' : 'Copy ID'}
          </button>
        </div>

        <form onSubmit={(e) => void handleActivate(e)} style={{ display: 'flex', flexDirection: 'column', gap: 13 }}>
          <div className="field">
            <span className="field-label">
              Activation Key or Offline Signed Token
            </span>
            <textarea
              className="input activation-key-input mono"
              rows={3}
              placeholder="EPBT-XXXX-XXXX-XXXX-XXXX  or  EPOINT1.xxxxx.xxxxx"
              value={keyInput}
              onChange={(e) => {
                setKeyInput(e.target.value);
                setErrorMsg(null);
              }}
              spellCheck={false}
              autoFocus
            />
            <div className="muted" style={{ fontSize: 11.5 }}>
              {isOfflineToken
                ? 'Detected signed offline token (EPOINT1) — will verify locally using the embedded Ed25519 public key without internet.'
                : 'Short activation keys (EPBT-…) verify online via HTTPS and support remote device reset & revocation.'}
            </div>
          </div>

          {!isOfflineToken && (
            <div className="field">
              <div className="row-between">
                <span className="field-label" style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                  <Server size={12} /> Licensing Server URL (HTTPS)
                </span>
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  style={{ height: 24, fontSize: 11 }}
                  onClick={() => setShowServerField((s) => !s)}
                >
                  {showServerField ? 'Hide' : 'Configure'}
                </button>
              </div>
              {showServerField && (
                <input
                  type="url"
                  className="input mono"
                  placeholder="https://license.yourdomain.com"
                  value={serverUrl}
                  onChange={(e) => setServerUrl(e.target.value)}
                />
              )}
            </div>
          )}

          {errorMsg && (
            <div className="alert alert-danger" style={{ fontSize: 12.5 }}>
              <AlertTriangle size={16} style={{ flexShrink: 0, marginTop: 1 }} />
              <span>{errorMsg}</span>
            </div>
          )}

          <div className="row" style={{ justifyContent: 'space-between', marginTop: 4 }}>
            <button type="button" className="btn btn-ghost" onClick={onExit}>
              Exit
            </button>
            <button type="submit" className="btn btn-primary btn-lg" disabled={busy}>
              {busy ? <Loader2 size={16} className="spin" /> : <KeyRound size={16} />}
              {busy ? 'Verifying Signature...' : 'Activate'}
            </button>
          </div>
        </form>

        <div className="activation-policy-grid">
          <div className="activation-policy-item">
            <ShieldCheck size={15} color="#0d8a55" style={{ flexShrink: 0, marginTop: 1 }} />
            <div>
              <strong>Signed Ed25519 Verification</strong>
              <div className="muted" style={{ fontSize: 11.5 }}>
                License stored encrypted with Windows DPAPI. Only your Device ID and key are checked — zero documents, Aadhaar/PAN, or passwords ever leave this PC.
              </div>
            </div>
          </div>
          <div className="activation-policy-item">
            <WifiOff size={15} color="#0057d9" style={{ flexShrink: 0, marginTop: 1 }} />
            <div>
              <strong>Offline Printing Policy</strong>
              <div className="muted" style={{ fontSize: 11.5 }}>
                Online-revocable keys check every 7 days with a 30-day offline grace period. Offline-permanent tokens never require internet but cannot be remotely revoked.
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
