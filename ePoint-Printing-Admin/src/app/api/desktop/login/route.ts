import { NextResponse } from 'next/server';
import { z } from 'zod';
import { desktopLogin } from '@/lib/repo';

export const dynamic = 'force-dynamic';

const loginSchema = z
  .object({
    email: z.string().trim().min(2).max(120).optional(),
    username: z.string().trim().min(2).max(120).optional(),
    password: z.string().min(1).max(128),
    deviceId: z
      .string()
      .trim()
      .min(6)
      .max(64)
      .regex(/^[A-Za-z0-9-]+$/),
    deviceName: z.string().max(80).optional(),
    platform: z.string().max(24).optional(),
    appVersion: z.string().max(32).optional(),
  })
  .refine((v) => Boolean(v.email || v.username), {
    message: 'Email address is required.',
  });

export async function POST(req: Request) {
  try {
    const body = await req.json().catch(() => null);
    const parsed = loginSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { ok: false, code: 'VALIDATION_ERROR', error: 'Invalid login request fields.' },
        { status: 400 }
      );
    }

    const result = await desktopLogin(parsed.data);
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
    console.error('[desktop/login] error:', msg);
    if (/Missing Ed25519|Invalid PEM|TRIAL_SIGNING_|error:1E08010C|DECODER routines|createPrivateKey|createPublicKey/i.test(msg)) {
      const isSafeStructural = /^(Missing Ed25519|Invalid PEM|TRIAL_SIGNING_)/.test(msg);
      return NextResponse.json(
        {
          ok: false,
          code: 'SIGNING_KEYS_ERROR',
          error: isSafeStructural
            ? msg
            : 'Server signing keys are missing or invalid. Configure TRIAL_SIGNING_PRIVATE_KEY_PEM and TRIAL_SIGNING_PUBLIC_KEY_PEM in Vercel and redeploy.',
        },
        { status: 500 }
      );
    }
    if (/DATABASE_URL|ECONNREFUSED|ENOTFOUND|ETIMEDOUT|password authentication|SSL/i.test(msg)) {
      return NextResponse.json(
        {
          ok: false,
          code: 'DB_ERROR',
          error: 'Database connection failed on the server. Check DATABASE_URL in Vercel and redeploy.',
        },
        { status: 500 }
      );
    }
    return NextResponse.json(
      { ok: false, code: 'SERVER_ERROR', error: 'Authentication service error.' },
      { status: 500 }
    );
  }
}
