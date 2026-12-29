import { cookies } from 'next/headers';
import { NextResponse } from 'next/server';
import { TRIAL_CONFIG } from './config';
import { verifyAdminSessionToken, verifyTrialLease, type AdminSessionPayload } from './crypto';
import type { SignedTrialLeasePayload } from './types';

export async function getAdminSession(): Promise<AdminSessionPayload | null> {
  const store = await cookies();
  const raw = store.get(TRIAL_CONFIG.adminCookieName)?.value;
  return verifyAdminSessionToken(raw);
}

export async function requireAdminApi(): Promise<
  { ok: true; session: AdminSessionPayload } | { ok: false; response: NextResponse }
> {
  const session = await getAdminSession();
  if (!session) {
    return {
      ok: false,
      response: NextResponse.json({ ok: false, error: 'Unauthorized. Admin login required.' }, { status: 401 }),
    };
  }
  return { ok: true, session };
}

export function extractBearerLease(req: Request): string | null {
  const auth = req.headers.get('authorization') || '';
  if (auth.startsWith('Bearer ')) {
    return auth.slice(7).trim() || null;
  }
  return null;
}

export function verifyDesktopBearer(
  req: Request
): { ok: true; token: string; payload: SignedTrialLeasePayload } | { ok: false; response: NextResponse } {
  const token = extractBearerLease(req);
  if (!token) {
    return {
      ok: false,
      response: NextResponse.json({ ok: false, code: 'MISSING_LEASE', error: 'Authorization lease required.' }, { status: 401 }),
    };
  }
  const verified = verifyTrialLease(token);
  if (!verified.ok) {
    return {
      ok: false,
      response: NextResponse.json({ ok: false, code: 'INVALID_LEASE', error: verified.error }, { status: 401 }),
    };
  }
  return { ok: true, token, payload: verified.payload };
}
