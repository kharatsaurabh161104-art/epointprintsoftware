import React, { useCallback, useEffect, useState } from 'react';
import { LogOut, RefreshCw } from 'lucide-react';
import type { AppSettings, LicenseStatusInfo, NavPage, PrintJobRecord } from './types';
import { usePrinters } from './hooks/usePrinters';
import { usePdfQueue } from './hooks/usePdfQueue';
import { useImageQueue } from './hooks/useImageQueue';
import { usePrintQueue } from './hooks/usePrintQueue';
import { useToast } from './hooks/useToast';
import { Sidebar } from './components/Sidebar';
import { ToastContainer } from './components/ToastContainer';
import { JobDetailModal } from './components/JobDetailModal';
import { ConfirmModal } from './components/ConfirmModal';
import { DashboardPage } from './pages/DashboardPage';
import { PdfPrintingPage } from './pages/PdfPrintingPage';
import { ImagePrintingPage } from './pages/ImagePrintingPage';
import { PassportPhotoPrintingPage } from './pages/PassportPhotoPrintingPage';
import { CardPrintPage } from './pages/CardPrintPage';
import { PrintQueuePage } from './pages/PrintQueuePage';
import { PrintHistoryPage } from './pages/PrintHistoryPage';
import { PrinterManagementPage } from './pages/PrinterManagementPage';
import { SettingsPage } from './pages/SettingsPage';
import { AboutPage } from './pages/AboutPage';
import { ActivationPage } from './pages/ActivationPage';
import { ShopLoginPage } from './pages/ShopLoginPage';
import type { TrialAuthStatusInfo } from './types';

const DEFAULT_SETTINGS: AppSettings = {
  defaultPdfPrinter: '',
  defaultImagePrinter: '',
  defaultImagePaperSize: 'A4',
  printQuality: 'maximum',
  pdfRenderDpi: 600,
  duplicateGuardEnabled: true,
  duplicateGuardWindowSec: 60,
  confirmBeforeClearQueue: true,
  autoCleanTempFiles: true,
  allowOfflineSpooling: false,
};

const PAGE_META: Record<NavPage, { title: string; subtitle: string }> = {
  dashboard: {
    title: 'Dashboard',
    subtitle: 'One Platform. Every Service. — Live printer health & local print overview',
  },
  pdf: {
    title: 'Document Printing',
    subtitle: 'PDF, Word, PowerPoint, Excel, Images & TXT — independent settings, never merged',
  },
  images: {
    title: 'Image Printing',
    subtitle: 'Drag & drop image sequence printing with single-side and duplex preview',
  },
  passport: {
    title: 'Passport Photo Printing',
    subtitle: 'ePoint passport sheets (A4 & 4R at maximum quality), PAN Photo/Signature & direct printing',
  },
  cards: {
    title: 'Card Print',
    subtitle: 'Aadhaar, PAN, Ayushman & Voter ID Card extraction & maximum-quality printing',
  },
  queue: {
    title: 'Print Queue',
    subtitle: 'Real-time Windows Print Spooler tracking and cancellation',
  },
  history: {
    title: 'Print History',
    subtitle: 'Local SQLite print records — search, filter, inspect, and export',
  },
  printers: {
    title: 'Printer Management',
    subtitle: 'USB, LAN/network, and Wi-Fi printers with real driver duplex capabilities',
  },
  settings: {
    title: 'Settings',
    subtitle: 'Defaults, duplicate protection, rendering quality, and privacy controls',
  },
  about: {
    title: 'About ePoint Smart Print Portal',
    subtitle: 'Application diagnostics, offline architecture, and native helper status',
  },
};

