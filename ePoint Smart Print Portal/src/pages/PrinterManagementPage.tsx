import React, { useEffect, useState } from 'react';
import {
  CheckCircle2,
  Printer,
  RefreshCw,
  Usb,
  Wifi,
  Network,
  FileCode2,
  Layers,
  XCircle,
} from 'lucide-react';
import type { PrinterInfo, SpoolerJobInfo } from '../types';
import { PrinterStatusBadge } from '../components/StatusBadge';
import type { ToastType } from '../hooks/useToast';

interface PrinterManagementPageProps {
  printers: PrinterInfo[];
  loading: boolean;
  error: string | null;
  lastRefreshed: Date | null;
  onRefresh: () => Promise<PrinterInfo[]>;
  onNotify: (type: ToastType, title: string, message?: string) => void;
}

export const PrinterManagementPage: React.FC<PrinterManagementPageProps> = ({
  printers,
  loading,
  error,
  lastRefreshed,
  onRefresh,
  onNotify,
}) => {
  const [selectedPrinter, setSelectedPrinter] = useState<PrinterInfo | null>(null);
  const [spoolerJobs, setSpoolerJobs] = useState<SpoolerJobInfo[]>([]);
  const [loadingJobs, setLoadingJobs] = useState(false);

  const loadSpooler = async () => {
    setLoadingJobs(true);
    try {
      const res = await window.epoint.getSpoolerJobs();
      setSpoolerJobs(res.jobs ?? []);
    } catch (err) {
      onNotify('warning', 'Spooler query failed', err instanceof Error ? err.message : undefined);
    } finally {
      setLoadingJobs(false);
    }
  };

  useEffect(() => {
    void loadSpooler();
  }, [printers]);

  const connectionIcon = (type: PrinterInfo['connectionType']) => {
    switch (type) {
      case 'USB':
        return <Usb size={16} />;
      case 'Wi-Fi / WSD':
        return <Wifi size={16} />;
      case 'LAN / Network':
        return <Network size={16} />;
      case 'Virtual':
        return <FileCode2 size={16} />;
      default:
        return <Printer size={16} />;
    }
  };

  return (
    <div className="page-container">
      <div className="toolbar">
        <div>
          <div style={{ fontWeight: 700, color: 'var(--brand-navy)', fontSize: 14.5 }}>
            Detected Windows Printers ({printers.length})
          </div>
          <div className="muted" style={{ fontSize: 12 }}>
            Live enumeration via C#/.NET Windows Print Helper (LocalPrintServer + PrintCapabilities + WMI)
            {lastRefreshed ? ` · Updated ${lastRefreshed.toLocaleTimeString()}` : ''}
          </div>
        </div>

        <button
          type="button"
          className="btn btn-primary btn-sm"
          disabled={loading}
          onClick={() => {
            void onRefresh().then(() => void loadSpooler());
          }}
        >
          <RefreshCw size={14} className={loading ? 'spin' : ''} /> Refresh Printers
        </button>
      </div>

      {error && (
        <div className="alert alert-danger">
          <XCircle size={16} style={{ flexShrink: 0, marginTop: 1 }} />
          <span>{error}</span>
        </div>
      )}

      {printers.length === 0 ? (
        <div className="empty-state">
          <div className="empty-state-icon">
            <Printer size={28} />
          </div>
          <h3 className="empty-state-title">
            {loading ? 'Detecting installed Windows printers...' : 'No Windows printers found'}
          </h3>
          <p className="empty-state-desc">
            Install a USB, Wi-Fi, or network printer in Windows Settings, then click Refresh Printers.
          </p>
        </div>
      ) : (
        <div className="grid-2">
          {printers.map((p) => (
            <div
              key={p.name}
              className={`printer-card ${p.isOffline ? 'offline' : ''}`}
              style={{ cursor: 'pointer', borderColor: selectedPrinter?.name === p.name ? 'var(--brand-blue)' : undefined }}
              onClick={() => setSelectedPrinter(p)}
            >
              <div className="row-between" style={{ alignItems: 'flex-start' }}>
                <div className="row" style={{ gap: 10, minWidth: 0, flex: 1 }}>
                  <div
                    style={{
                      width: 38,
                      height: 38,
                      borderRadius: 10,
                      background: p.isOffline ? '#eef2f6' : 'var(--brand-soft)',
                      color: p.isOffline ? '#64748b' : 'var(--brand-blue)',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      flexShrink: 0,
                    }}
                  >
                    {connectionIcon(p.connectionType)}
                  </div>
                  <div style={{ minWidth: 0 }}>
                    <div style={{ fontWeight: 700, color: 'var(--brand-navy)', fontSize: 14 }}>
                      {p.name}
                    </div>
                    <div className="muted" style={{ fontSize: 11.5 }}>
                      {p.driverName || 'Unknown driver'}
                    </div>
                  </div>
                </div>
                <PrinterStatusBadge printer={p} />
              </div>

              <div className="row wrap" style={{ gap: 6 }}>
                <span className="badge badge-neutral">{p.connectionType}</span>
                {p.isDefault && <span className="badge badge-info">Windows Default</span>}
                {p.supportsDuplex ? (
                  <span className="badge badge-success">
                    <Layers size={11} /> Duplex ({p.supportsLongEdge && p.supportsShortEdge ? 'Long & Short Edge' : p.supportsLongEdge ? 'Long Edge' : 'Short Edge'})
                  </span>
                ) : (
                  <span className="badge badge-warning">Simplex Only (No Duplex)</span>
                )}
                {p.supportsColor && <span className="badge badge-info">Color</span>}
                {p.maxDpi && p.maxDpi > 0 ? (
                  <span className="badge badge-info">Max {p.maxDpi} DPI</span>
                ) : (
                  <span className="badge badge-neutral">DPI: Driver Default</span>
                )}
              </div>

              <div className="row-between muted" style={{ fontSize: 12 }}>
                <span className="mono">Port: {p.portName || '—'}</span>
                <span>
                  Max copies: <strong>{p.maxCopies}</strong> · Spooler jobs: <strong>{p.jobCount}</strong>
                </span>
              </div>
            </div>
          ))}
        </div>
      )}

      {selectedPrinter && (
        <div className="card">
          <div className="card-header">
            <div>
              <h2 className="card-title">Capabilities · {selectedPrinter.name}</h2>
              <div className="card-subtitle">
                Capability source: {selectedPrinter.duplexSource || 'Windows driver query'}
              </div>
            </div>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => setSelectedPrinter(null)}>
              Close
            </button>
          </div>
          <div className="kv-grid" style={{ marginBottom: 14 }}>
            <div className="kv-key">Driver</div>
            <div className="kv-val">{selectedPrinter.driverName}</div>
            <div className="kv-key">Port</div>
            <div className="kv-val mono">{selectedPrinter.portName}</div>
            <div className="kv-key">Connection</div>
            <div className="kv-val">{selectedPrinter.connectionType}</div>
            <div className="kv-key">Duplex Long Edge</div>
            <div className="kv-val">
              {selectedPrinter.supportsLongEdge ? (
                <span className="row" style={{ gap: 5, color: 'var(--success)' }}>
                  <CheckCircle2 size={14} /> Supported
                </span>
              ) : (
                'Not supported'
              )}
            </div>
            <div className="kv-key">Duplex Short Edge</div>
            <div className="kv-val">
              {selectedPrinter.supportsShortEdge ? (
                <span className="row" style={{ gap: 5, color: 'var(--success)' }}>
                  <CheckCircle2 size={14} /> Supported
                </span>
              ) : (
                'Not supported'
              )}
            </div>
            <div className="kv-key">Driver Max DPI</div>
            <div className="kv-val">
              {selectedPrinter.maxDpi && selectedPrinter.maxDpi > 0
                ? `${selectedPrinter.maxDpi} DPI (driver-reported)`
                : 'Not numerically reported by driver'}
            </div>
            <div className="kv-key">Reported Resolutions</div>
            <div className="kv-val">
              {selectedPrinter.resolutions && selectedPrinter.resolutions.length > 0
                ? selectedPrinter.resolutions.map((r) => r.label).join(', ')
                : selectedPrinter.qualitativeResolutions && selectedPrinter.qualitativeResolutions.length > 0
                  ? selectedPrinter.qualitativeResolutions.join(', ')
                  : 'Driver default only'}
            </div>
            <div className="kv-key">Output Qualities</div>
            <div className="kv-val">
              {selectedPrinter.outputQualities && selectedPrinter.outputQualities.length > 0
                ? selectedPrinter.outputQualities.join(', ')
                : 'Managed by printer driver'}
            </div>
            <div className="kv-key">Location</div>
            <div className="kv-val">{selectedPrinter.location || '—'}</div>
          </div>

          <div className="field-label" style={{ marginBottom: 8 }}>
            Driver-Reported Paper Sizes ({selectedPrinter.paperSizes.length})
          </div>
          <div className="row wrap" style={{ gap: 6, maxHeight: 160, overflowY: 'auto' }}>
            {selectedPrinter.paperSizes.map((ps, idx) => (
              <span key={idx} className="badge badge-neutral">
                {ps.name} · {Math.round(ps.widthMm)}×{Math.round(ps.heightMm)} mm
              </span>
            ))}
          </div>
        </div>
      )}

      <div className="card">
        <div className="card-header">
          <div>
            <h2 className="card-title">Live Windows Spooler Queue ({spoolerJobs.length})</h2>
            <div className="card-subtitle">All active system print jobs currently held by Windows Print Spooler</div>
          </div>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            disabled={loadingJobs}
            onClick={() => void loadSpooler()}
          >
            <RefreshCw size={13} className={loadingJobs ? 'spin' : ''} /> Refresh Spooler
          </button>
        </div>

        {spoolerJobs.length === 0 ? (
          <div className="muted" style={{ padding: '16px 0', textAlign: 'center' }}>
            No pending jobs in the Windows Print Spooler right now.
          </div>
        ) : (
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Spooler ID</th>
                  <th>Document</th>
                  <th>Printer</th>
                  <th>Pages</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {spoolerJobs.map((sj) => (
                  <tr key={`${sj.printerName}-${sj.spoolerJobId}`}>
                    <td className="mono fw-bold">#{sj.spoolerJobId}</td>
                    <td>{sj.documentName}</td>
                    <td>{sj.printerName}</td>
                    <td>{sj.numberOfPagesPrinted} / {sj.numberOfPages}</td>
                    <td><span className="badge badge-info">{sj.statusText}</span></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
};
