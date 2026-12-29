import { NextResponse } from 'next/server';
import { z } from 'zod';
import { requireAdminApi } from '@/lib/auth';
import { TRIAL_CONFIG } from '@/lib/config';
import { dbQuery } from '@/lib/db';
import { mapDevice, mapShop, recordAdminAudit } from '@/lib/repo';

export const dynamic = 'force-dynamic';

const schema = z.object({
  action: z.enum(['deactivate', 'reactivate', 'release']),
});

export async function POST(
  req: Request,
  context: { params: Promise<{ id: string; deviceId: string }> }
) {
  const auth = await requireAdminApi();
  if (!auth.ok) return auth.response;

  const { id, deviceId } = await context.params;
  const body = await req.json().catch(() => null);
  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ ok: false, error: 'Action must be deactivate, reactivate, or release.' }, { status: 400 });
  }

  const normDeviceId = decodeURIComponent(deviceId).toUpperCase();
  const [shopRes, devRes] = await Promise.all([
    dbQuery(`SELECT * FROM shops WHERE id = $1 LIMIT 1`, [id]),
    dbQuery(`SELECT * FROM shop_devices WHERE shop_id = $1 AND device_id = $2 LIMIT 1`, [id, normDeviceId]),
  ]);
  const shop = shopRes.rows[0] ? mapShop(shopRes.rows[0]) : null;
  const device = devRes.rows[0] ? mapDevice(devRes.rows[0]) : null;
  if (!shop || !device) {
    return NextResponse.json({ ok: false, error: 'Shop or device not found.' }, { status: 404 });
  }

  const now = new Date();
  if (parsed.data.action === 'deactivate') {
    await dbQuery(`UPDATE shop_devices SET status='deactivated', deactivated_at=$2 WHERE id=$1`, [device._id, now]);
    await recordAdminAudit({
      adminId: auth.session.adminId,
      adminUsername: auth.session.username,
      action: 'device_deactivated',
      targetShopId: shop._id,
      targetShopCode: shop.shopCode,
      details: `Deactivated device ${device.deviceId} (${device.deviceName}) for "${shop.shopName}".`,
    });
  } else if (parsed.data.action === 'release') {
    await dbQuery(`UPDATE shop_devices SET status='released', released_at=$2 WHERE id=$1`, [device._id, now]);
    await recordAdminAudit({
      adminId: auth.session.adminId,
      adminUsername: auth.session.username,
      action: 'device_released',
      targetShopId: shop._id,
      targetShopCode: shop.shopCode,
      details: `Released device slot ${device.deviceId} (${device.deviceName}) for "${shop.shopName}".`,
    });
  } else {
    const cntRes = await dbQuery(
      `SELECT COUNT(*)::int AS cnt FROM shop_devices WHERE shop_id = $1 AND status = 'active' AND id <> $2`,
      [shop._id, device._id]
    );
    const activeCount = Number(cntRes.rows[0].cnt);
    const limit = shop.maxDevices || TRIAL_CONFIG.maxDevicesPerShop;
    if (activeCount >= limit) {
      return NextResponse.json(
        { ok: false, error: `Cannot reactivate: shop already has ${activeCount}/${limit} active devices.` },
        { status: 409 }
      );
    }
    await dbQuery(`UPDATE shop_devices SET status='active', deactivated_at=NULL, released_at=NULL WHERE id=$1`, [device._id]);
    await recordAdminAudit({
      adminId: auth.session.adminId,
      adminUsername: auth.session.username,
      action: 'device_reactivated',
      targetShopId: shop._id,
      targetShopCode: shop.shopCode,
      details: `Reactivated device ${device.deviceId} (${device.deviceName}) for "${shop.shopName}".`,
    });
  }

  const listRes = await dbQuery(`SELECT * FROM shop_devices WHERE shop_id = $1 ORDER BY registered_at DESC`, [shop._id]);
  return NextResponse.json({ ok: true, devices: listRes.rows.map(mapDevice) });
}