export const App: React.FC = () => {
  const [activePage, setActivePage] = useState<NavPage>('dashboard');
  const [logoDataUrl, setLogoDataUrl] = useState<string | null>(null);
  const [settings, setSettings] = useState<AppSettings>(DEFAULT_SETTINGS);
  const [inspectJob, setInspectJob] = useState<PrintJobRecord | null>(null);
  const [confirmExit, setConfirmExit] = useState(false);
  const [passportCount, setPassportCount] = useState(0);
  const [cardCount, setCardCount] = useState(0);
  const [licenseStatus, setLicenseStatus] = useState<LicenseStatusInfo | null>(null);
  const [trialStatus, setTrialStatus] = useState<TrialAuthStatusInfo | null>(null);
  const [appVersion, setAppVersion] = useState<string>('1.0.0-beta.1');

  const { toasts, push, dismiss } = useToast();
  const {
    printers,
    loading: loadingPrinters,
    error: printerError,
    lastRefreshed,
    refresh: refreshPrinters,
    pickBestDefault,
  } = usePrinters();

  const {
    jobs: queueJobs,
    activeCount,
    refreshing: refreshingQueue,
    refreshQueue,
  } = usePrintQueue();

  const pickPdfDefault = useCallback(
    () => pickBestDefault(settings.defaultPdfPrinter || undefined),
    [pickBestDefault, settings.defaultPdfPrinter]
  );
  const pickImageDefault = useCallback(
    () => pickBestDefault(settings.defaultImagePrinter || undefined),
    [pickBestDefault, settings.defaultImagePrinter]
  );

  const pdfQueue = usePdfQueue(pickPdfDefault);
  const imageQueue = useImageQueue(pickImageDefault, settings.defaultImagePaperSize);

  useEffect(() => {
    void window.epoint.getLogoDataUrl().then(setLogoDataUrl);
    void window.epoint.getAppInfo().then((info) => setAppVersion(info.version));
    void window.epoint.getLicenseStatus().then(setLicenseStatus);
    const unsubLicense = window.epoint.onLicenseUpdated((st) => setLicenseStatus(st));
    void window.epoint.getTrialStatus().then(setTrialStatus);
    const unsubTrial = window.epoint.onTrialUpdated((st) => setTrialStatus(st));
    void window.epoint.getSettings().then((s) => {
      setSettings(s);
      imageQueue.updateSettings({ paperSize: s.defaultImagePaperSize });
    });
    return () => {
      unsubLicense();
      unsubTrial();
    };
  }, []);

  // Once printers finish loading, assign initial default printer to image settings if empty
  useEffect(() => {
    if (printers.length > 0 && !imageQueue.settings.printerName) {
      imageQueue.updateSettings({ printerName: pickImageDefault() });
    }
  }, [printers, imageQueue.settings.printerName, pickImageDefault]);

  const handleSaveSettings = async (partial: Partial<AppSettings>): Promise<AppSettings> => {
    const updated = await window.epoint.updateSettings(partial);
    setSettings(updated);
    return updated;
  };

  const handleExitRequest = () => {
    if (activeCount > 0) {
      setConfirmExit(true);
    } else {
      void window.epoint.exitApp();
    }
  };

  const readyPrinters = printers.filter((p) => !p.isOffline && !p.isInError);
  const meta = PAGE_META[activePage];
  const isTestingMode = !licenseStatus || licenseStatus.state === 'testing_disabled';

  useEffect(() => {
    document.title = isTestingMode
      ? 'ePoint Smart Print Portal — Testing Build'
      : 'ePoint Smart Print Portal';
  }, [isTestingMode]);

  if (licenseStatus && licenseStatus.state !== 'testing_disabled' && !licenseStatus.licensed) {
    return (
      <ActivationPage
        logoDataUrl={logoDataUrl}
        status={licenseStatus}
        appVersion={appVersion}
        onActivated={(next) => {
          setLicenseStatus(next);
          push('success', 'Activated successfully', 'Welcome to ePoint Smart Print Portal.');
        }}
        onExit={() => void window.epoint.exitApp()}
      />
    );
  }

  if (trialStatus && trialStatus.enabled && !trialStatus.authorized) {
    return (
      <ShopLoginPage
        logoDataUrl={logoDataUrl}
        status={trialStatus}
        appVersion={appVersion}
        onLoggedIn={(next) => {
          setTrialStatus(next);
          push('success', 'Shop signed in', next.message);
        }}
        onExit={() => void window.epoint.exitApp()}
      />
    );
  }

  return (
    <div className="app-shell">
      <Sidebar
        activePage={activePage}
        onNavigate={setActivePage}
        onExit={handleExitRequest}
        logoDataUrl={logoDataUrl}
        pdfCount={pdfQueue.items.length}
        imageCount={imageQueue.items.length}
        passportCount={passportCount}
        cardCount={cardCount}
        activeQueueCount={activeCount}
        readyPrinterCount={readyPrinters.length}
        totalPrinterCount={printers.length}
      />

      <div className="main-area">
        <header className="topbar">
          <div className="topbar-title-group">
            <h1 className="topbar-title">{meta.title}</h1>
            <div className="topbar-subtitle">{meta.subtitle}</div>
          </div>

          <div className="topbar-actions">
            {trialStatus && trialStatus.enabled && trialStatus.authorized && (
              <>
                <span
                  className={`badge ${trialStatus.state === 'grace' ? 'badge-warning' : 'badge-success'}`}
                  title={trialStatus.message}
                >
                  {trialStatus.shopCode ? `${trialStatus.shopCode} · ` : ''}
                  {trialStatus.remainingDays !== null && trialStatus.remainingDays !== undefined
                    ? `${trialStatus.remainingDays}d left`
                    : 'Active'}
                  {trialStatus.state === 'grace' ? ` (Offline ${trialStatus.graceHoursRemaining ?? 0}h)` : ''}
                </span>
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  title="Sign out (preserves print history & settings)"
                  onClick={() => {
                    if (!window.confirm('Log out of your shop account? Print history and settings will be preserved.')) return;
                    void window.epoint.logoutShop().then((next) => {
                      setTrialStatus(next);
                      push('info', 'Logged out', 'Returned to Login screen. Local history and settings are preserved.');
                    });
                  }}
                >
                  <LogOut size={14} /> Logout
                </button>
              </>
            )}
            {isTestingMode && (
              <span
                className="badge badge-info"
                title="Temporary Testing Build — Activation Key and license verification are disabled."
              >
                Testing Build
              </span>
            )}
            <div className="printer-chip">
              <span className={`dot ${readyPrinters.length > 0 ? 'green' : 'red'}`} />
              <span>
                {loadingPrinters
                  ? 'Scanning printers...'
                  : `${readyPrinters.length} ready / ${printers.length} installed`}
              </span>
            </div>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              disabled={loadingPrinters}
              onClick={() => void refreshPrinters()}
              title="Refresh Windows printers"
            >
              <RefreshCw size={14} className={loadingPrinters ? 'spin' : ''} /> Printers
            </button>
          </div>
        </header>

        <main className="page-scroll">
          {trialStatus?.state === 'grace' && (
            <div className="alert alert-warning" style={{ margin: '12px 22px 0', fontSize: 12.5 }}>
              <span>{trialStatus.message}</span>
            </div>
          )}
          {licenseStatus?.state === 'grace' && (
            <div className="alert alert-warning" style={{ margin: '12px 22px 0', fontSize: 12.5 }}>
              <span>{licenseStatus.message}</span>
            </div>
          )}
          <div className={activePage === 'dashboard' ? '' : 'hidden-page'}>
            <DashboardPage
              printers={printers}
              loadingPrinters={loadingPrinters}
              onRefreshPrinters={() => void refreshPrinters()}
              onNavigate={setActivePage}
              queueJobs={queueJobs}
              onInspectJob={setInspectJob}
            />
          </div>

          {/* Keep PDF and Image queues mounted so uploaded files & settings NEVER reset when switching pages */}
          <div className={activePage === 'pdf' ? '' : 'hidden-page'}>
            <PdfPrintingPage
              items={pdfQueue.items}
              globalDefaults={pdfQueue.globalDefaults}
              uploadProgress={pdfQueue.uploadProgress}
              printers={printers}
              settings={settings}
              onAddFromPaths={pdfQueue.addFromPaths}
              onAddFromPicker={pdfQueue.addFromPicker}
              onUpdateItem={pdfQueue.updateItem}
              onApplyToAll={pdfQueue.applySettingsToAll}
              onRemoveItem={pdfQueue.removeItem}
              onRemoveSelected={pdfQueue.removeSelected}
              onClearAll={pdfQueue.clearAll}
              onSetAllSelected={pdfQueue.setAllSelected}
              onReorder={pdfQueue.reorder}
              onMoveItem={pdfQueue.moveItem}
              onNotify={push}
              onGoToQueue={() => setActivePage('queue')}
            />
          </div>

          <div className={activePage === 'images' ? '' : 'hidden-page'}>
            <ImagePrintingPage
              items={imageQueue.items}
              imageSettings={imageQueue.settings}
              uploadProgress={imageQueue.uploadProgress}
              enhanceProgress={imageQueue.enhanceProgress}
              printers={printers}
              appSettings={settings}
              onAddFromPaths={imageQueue.addFromPaths}
              onAddFromPicker={imageQueue.addFromPicker}
              onUpdateSettings={imageQueue.updateSettings}
              onApplyEnhanceToAll={imageQueue.applyEnhanceModeToAll}
              onResetAllEnhance={imageQueue.resetAllToOriginal}
              onItemEnhanceModeChange={imageQueue.setItemEnhanceMode}
              onItemThresholdChange={imageQueue.setItemThreshold}
              onItemCropRectChange={imageQueue.setItemCropRect}
              onRemoveItem={imageQueue.removeItem}
              onClearAll={imageQueue.clearAll}
              onReorder={imageQueue.reorder}
              onMoveItem={imageQueue.moveItem}
              onNotify={push}
              onGoToQueue={() => setActivePage('queue')}
            />
          </div>

          <div className={activePage === 'passport' ? '' : 'hidden-page'}>
            <PassportPhotoPrintingPage
              logoDataUrl={logoDataUrl}
              printers={printers}
              appSettings={settings}
              onPhotoCountChange={setPassportCount}
              onNotify={push}
              onGoToQueue={() => setActivePage('queue')}
            />
          </div>

          <div className={activePage === 'cards' ? '' : 'hidden-page'}>
            <CardPrintPage
              logoDataUrl={logoDataUrl}
              printers={printers}
              appSettings={settings}
              onCardCountChange={setCardCount}
              onNotify={push}
              onGoToQueue={() => setActivePage('queue')}
            />
          </div>

          <div className={activePage === 'queue' ? '' : 'hidden-page'}>
            <PrintQueuePage
              jobs={queueJobs}
              refreshing={refreshingQueue}
              onRefresh={refreshQueue}
              onInspectJob={setInspectJob}
              onNotify={push}
            />
          </div>

          <div className={activePage === 'history' ? '' : 'hidden-page'}>
            <PrintHistoryPage
              onInspectJob={setInspectJob}
              onNotify={push}
              refreshTrigger={queueJobs.length + queueJobs.filter((j) => j.status === 'completed').length}
            />
          </div>

          <div className={activePage === 'printers' ? '' : 'hidden-page'}>
            <PrinterManagementPage
              printers={printers}
              loading={loadingPrinters}
              error={printerError}
              lastRefreshed={lastRefreshed}
              onRefresh={refreshPrinters}
              onNotify={push}
            />
          </div>

          <div className={activePage === 'settings' ? '' : 'hidden-page'}>
            <SettingsPage
              settings={settings}
              printers={printers}
              licenseStatus={licenseStatus}
              trialStatus={trialStatus}
              onLicenseStatusChange={setLicenseStatus}
              onTrialStatusChange={setTrialStatus}
              onSaveSettings={handleSaveSettings}
              onNotify={push}
            />
          </div>

          <div className={activePage === 'about' ? '' : 'hidden-page'}>
            <AboutPage logoDataUrl={logoDataUrl} testingMode={isTestingMode} />
          </div>
        </main>
      </div>

      <JobDetailModal job={inspectJob} onClose={() => setInspectJob(null)} />

      <ConfirmModal
        open={confirmExit}
        title="Active Print Jobs in Queue"
        message={`There are ${activeCount} active print job(s) being tracked.\n\nJobs already accepted by the Windows Print Spooler will continue printing, but ePoint will stop monitoring them until reopened. Exit now?`}
        confirmLabel="Exit ePoint"
        danger
        onConfirm={() => void window.epoint.exitApp()}
        onCancel={() => setConfirmExit(false)}
      />

      <ToastContainer toasts={toasts} onDismiss={dismiss} />
    </div>
  );
};
