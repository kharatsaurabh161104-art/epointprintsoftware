import { NextResponse } from 'next/server';
import { requireAdminApi } from '@/lib/auth';
import { buildShopReportPdf } from '@/lib/pdfReport';
import { getShopReport } from '@/lib/repo';

export const dynamic = 'force-dynamic';

export async function GET(_req: Request, context: { params: Promise<{ id: string }> }) {
  const auth = await requireAdminApi();
  if (!auth.ok) return auth.response;

  const { id } = await context.params;
  const report = await getShopReport(id);
  if (!report) return NextResponse.json({ ok: false, error: 'Shop not found.' }, { status: 404 });

  const pdfBytes = await buildShopReportPdf(report);
  return new NextResponse(Buffer.from(pdfBytes), {
    status: 200,
    headers: {
      'Content-Type': 'application/pdf',
      'Content-Disposition': `attachment; filename="ePoint-Report-${report.shop.shopCode}.pdf"`,
      'Cache-Control': 'no-store',
    },
  });
}
