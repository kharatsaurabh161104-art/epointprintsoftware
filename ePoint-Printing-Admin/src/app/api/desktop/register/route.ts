import { NextResponse } from 'next/server';
import { z } from 'zod';
import { desktopRegister } from '@/lib/repo';

export const dynamic = 'force-dynamic';

const registerSchema = z.object({
  fullName: z.string().trim().min(2, 'Full name must be at least 2 characters.').max(100),
  email: z.string().trim().email('Please enter a valid email address.').max(120),
  password: z
    .string()
    .min(8, 'Password must be at least 8 characters.')
    .max(128)
    .regex(/[A-Z]/, 'Password must contain at least one uppercase letter.')
    .regex(/[a-z]/, 'Password must contain at least one lowercase letter.')
    .regex(/[0-9]/, 'Password must contain at least one number.'),
  deviceId: z
    .string()
    .trim()
    .min(6)
    .max(64)
    .regex(/^[A-Za-z0-9-]+$/),
  deviceName: z.string().max(80).optional(),
  platform: z.string().max(24).optional(),
  appVersion: z.string().max(32).optional(),
});

export async function POST(req: Request) {
  try {
    const body = await req.json().catch(() => null);
    const parsed = registerSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        {
          ok: false,
          code: 'VALIDATION_ERROR',
          error: parsed.error.issues[0]?.message || 'Invalid registration details.',
        },
        { status: 400 }
      );
    }

    const result = await desktopRegister(parsed.data);
    if (!result.ok) {
      return NextResponse.json(
        { ok: false, code: result.code, error: result.error },
        { status: result.status }
      );
    }

    return NextResponse.json(result, { status: 201 });
  } catch (err: unknown) {
    const pgErr = err as { code?: string };
    if (pgErr && pgErr.code === '23505') {
      return NextResponse.json(
        {
          ok: false,
          code: 'EMAIL_EXISTS',
          error: 'An account with this email address already exists. Please log in instead.',
        },
        { status: 409 }
      );
    }
    const msg = err instanceof Error ? err.message : 'unknown';
    console.error('[desktop/register] error:', msg);
    if (/DATABASE_URL|ECONNREFUSED|ENOTFOUND|ETIMEDOUT|password authentication|SSL/i.test(msg)) {
      return NextResponse.json(
        { ok: false, code: 'DB_ERROR', error: 'Database connection error. Please try again shortly.' },
        { status: 503 }
      );
    }
    return NextResponse.json(
      { ok: false, code: 'SERVER_ERROR', error: 'Registration service temporarily unavailable.' },
      { status: 500 }
    );
  }
}
