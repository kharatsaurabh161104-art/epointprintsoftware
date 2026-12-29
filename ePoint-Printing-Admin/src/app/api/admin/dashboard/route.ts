import { NextResponse } from 'next/server';
import { requireAdminApi } from '@/lib/auth';
import { getDashboardData } from '@/lib/repo';

export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  const auth = await requireAdminApi();
  if (!auth.ok) return auth.response;

  const url = new URL(req.url);
  const data = await getDashboardData({
    range: url.searchParams.get('range'),
    from: url.searchParams.get('from'),
    to: url.searchParams.get('to'),
    shopId: url.searchParams.get('shopId'),
    module: url.searchParams.get('module'),
  });

  return NextResponse.json({ ok: true, ...data });
}
