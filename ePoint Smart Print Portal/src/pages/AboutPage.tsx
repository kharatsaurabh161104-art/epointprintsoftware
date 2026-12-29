import React, { useEffect, useState } from 'react';
import { CheckCircle2, ShieldCheck, XCircle } from 'lucide-react';
import type { AppInfo } from '../types';

interface AboutPageProps {
  logoDataUrl: string | null;
  testingMode?: boolean;
}

export const AboutPage: React.FC<AboutPageProps> = ({ logoDataUrl, testingMode }) => {
  const [info, setInfo] = useState<AppInfo | null>(null);

  useEffect(() => {
    void window.epoint.getAppInfo().then(setInfo);
  }, []);

  return (
    <div className="page-container" style={{ maxWidth: 820 }}>
      <div className="card" style={{ textAlign: 'center', padding: '34px 24px' }}>
        {logoDataUrl ? (
          <img
            src={logoDataUrl}
            alt="ePoint Smart Print Portal"
            style={{ width: 200, maxHeight: 165, objectFit: 'contain', margin: '0 auto 12px', display: 'block' }}
          />
        ) : (
          <h1 style={{ fontSize: 32, margin: 0, color: 'var(--brand-navy)' }}>ePoint</h1>
        )}
        <h2 style={{ fontSize: 22, margin: '6px 0 4px', color: 'var(--brand-navy)' }}>
          ePoint Smart Print Portal
        </h2>
        <div style={{ fontSize: 14, fontWeight: 600, color: 'var(--brand-blue)', marginBottom: 4 }}>
          One Platform. Every Service.
        </div>
        <div className="muted" style={{ fontSize: 12.5, fontWeight: 600, marginBottom: 14 }}>
          Published by SK Tech Services &amp; Solutions
        </div>
        <p className="muted" style={{ maxWidth: 540, margin: '0 auto', lineHeight: 1.6 }}>
          Built specifically for cyber cafés, Xerox shops, printing centers, and digital service operators.
          Every PDF is submitted independently with its own copies, duplex, binding, printer, and page range — never merged or mixed.
        </p>
      </div>

      <div className="card">
        <h3 className="card-title" style={{ marginBottom: 12 }}>System & Runtime Diagnostics</h3>
        <div className="kv-grid">
          <div className="kv-key">Application Version</div>
          <div className="kv-val mono">
            {info?.version ?? '1.0.0-beta.1'}
            {testingMode ? ' (Temporary Testing Build — Licensing Disabled)' : ''}
          </div>

          <div className="kv-key">Publisher</div>
          <div className="kv-val">SK Tech Services &amp; Solutions</div>

          <div className="kv-key">Platform / Arch</div>
          <div className="kv-val mono">{info ? `${info.platform} (${info.arch})` : '—'}</div>

          <div className="kv-key">Electron / Node.js</div>
          <div className="kv-val mono">
            {info ? `Electron ${info.electronVersion} · Node ${info.nodeVersion}` : '—'}
          </div>

          <div className="kv-key">Native Print Helper</div>
          <div className="kv-val">
            {info?.helperAvailable ? (
              <span className="row" style={{ gap: 6, color: 'var(--success)', fontWeight: 600 }}>
                <CheckCircle2 size={15} /> Ready (.NET Framework 4.x Native Spooler Helper)
              </span>
            ) : (
              <span className="row" style={{ gap: 6, color: 'var(--danger)', fontWeight: 600 }}>
                <XCircle size={15} /> Missing — build native-print-helper/ePointPrintHelper.exe
              </span>
            )}
          </div>

          <div className="kv-key">Helper Path</div>
          <div className="kv-val mono">{info?.helperPath ?? '—'}</div>

          <div className="kv-key">SQLite Database</div>
          <div className="kv-val mono">{info?.dbPath ?? '—'}</div>

          <div className="kv-key">Offline Printing</div>
          <div className="kv-val">Supported — no internet connection required</div>
        </div>
      </div>

      <div className="alert alert-info">
        <ShieldCheck size={17} style={{ flexShrink: 0, marginTop: 1 }} />
        <span>
          <strong>Privacy & Security:</strong> Context isolation is enabled, Node integration is disabled in the renderer, all IPC calls are strictly validated, and uploaded document contents are never uploaded externally or permanently stored.
        </span>
      </div>
    </div>
  );
};
