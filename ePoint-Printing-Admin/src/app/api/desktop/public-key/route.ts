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
    return NextResponse.json(
      { ok: false, error: err instanceof Error ? err.message : 'Signing key unavailable' },
      { status: 500 }
    );
  }
}
