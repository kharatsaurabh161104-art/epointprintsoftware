import { NextResponse } from 'next/server';
import { loadSigningKeys } from '@/lib/crypto';
import { dbQuery } from '@/lib/db';

export const dynamic = 'force-dynamic';

export async function GET() {
  let signingKeysConfigured = false;
  try {
    loadSigningKeys();
    signingKeysConfigured = true;
  } catch {
    signingKeysConfigured = false;
  }

  try {
    await dbQuery('SELECT 1 AS ok');
    const ok = signingKeysConfigured;
    return NextResponse.json(
      {
        ok,
        service: 'ePoint-Printing-Admin',
        db: 'connected',
        engine: 'postgresql',
        signingKeysConfigured,
        ...(!signingKeysConfigured
          ? {
              warning:
                'Missing or invalid TRIAL_SIGNING_PRIVATE_KEY_PEM / TRIAL_SIGNING_PUBLIC_KEY_PEM environment variables.',
            }
          : {}),
        serverTimeUtc: new Date().toISOString(),
      },
      { status: ok ? 200 : 503 }
    );
  } catch (err) {
    console.error('[health] db ping failed:', err instanceof Error ? err.message : 'unknown');
    return NextResponse.json(
      {
        ok: false,
        service: 'ePoint-Printing-Admin',
        db: 'unavailable',
        engine: 'postgresql',
        signingKeysConfigured,
        error: 'Database unavailable.',
        serverTimeUtc: new Date().toISOString(),
      },
      { status: 503 }
    );
  }
}
