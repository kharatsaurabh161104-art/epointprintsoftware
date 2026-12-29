import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';

export async function buildShopReportPdf(report: {
  shop: {
    shopCode: string;
    shopName: string;
    ownerName: string;
    mobileNumber: string;
    email: string;
    address: string;
    username: string;
    effectiveStatus: string;
    lastLoginAt: Date | string | null;
    lastOnlineAt: Date | string | null;
    lastAppVersion: string;
  };
  trial: {
    durationDays: number;
    trialStartedAt: Date | string | null;
    trialExpiresAt: Date | string | null;
  } | null;
  remainingDays: number | null;
  devices: Array<{ deviceId: string; deviceName: string; status: string; appVersion: string; lastOnlineAt: Date | string }>;
  totals: { totalJobs: number; totalPages: number; totalSheets: number; failedJobs: number; completedJobs: number; submittedJobs: number };
  moduleStats: Record<string, { jobs: number; pages: number; sheets: number; cards: number; failed: number }>;
  daily: Array<{ date: string; jobs: number; pages: number; sheets: number }>;
}): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.setTitle(`ePoint Shop Report - ${report.shop.shopCode}`);
  doc.setCreator('ePoint Smart Print Portal Admin');

  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);

  let page = doc.addPage([595.28, 841.89]);
  const margin = 42;
  let y = 800;

  const ensureSpace = (needed: number) => {
    if (y - needed < 46) {
      page = doc.addPage([595.28, 841.89]);
      y = 800;
    }
  };

  const drawLine = (text: string, size = 10, isBold = false, color = rgb(0.08, 0.12, 0.2)) => {
    ensureSpace(size + 8);
    const safe = text.replace(/[^\x20-\x7E]/g, '?');
    page.drawText(safe, { x: margin, y, size, font: isBold ? bold : font, color });
    y -= size + 6;
  };

  const fmtDate = (v: Date | string | null | undefined) => {
    if (!v) return 'Not yet started';
    return new Date(v).toISOString().replace('T', ' ').slice(0, 19) + ' UTC';
  };

  // Header
  drawLine('ePoint Smart Print Portal - Shop Usage Report', 16, true, rgb(0.03, 0.12, 0.28));
  drawLine(`Generated: ${fmtDate(new Date())}`, 9, false, rgb(0.4, 0.45, 0.55));
  y -= 8;

  // Shop Details
  drawLine('Shop Details', 12, true, rgb(0, 0.34, 0.85));
  drawLine(`Shop ID: ${report.shop.shopCode}    |    Status: ${report.shop.effectiveStatus.toUpperCase()}`, 10, true);
  drawLine(`Shop Name: ${report.shop.shopName}    |    Owner: ${report.shop.ownerName}`);
  drawLine(`Mobile: ${report.shop.mobileNumber}    |    Username: ${report.shop.username}`);
  if (report.shop.email) drawLine(`Email: ${report.shop.email}`);
  drawLine(`Address: ${report.shop.address}`);
  drawLine(`App Version: ${report.shop.lastAppVersion || '-'}    |    Last Online: ${fmtDate(report.shop.lastOnlineAt)}`);
  y -= 8;

  // Trial Details
  drawLine('15-Day Trial Subscription', 12, true, rgb(0, 0.34, 0.85));
  drawLine(`Duration: ${report.trial?.durationDays ?? 15} days    |    Remaining: ${report.remainingDays ?? 'Pending first login'} day(s)`);
  drawLine(`Trial Started: ${fmtDate(report.trial?.trialStartedAt)}    |    Expires: ${fmtDate(report.trial?.trialExpiresAt)}`);
  y -= 8;

  // Summary Totals
  drawLine('Overall Usage Summary', 12, true, rgb(0, 0.34, 0.85));
  drawLine(
    `Total Jobs: ${report.totals.totalJobs}  |  Completed (Spooler): ${report.totals.completedJobs}  |  Submitted: ${report.totals.submittedJobs}  |  Failed: ${report.totals.failedJobs}`,
    10,
    true
  );
  drawLine(`Total Pages: ${report.totals.totalPages}  |  Total Physical Sheets: ${report.totals.totalSheets}`, 10, true);
  y -= 8;

  // Module Breakdown
  drawLine('Module-wise Usage', 12, true, rgb(0, 0.34, 0.85));
  const mods = Object.entries(report.moduleStats);
  if (mods.length === 0) {
    drawLine('No printing activity recorded yet.');
  } else {
    for (const [mod, st] of mods) {
      drawLine(`${mod.toUpperCase().padEnd(12)} | Jobs: ${st.jobs} | Pages: ${st.pages} | Sheets: ${st.sheets} | Cards: ${st.cards} | Failed: ${st.failed}`, 9.5);
    }
  }
  y -= 8;

  // Registered Devices
  drawLine(`Authorized Devices (${report.devices.length})`, 12, true, rgb(0, 0.34, 0.85));
  if (report.devices.length === 0) {
    drawLine('No devices registered yet.');
  } else {
    for (const d of report.devices) {
      drawLine(`${d.deviceId}  |  ${d.deviceName}  |  ${d.status.toUpperCase()}  |  v${d.appVersion || '-'}  |  Last: ${fmtDate(d.lastOnlineAt)}`, 8.5);
    }
  }
  y -= 8;

  // Daily History
  drawLine('Daily Activity History', 12, true, rgb(0, 0.34, 0.85));
  if (report.daily.length === 0) {
    drawLine('No daily activity yet.');
  } else {
    for (const row of report.daily.slice(-30)) {
      drawLine(`${row.date}  |  Jobs: ${row.jobs}  |  Pages: ${row.pages}  |  Physical Sheets: ${row.sheets}`, 9.5);
    }
  }

  return doc.save();
}
