import { NextResponse } from 'next/server';
import { requireAdminApi } from '@/lib/auth';
import { getShopReport } from '@/lib/repo';

export const dynamic = 'force-dynamic';

export async function GET(_req: Request, context: { params: Promise<{ id: string }> }) {
  const auth = await requireAdminApi();
  if (!auth.ok) return auth.response;

  const { id } = await context.params;
  const report = await getShopReport(id);
  if (!report) return NextResponse.json({ ok: false, error: 'Shop not found.' }, { status: 404 });
  return NextResponse.json({ ok: true, ...report });
}
