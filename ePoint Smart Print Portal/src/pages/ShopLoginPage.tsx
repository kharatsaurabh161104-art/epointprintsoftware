import React, { useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Eye,
  EyeOff,
  Loader2,
  LogIn,
  Server,
  ShieldCheck,
  UserPlus,
  Wifi,
  WifiOff,
} from 'lucide-react';
import type { TrialAuthStatusInfo } from '../types';

interface ShopLoginPageProps {
  logoDataUrl: string | null;
  status: TrialAuthStatusInfo;
  appVersion: string;
  onLoggedIn: (next: TrialAuthStatusInfo) => void;
  onExit: () => void;
}

type AuthMode = 'login' | 'signup';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export const ShopLoginPage: React.FC<ShopLoginPageProps> = ({
  logoDataUrl,
  status,
  appVersion,
  onLoggedIn,
  onExit,
}) => {
  const [mode, setMode] = useState<AuthMode>('login');
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPwd, setShowPwd] = useState(false);
  const [serverUrl, setServerUrl] = useState(status.serverUrl || '');
  const [showServerField, setShowServerField] = useState(!status.serverUrl);
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  const switchMode = (next: AuthMode) => {
    setMode(next);
    setErrorMsg(null);
    if (next === 'signup') setSuccessMsg(null);
    setPassword('');
    setShowPwd(false);
  };

  const handleCopyDeviceId = async () => {
    try {
      await navigator.clipboard.writeText(status.deviceId);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      // ignore clipboard errors
    }
  };

  const handleLoginSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setSuccessMsg(null);
    const trimmedEmail = email.trim();
    if (!trimmedEmail || !EMAIL_RE.test(trimmedEmail)) {
      setErrorMsg('Please enter a valid email address.');
      return;
    }
    if (!password) {
      setErrorMsg('Please enter your password.');
      return;
    }
    setBusy(true);
    try {
      const res = await window.epoint.loginShop({
        email: trimmedEmail,
        password,
        serverUrl: serverUrl.trim() || undefined,
      });
      if (res.ok && res.status.authorized) {
        setPassword('');
        onLoggedIn(res.status);
      } else {
        setErrorMsg(res.error || res.status.message || 'Sign in failed.');
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to reach trial server.');
    } finally {
      setBusy(false);
    }
  };

  const handleSignupSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setSuccessMsg(null);
    const trimmedName = fullName.trim();
    const trimmedEmail = email.trim().toLowerCase();

    if (trimmedName.length < 2) {
      setErrorMsg('Please enter your full name (at least 2 characters).');
      return;
    }
    if (!EMAIL_RE.test(trimmedEmail)) {
      setErrorMsg('Please enter a valid email address.');
      return;
    }
    if (
      password.length < 8 ||
      !/[A-Z]/.test(password) ||
      !/[a-z]/.test(password) ||
      !/[0-9]/.test(password)
    ) {
      setErrorMsg(
        'Password must be at least 8 characters and include an uppercase letter, a lowercase letter, and a number.'
      );
      return;
    }

    setBusy(true);
    try {
      const res = await window.epoint.registerShop({
        fullName: trimmedName,
        email: trimmedEmail,
        password,
        serverUrl: serverUrl.trim() || undefined,
      });
      if (res.ok) {
        const okText = res.message || 'Registration successful. Please wait for admin approval.';
        setPassword('');
        setFullName('');
        setEmail(trimmedEmail);
        setSuccessMsg(okText);
        setMode('login');
      } else {
        setErrorMsg(res.error || 'Could not create account. Please try again.');
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to reach server.');
    } finally {
      setBusy(false);
    }
  };

  const isPendingBanner = status.state === 'pending_approval' && !errorMsg && !successMsg;
  const isDangerBanner =
    !errorMsg &&
    (status.state === 'expired' ||
      status.state === 'blocked' ||
      status.state === 'revoked' ||
      status.state === 'rejected' ||
      status.state === 'grace_expired' ||
      status.state === 'device_revoked' ||
      status.state === 'clock_tampered');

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
              {mode === 'login' ? 'Sign In to Your Shop Account' : 'Create Shop Account'} · v{appVersion}
            </div>
          </div>
          <span
            className={`badge ${status.online ? 'badge-success' : 'badge-warning'}`}
            style={{ marginLeft: 'auto', display: 'inline-flex', alignItems: 'center', gap: 5 }}
          >
            {status.online ? <Wifi size={12} /> : <WifiOff size={12} />}
            {status.online ? 'Online' : 'Offline'}
          </span>
        </div>

        {/* Mode Switcher */}
        <div style={{ display: 'flex', gap: 8, marginBottom: 4 }}>
          <button
            type="button"
            className={`btn btn-sm ${mode === 'login' ? 'btn-primary' : 'btn-secondary'}`}
            style={{ flex: 1 }}
            onClick={() => switchMode('login')}
            disabled={busy}
          >
            <LogIn size={14} /> Login
          </button>
          <button
            type="button"
            className={`btn btn-sm ${mode === 'signup' ? 'btn-primary' : 'btn-secondary'}`}
            style={{ flex: 1 }}
            onClick={() => switchMode('signup')}
            disabled={busy}
          >
            <UserPlus size={14} /> Sign Up
          </button>
        </div>

        {successMsg && (
          <div className="alert alert-success" style={{ fontSize: 12.5 }}>
            <CheckCircle2 size={16} style={{ flexShrink: 0, marginTop: 1 }} />
            <span>{successMsg}</span>
          </div>
        )}

        {isPendingBanner && status.message && (
          <div className="alert alert-info" style={{ fontSize: 12.5 }}>
            <Clock size={16} style={{ flexShrink: 0, marginTop: 1 }} />
            <span>{status.message}</span>
          </div>
        )}

        {isDangerBanner && status.message && (
          <div className="alert alert-danger" style={{ fontSize: 12.5 }}>
            <AlertTriangle size={16} style={{ flexShrink: 0, marginTop: 1 }} />
            <span>{status.message}</span>
          </div>
        )}

        <div className="activation-device-box">
          <div style={{ minWidth: 0 }}>
            <div className="field-label" style={{ marginBottom: 2 }}>
              Computer Device ID (max 2 authorized PCs per account)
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

        <form
          onSubmit={(e) => void (mode === 'login' ? handleLoginSubmit(e) : handleSignupSubmit(e))}
          style={{ display: 'flex', flexDirection: 'column', gap: 13 }}
          noValidate
        >
          {mode === 'signup' && (
            <div className="field">
              <span className="field-label">Full Name</span>
              <input
                type="text"
                className="input"
                placeholder="Enter your full name"
                autoComplete="name"
                value={fullName}
                onChange={(e) => {
                  setFullName(e.target.value);
                  setErrorMsg(null);
                }}
                autoFocus
              />
            </div>
          )}

          <div className="field">
            <span className="field-label">Email Address</span>
            <input
              type="email"
              className="input"
              placeholder="you@example.com"
              autoComplete="email"
              value={email}
              onChange={(e) => {
                setEmail(e.target.value);
                setErrorMsg(null);
              }}
              autoFocus={mode === 'login'}
            />
          </div>

          <div className="field">
            <span className="field-label">Password</span>
            <div style={{ position: 'relative', display: 'flex' }}>
              <input
                type={showPwd ? 'text' : 'password'}
                className="input"
                style={{ flex: 1, paddingRight: 40 }}
                placeholder={mode === 'signup' ? 'Min 8 chars, A-Z, a-z, 0-9' : 'Enter your password'}
                autoComplete={mode === 'signup' ? 'new-password' : 'current-password'}
                value={password}
                onChange={(e) => {
                  setPassword(e.target.value);
                  setErrorMsg(null);
                }}
              />
              <button
                type="button"
                onClick={() => setShowPwd((v) => !v)}
                aria-label={showPwd ? 'Hide password' : 'Show password'}
                style={{
                  position: 'absolute',
                  right: 8,
                  top: '50%',
                  transform: 'translateY(-50%)',
                  background: 'none',
                  border: 'none',
                  cursor: 'pointer',
                  color: '#64748b',
                }}
              >
                {showPwd ? <EyeOff size={16} /> : <Eye size={16} />}
              </button>
            </div>
            {mode === 'signup' && (
              <div className="muted" style={{ fontSize: 11.5 }}>
                At least 8 characters including uppercase, lowercase, and a number.
              </div>
            )}
          </div>

          <div className="field">
            <div className="row-between">
              <span className="field-label" style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                <Server size={12} /> Admin Server URL (HTTPS)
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
                placeholder="https://trial-admin.yourdomain.com"
                value={serverUrl}
                onChange={(e) => setServerUrl(e.target.value)}
              />
            )}
          </div>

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
              {busy ? (
                <Loader2 size={16} className="spin" />
              ) : mode === 'login' ? (
                <LogIn size={16} />
              ) : (
                <UserPlus size={16} />
              )}
              {busy
                ? mode === 'login'
                  ? 'Signing In...'
                  : 'Creating Account...'
                : mode === 'login'
                  ? 'Login'
                  : 'Create Account'}
            </button>
          </div>

          <div style={{ textAlign: 'center', fontSize: 12.5, color: '#475569', marginTop: 4 }}>
            {mode === 'login' ? (
              <>
                New to ePoint Smart Print Portal?{' '}
                <button
                  type="button"
                  onClick={() => switchMode('signup')}
                  style={{
                    background: 'none',
                    border: 'none',
                    color: '#0057d9',
                    fontWeight: 600,
                    cursor: 'pointer',
                    padding: 0,
                  }}
                >
                  Create an account
                </button>
              </>
            ) : (
              <>
                Already have an account?{' '}
                <button
                  type="button"
                  onClick={() => switchMode('login')}
                  style={{
                    background: 'none',
                    border: 'none',
                    color: '#0057d9',
                    fontWeight: 600,
                    cursor: 'pointer',
                    padding: 0,
                  }}
                >
                  Login
                </button>
              </>
            )}
          </div>
        </form>

        <div className="activation-policy-grid">
          <div className="activation-policy-item">
            <ShieldCheck size={15} color="#0d8a55" style={{ flexShrink: 0, marginTop: 1 }} />
            <div>
              <strong>Admin Approval &amp; Privacy</strong>
              <div className="muted" style={{ fontSize: 11.5 }}>
                New signups stay Pending Approval until reviewed by admin. PDFs, images, Aadhaar/PAN/Voter/Ayushman cards and passwords never leave this PC.
              </div>
            </div>
          </div>
          <div className="activation-policy-item">
            <WifiOff size={15} color="#0057d9" style={{ flexShrink: 0, marginTop: 1 }} />
            <div>
              <strong>15-Day Trial &amp; 2-PC Limit</strong>
              <div className="muted" style={{ fontSize: 11.5 }}>
                Your server-controlled trial starts on first login after approval. Checks every 6 hours with a 12-hour offline grace window.
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
