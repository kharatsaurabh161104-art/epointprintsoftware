'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { LayoutDashboard, Store, ScrollText, Settings, LogOut, Menu, X } from 'lucide-react';

interface AdminInfo {
  adminId: string;
  username: string;
  email: string;
  name: string;
}

const NAV_ITEMS = [
  { href: '/', label: 'Dashboard', icon: LayoutDashboard },
  { href: '/shops', label: 'Shops & Devices', icon: Store },
  { href: '/logs', label: 'Activity & Audit Logs', icon: ScrollText },
  { href: '/settings', label: 'Admin Settings', icon: Settings },
];

export default function AdminShell({
  title,
  subtitle,
  actions,
  children,
}: {
  title: string;
  subtitle?: string;
  actions?: React.ReactNode;
  children: React.ReactNode;
}) {
  const pathname = usePathname();
  const router = useRouter();
  const [admin, setAdmin] = useState<AdminInfo | null>(null);
  const [mobileOpen, setMobileOpen] = useState(false);

  useEffect(() => {
    let active = true;
    fetch('/api/admin/me', { cache: 'no-store' })
      .then(async (res) => {
        if (res.status === 401) {
          router.replace('/login');
          return;
        }
        const data = await res.json();
        if (active && data.ok) setAdmin(data.admin);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [router]);

  const handleLogout = async () => {
    await fetch('/api/admin/logout', { method: 'POST' });
    router.replace('/login');
  };

  return (
    <div className="app-shell">
      <aside className={`sidebar ${mobileOpen ? 'open' : ''}`}>
        <div className="sidebar-brand">
          <div className="sidebar-logo-wrap">
            <img src="/logo.png" alt="ePoint Logo" />
          </div>
          <div>
            <div className="sidebar-title">ePoint Smart Print</div>
            <div className="sidebar-sub">15-Day Trial Admin</div>
          </div>
          <button
            className="mobile-menu-btn"
            style={{ marginLeft: 'auto', background: 'transparent', borderColor: 'rgba(255,255,255,0.2)', color: '#fff' }}
            onClick={() => setMobileOpen(false)}
            aria-label="Close menu"
          >
            <X size={16} />
          </button>
        </div>

        <nav className="sidebar-nav">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const isActive = item.href === '/' ? pathname === '/' : pathname === item.href || pathname.startsWith(`${item.href}/`);
            return (
              <Link
                key={item.href}
                href={item.href}
                className={`nav-link ${isActive ? 'active' : ''}`}
                onClick={() => setMobileOpen(false)}
              >
                <Icon size={18} />
                <span>{item.label}</span>
              </Link>
            );
          })}
        </nav>

        <div className="sidebar-footer">
          {admin && (
            <div className="admin-chip">
              <strong>{admin.name}</strong>
              <span>@{admin.username}</span>
            </div>
          )}
          <button className="logout-btn" onClick={handleLogout}>
            <LogOut size={15} />
            <span>Sign Out</span>
          </button>
        </div>
      </aside>

      <div className="main-area">
        <header className="topbar">
          <div className="topbar-left">
            <button className="mobile-menu-btn" onClick={() => setMobileOpen(true)} aria-label="Open menu">
              <Menu size={18} />
            </button>
            <div>
              <h1 className="topbar-title">{title}</h1>
              {subtitle && <p className="topbar-sub">{subtitle}</p>}
            </div>
          </div>
          {actions && <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>{actions}</div>}
        </header>

        <main className="page-content">{children}</main>
      </div>
    </div>
  );
}
