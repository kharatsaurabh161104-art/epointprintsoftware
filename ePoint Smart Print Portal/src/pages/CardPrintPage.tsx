import React, { useEffect, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  CreditCard,
  HeartPulse,
  IdCard,
  ShieldCheck,
  Vote,
} from 'lucide-react';
import type {
  AadhaarCardItem,
  AppSettings,
  AyushmanCardItem,
  CardServiceId,
  PanCardItem,
  PrinterInfo,
  VoterCardItem,
} from '../types';
import { AadhaarCardWorkspace } from '../components/AadhaarCardWorkspace';
import { AyushmanCardWorkspace } from '../components/AyushmanCardWorkspace';
import { PanCardWorkspace } from '../components/PanCardWorkspace';
import { VoterCardWorkspace } from '../components/VoterCardWorkspace';
import type { ToastType } from '../hooks/useToast';
import '../styles/cardPrint.css';

interface CardPrintPageProps {
  logoDataUrl: string | null;
  printers: PrinterInfo[];
  appSettings: AppSettings;
  onCardCountChange?: (count: number) => void;
  onNotify: (type: ToastType, title: string, message?: string) => void;
  onGoToQueue: () => void;
}

export const CardPrintPage: React.FC<CardPrintPageProps> = ({
  logoDataUrl,
  printers,
  appSettings,
  onCardCountChange,
  onNotify,
  onGoToQueue,
}) => {
  const [activeService, setActiveService] = useState<CardServiceId | null>(null);
  const [aadhaarCards, setAadhaarCards] = useState<AadhaarCardItem[]>([]);
  const [panCards, setPanCards] = useState<PanCardItem[]>([]);
  const [ayushmanCards, setAyushmanCards] = useState<AyushmanCardItem[]>([]);
  const [voterCards, setVoterCards] = useState<VoterCardItem[]>([]);

  useEffect(() => {
    onCardCountChange?.(aadhaarCards.length + panCards.length + ayushmanCards.length + voterCards.length);
  }, [aadhaarCards.length, panCards.length, ayushmanCards.length, voterCards.length, onCardCountChange]);

  // Security: clear any ephemeral password drafts when leaving the app/unmounting
  useEffect(() => {
    return () => {
      setAadhaarCards((prev) => prev.map((c) => ({ ...c, passwordDraft: '' })));
      setPanCards((prev) => prev.map((c) => ({ ...c, passwordDraft: '' })));
      setVoterCards((prev) => prev.map((c) => ({ ...c, passwordDraft: '' })));
    };
  }, []);

  if (activeService === 'aadhaar') {
    return (
      <AadhaarCardWorkspace
        logoDataUrl={logoDataUrl}
        cards={aadhaarCards}
        onChangeCards={setAadhaarCards}
        printers={printers}
        appSettings={appSettings}
        onBack={() => setActiveService(null)}
        onNotify={onNotify}
        onGoToQueue={onGoToQueue}
      />
    );
  }

  if (activeService === 'pan') {
    return (
      <PanCardWorkspace
        logoDataUrl={logoDataUrl}
        cards={panCards}
        onChangeCards={setPanCards}
        printers={printers}
        appSettings={appSettings}
        onBack={() => setActiveService(null)}
        onNotify={onNotify}
        onGoToQueue={onGoToQueue}
      />
    );
  }

  if (activeService === 'ayushman') {
    return (
      <AyushmanCardWorkspace
        logoDataUrl={logoDataUrl}
        cards={ayushmanCards}
        onChangeCards={setAyushmanCards}
        printers={printers}
        appSettings={appSettings}
        onBack={() => setActiveService(null)}
        onNotify={onNotify}
        onGoToQueue={onGoToQueue}
      />
    );
  }

  if (activeService === 'voter') {
    return (
      <VoterCardWorkspace
        logoDataUrl={logoDataUrl}
        cards={voterCards}
        onChangeCards={setVoterCards}
        printers={printers}
        appSettings={appSettings}
        onBack={() => setActiveService(null)}
        onNotify={onNotify}
        onGoToQueue={onGoToQueue}
      />
    );
  }

  return (
    <div className="cp-root">
      <div className="cp-header">
        <div className="cp-brand-row">
          {logoDataUrl && <img src={logoDataUrl} alt="ePoint Smart Print Portal" className="cp-logo" />}
          <div>
            <div className="cp-brand-pill">ePoint Smart Print Portal</div>
            <h2 className="cp-title">Card Print</h2>
            <div className="cp-subtitle">
              Smart ID card extraction &amp; exact physical-size printing — 100% local and private
            </div>
          </div>
        </div>
        <span className="badge badge-success">
          <ShieldCheck size={12} /> Offline &amp; Encrypted Safe
        </span>
      </div>

      <div className="cp-service-grid">
        {/* 1. Aadhaar Card — ACTIVE */}
        <button
          type="button"
          className="cp-service-card active-service"
          onClick={() => setActiveService('aadhaar')}
        >
          <div className="row-between" style={{ width: '100%' }}>
            <div className="cp-service-icon" style={{ background: 'linear-gradient(135deg, #0057d9, #0a84ff)' }}>
              <CreditCard size={24} />
            </div>
            <span className="badge badge-success">
              {aadhaarCards.length > 0 ? `${aadhaarCards.length} Loaded` : 'Active'}
            </span>
          </div>
          <div>
            <h3 className="cp-service-name">Aadhaar Card</h3>
            <p className="cp-service-desc">
              Password-protected e-Aadhaar PDF (AAAA0000) or Front/Back images. Multi-card A4 &amp; 4R layouts, duplex mirroring, PDF/JPG export, and direct Windows print.
            </p>
          </div>
          <div className="cp-service-footer">
            <span>Open Workspace</span>
            <ArrowRight size={15} />
          </div>
        </button>

        {/* 2. PAN Card — ACTIVE */}
        <button
          type="button"
          className="cp-service-card active-service"
          onClick={() => setActiveService('pan')}
        >
          <div className="row-between" style={{ width: '100%' }}>
            <div className="cp-service-icon" style={{ background: 'linear-gradient(135deg, #0d8a55, #10b981)' }}>
              <IdCard size={24} />
            </div>
            <span className="badge badge-success">
              {panCards.length > 0 ? `${panCards.length} Loaded` : 'Active'}
            </span>
          </div>
          <div>
            <h3 className="cp-service-name">PAN Card</h3>
            <p className="cp-service-desc">
              NSDL e-PAN PDF (DDMMYYYY unlock) with automatic Front &amp; Back extraction, manual crop adjustment, A4 &amp; 4R layouts, duplex, PDF/JPG export, and direct print.
            </p>
          </div>
          <div className="cp-service-footer">
            <span>Open Workspace</span>
            <ArrowRight size={15} />
          </div>
        </button>

        {/* 3. Ayushman Card — ACTIVE */}
        <button
          type="button"
          className="cp-service-card active-service"
          onClick={() => setActiveService('ayushman')}
        >
          <div className="row-between" style={{ width: '100%' }}>
            <div className="cp-service-icon" style={{ background: 'linear-gradient(135deg, #d97706, #16a34a)' }}>
              <HeartPulse size={24} />
            </div>
            <span className="badge badge-success">
              {ayushmanCards.length > 0 ? `${ayushmanCards.length} Loaded` : 'Active'}
            </span>
          </div>
          <div>
            <h3 className="cp-service-name">Ayushman Card</h3>
            <p className="cp-service-desc">
              PM-JAY Ayushman card PDF (no password required) or Front/Reverse images. Auto-crops both sides, manual crop adjustment, A4 &amp; 4R layouts, duplex, PDF/JPG export, and direct print.
            </p>
          </div>
          <div className="cp-service-footer">
            <span>Open Workspace</span>
            <ArrowRight size={15} />
          </div>
        </button>

        {/* 4. Voter ID Card — ACTIVE */}
        <button
          type="button"
          className="cp-service-card active-service"
          onClick={() => setActiveService('voter')}
        >
          <div className="row-between" style={{ width: '100%' }}>
            <div className="cp-service-icon" style={{ background: 'linear-gradient(135deg, #4f46e5, #7c3aed)' }}>
              <Vote size={24} />
            </div>
            <span className="badge badge-success">
              {voterCards.length > 0 ? `${voterCards.length} Loaded` : 'Active'}
            </span>
          </div>
          <div>
            <h3 className="cp-service-name">Voter ID Card</h3>
            <p className="cp-service-desc">
              e-EPIC Voter ID PDF or Front/Back images. Auto-crops upper-left Front &amp; upper-right Back (skips lower QR/info), manual crop, A4 &amp; 4R, duplex, PDF/JPG export, and direct print.
            </p>
          </div>
          <div className="cp-service-footer">
            <span>Open Workspace</span>
            <ArrowRight size={15} />
          </div>
        </button>
      </div>

      <div className="alert alert-info" style={{ fontSize: 12.5 }}>
        <ShieldCheck size={17} style={{ flexShrink: 0, marginTop: 1 }} />
        <span>
          <strong>Privacy Guarantee:</strong> All ID card PDFs are unlocked and cropped strictly on this computer. PDF passwords, Aadhaar numbers, and card images are never saved to history, logs, or external servers.
        </span>
      </div>
    </div>
  );
};
