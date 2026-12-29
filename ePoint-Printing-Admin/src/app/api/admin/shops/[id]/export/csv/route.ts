import { NextResponse } from 'next/server';
import { requireAdminApi } from '@/lib/auth';
import { getShopReport } from '@/lib/repo';

export const dynamic = 'force-dynamic';

function csvCell(v: unknown): string {
  let s = v === null || v === undefined ? '' : String(v);
  // Prevent CSV formula injection in Excel/Sheets
  if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
  return `"${s.replace(/"/g, '""')}"`;
}

export async function GET(_req: Request, context: { params: Promise<{ id: string }> }) {
  const auth = await requireAdminApi();
  if (!auth.ok) return auth.response;

  const { id } = await context.params;
  const report = await getShopReport(id);
  if (!report) return NextResponse.json({ ok: false, error: 'Shop not found.' }, { status: 404 });

  const lines: string[] = [];
  lines.push(['Section', 'Field', 'Value'].map(csvCell).join(','));
  lines.push(['Shop', 'Shop ID', report.shop.shopCode].map(csvCell).join(','));
  lines.push(['Shop', 'Shop Name', report.shop.shopName].map(csvCell).join(','));
  lines.push(['Shop', 'Owner', report.shop.ownerName].map(csvCell).join(','));
  lines.push(['Shop', 'Mobile', report.shop.mobileNumber].map(csvCell).join(','));
  lines.push(['Shop', 'Status', report.shop.effectiveStatus].map(csvCell).join(','));
  lines.push(['Trial', 'Started (UTC)', report.trial?.trialStartedAt ? new Date(report.trial.trialStartedAt).toISOString() : 'Pending'].map(csvCell).join(','));
  lines.push(['Trial', 'Expires (UTC)', report.trial?.trialExpiresAt ? new Date(report.trial.trialExpiresAt).toISOString() : 'Pending'].map(csvCell).join(','));
  lines.push(['Trial', 'Remaining Days', report.remainingDays ?? 'Pending'].map(csvCell).join(','));
  lines.push(['Totals', 'Total Jobs', report.totals.totalJobs].map(csvCell).join(','));
  lines.push(['Totals', 'Completed (Spooler)', report.totals.completedJobs].map(csvCell).join(','));
  lines.push(['Totals', 'Submitted', report.totals.submittedJobs].map(csvCell).join(','));
  lines.push(['Totals', 'Failed', report.totals.failedJobs].map(csvCell).join(','));
  lines.push(['Totals', 'Total Pages', report.totals.totalPages].map(csvCell).join(','));
  lines.push(['Totals', 'Total Physical Sheets', report.totals.totalSheets].map(csvCell).join(','));
  lines.push('');

  lines.push(['Module', 'Jobs', 'Pages', 'Physical Sheets', 'Cards', 'Failed'].map(csvCell).join(','));
  for (const [mod, st] of Object.entries(report.moduleStats)) {
    lines.push([mod, st.jobs, st.pages, st.sheets, st.cards, st.failed].map(csvCell).join(','));
  }
  lines.push('');

  lines.push(['Date', 'Jobs', 'Pages', 'Physical Sheets'].map(csvCell).join(','));
  for (const d of report.daily) {
    lines.push([d.date, d.jobs, d.pages, d.sheets].map(csvCell).join(','));
  }
  lines.push('');

  lines.push(['Job ID', 'Module', 'Format', 'Pages', 'Sheets', 'Copies', 'Sides', 'Paper', 'Printer', 'Status', 'Spooler Confirmed', 'Submitted UTC'].map(csvCell).join(','));
  for (const j of report.recentJobs) {
    lines.push(
      [
        j.jobShortId,
        j.module,
        j.fileFormat,
        j.pagesCount,
        j.sheetsCount,
        j.copies,
        j.printSides,
        j.paperSize,
        j.printerModel,
        j.status,
        j.spoolerConfirmed ? 'Yes' : 'No',
        new Date(j.submittedAt).toISOString(),
      ]
        .map(csvCell)
        .join(',')
    );
  }

  return new NextResponse(lines.join('\r\n'), {
    status: 200,
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="ePoint-Report-${report.shop.shopCode}.csv"`,
      'Cache-Control': 'no-store',
    },
  });
}
