import { NextResponse } from 'next/server';
import { TRIAL_CONFIG } from '@/lib/config';

export const dynamic = 'force-dynamic';

export async function POST() {
  const res = NextResponse.json({ ok: true });
  res.cookies.set(TRIAL_CONFIG.adminCookieName, '', {
    httpOnly: true,
    sameSite: 'lax',
    secure: TRIAL_CONFIG.cookieSecure,
    path: '/',
    maxAge: 0,
  });
  return res;
}
