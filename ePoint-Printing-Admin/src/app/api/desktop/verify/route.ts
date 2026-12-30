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
    const msg = err instanceof Error ? err.message : 'unknown';
    console.error('[desktop/verify] error:', msg);
    if (/Missing Ed25519|error:1E08010C|DECODER routines|createPrivateKey|createPublicKey/i.test(msg)) {
      return NextResponse.json(
        {
          ok: false,
          code: 'SIGNING_KEYS_ERROR',
          error: 'Server configuration error: signing keys are missing or invalid.',
        },
        { status: 500 }
      );
    }
    if (/DATABASE_URL|ECONNREFUSED|ENOTFOUND|ETIMEDOUT|password authentication|SSL/i.test(msg)) {
      return NextResponse.json(
        { ok: false, code: 'DB_ERROR', error: 'Database connection error.' },
        { status: 503 }
      );
    }
    return NextResponse.json(
      { ok: false, code: 'SERVER_ERROR', error: 'Verification service temporarily unavailable.' },
      { status: 500 }
    );
  }
}
