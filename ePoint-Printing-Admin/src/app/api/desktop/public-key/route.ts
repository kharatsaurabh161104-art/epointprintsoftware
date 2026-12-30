import { NextResponse } from 'next/server';
import { TRIAL_CONFIG } from '@/lib/config';
import { LEASE_PREFIX, loadSigningKeys } from '@/lib/crypto';

export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    const { publicKeyPem } = loadSigningKeys();
    return NextResponse.json({
      ok: true,
      prefix: LEASE_PREFIX,
      algorithm: 'Ed25519',
      publicKeyPem,
      policy: {
        defaultTrialDays: TRIAL_CONFIG.defaultTrialDays,
        onlineCheckIntervalHours: TRIAL_CONFIG.onlineCheckIntervalHours,
        offlineGracePeriodHours: TRIAL_CONFIG.offlineGracePeriodHours,
        maxDevicesPerShop: TRIAL_CONFIG.maxDevicesPerShop,
      },
    });
  } catch (err) {
    const safeMsg = err instanceof Error ? err.message : 'Server signing keys are missing or invalid.';
    const isSafeStructural = /^(Missing Ed25519|Invalid PEM|TRIAL_SIGNING_)/.test(safeMsg);
    console.error('[desktop/public-key] error:', safeMsg);
    return NextResponse.json(
      {
        ok: false,
        code: 'SIGNING_KEYS_ERROR',
        error: isSafeStructural ? safeMsg : 'Server signing keys are missing or invalid.',
      },
      { status: 500 }
    );
  }
}
