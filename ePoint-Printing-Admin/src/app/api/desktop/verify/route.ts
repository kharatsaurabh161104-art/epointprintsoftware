import { NextResponse } from 'next/server';
import { z } from 'zod';
import { verifyDesktopBearer } from '@/lib/auth';
import { desktopVerifyLease } from '@/lib/repo';

export const dynamic = 'force-dynamic';

const verifySchema = z.object({
  appVersion: z.string().max(32).optional(),
});

export async function POST(req: Request) {
  const auth = verifyDesktopBearer(req);
  if (!auth.ok) return auth.response;

  try {
    const raw = await req.json().catch(() => ({}));
    const parsed = verifySchema.safeParse(raw);
    const appVersion = parsed.success ? parsed.data.appVersion : undefined;

    const result = await desktopVerifyLease(auth.payload, appVersion);
    if (!result.ok) {
      return NextResponse.json(
        { ok: false, code: result.code, error: result.error },
        { status: result.status }
      );
    }

    return NextResponse.json({
      ok: true,
      token: result.token,
      lease: result.lease,
      remainingDays: result.remainingDays,
      serverTimeUtc: result.lease.serverTimeUtc,
    });
  } catch (err) {
    console.error('[desktop/verify] error:', err instanceof Error ? err.message : 'unknown');
    return NextResponse.json(
      { ok: false, code: 'SERVER_ERROR', error: 'Verification service error.' },
      { status: 500 }
    );
  }
}
