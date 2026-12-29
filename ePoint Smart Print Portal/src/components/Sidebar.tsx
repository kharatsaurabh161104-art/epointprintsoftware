import React from 'react';
import {
  CreditCard,
  FileText,
  History,
  IdCard,
  Image as ImageIcon,
  Info,
  LayoutDashboard,
  ListOrdered,
  LogOut,
  Printer,
  Settings,
} from 'lucide-react';
import type { NavPage } from '../types';

interface SidebarProps {
  activePage: NavPage;
  onNavigate: (page: NavPage) => void;
  onExit: () => void;
  logoDataUrl: string | null;
  pdfCount: number;
  imageCount: number;
  passportCount: number;
  cardCount: number;
  activeQueueCount: number;
  readyPrinterCount: number;
  totalPrinterCount: number;
}

export const Sidebar: React.FC<SidebarProps> = ({
  activePage,
  onNavigate,
  onExit,
  logoDataUrl,
  pdfCount,
  imageCount,
  passportCount,
  cardCount,
  activeQueueCount,
  readyPrinterCount,
  totalPrinterCount,
}) => {
  const navItems: Array<{
    id: NavPage;
    label: string;
    icon: React.ReactNode;
    badge?: number;
  }> = [
    { id: 'dashboard', label: 'Dashboard', icon: <LayoutDashboard size={18} /> },
    { id: 'pdf', label: 'Document Printing', icon: <FileText size={18} />, badge: pdfCount || undefined },
    { id: 'images', label: 'Image Printing', icon: <ImageIcon size={18} />, badge: imageCount || undefined },
    { id: 'passport', label: 'Passport Photo Printing', icon: <IdCard size={18} />, badge: passportCount || undefined },
    { id: 'cards', label: 'Card Print', icon: <CreditCard size={18} />, badge: cardCount || undefined },
    { id: 'queue', label: 'Print Queue', icon: <ListOrdered size={18} />, badge: activeQueueCount || undefined },
    { id: 'history', label: 'Print History', icon: <History size={18} /> },
    { id: 'printers', label: 'Printer Management', icon: <Printer size={18} /> },
    { id: 'settings', label: 'Settings', icon: <Settings size={18} /> },
    { id: 'about', label: 'About', icon: <Info size={18} /> },
  ];

  return (
    <aside className="sidebar">
      <div className="sidebar-brand">
        {logoDataUrl ? (
          <img
            src={logoDataUrl}
            alt="ePoint Smart Print Portal"
            className="sidebar-logo"
          />
        ) : (
          <>
            <div className="sidebar-brand-fallback">ePoint</div>
            <div className="sidebar-tagline">One Platform. Every Service.</div>
          </>
        )}
      </div>

      <nav className="sidebar-nav" aria-label="Main navigation">
        {navItems.map((item) => (
          <button
            key={item.id}
            type="button"
            className={`nav-item ${activePage === item.id ? 'active' : ''}`}
            onClick={() => onNavigate(item.id)}
          >
            {item.icon}
            <span className="nav-item-label">{item.label}</span>
            {item.badge !== undefined && item.badge > 0 && (
              <span className="nav-badge">{item.badge}</span>
            )}
          </button>
        ))}
      </nav>

      <div className="sidebar-footer">
        <button type="button" className="nav-item danger" onClick={onExit}>
          <LogOut size={18} />
          <span className="nav-item-label">Exit</span>
        </button>

        <div className="sidebar-status-pill">
          <span
            className={`dot ${readyPrinterCount > 0 ? 'green' : totalPrinterCount > 0 ? 'amber' : 'red'}`}
          />
          <span>
            {totalPrinterCount === 0
              ? 'No printers detected'
              : `${readyPrinterCount} / ${totalPrinterCount} printers ready`}
          </span>
        </div>
      </div>
    </aside>
  );
};
