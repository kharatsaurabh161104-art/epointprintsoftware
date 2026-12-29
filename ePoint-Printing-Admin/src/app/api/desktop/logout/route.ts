import { NextResponse } from 'next/server';
import { verifyDesktopBearer } from '@/lib/auth';
import { recordActivity } from '@/lib/repo';

export const dynamic = 'force-dynamic';

export async function POST(req: Request) {
  const auth = verifyDesktopBearer(req);
  if (!auth.ok) return auth.response;

  try {
    await recordActivity({
      shopId: auth.payload.shopId,
      shopCode: auth.payload.shopCode,
      shopName: auth.payload.shopName,
      deviceId: auth.payload.deviceId,
      eventType: 'logout',
      module: 'general',
      status: 'ok',
      message: 'Shop logged out from desktop app.',
    });
    return NextResponse.json({ ok: true });
  } catch (err) {
    console.error('[desktop/logout] error:', err instanceof Error ? err.message : 'unknown');
    return NextResponse.json({ ok: false, error: 'Failed to log logout event.' }, { status: 500 });
  }
}
