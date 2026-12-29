import { NextResponse } from 'next/server';
import { z } from 'zod';
import { requireAdminApi } from '@/lib/auth';
import { hashPassword } from '@/lib/crypto';
import { dbQuery } from '@/lib/db';
import { getShopReport, mapShop, mapTrial, recordAdminAudit } from '@/lib/repo';

export const dynamic = 'force-dynamic';

const DAY_MS = 24 * 60 * 60 * 1000;

const patchSchema = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('edit'),
    shopName: z.string().trim().min(2).max(100),
    ownerName: z.string().trim().min(2).max(100),
    mobileNumber: z.string().trim().min(6).max(20),
    email: z.string().trim().email().or(z.literal('')).optional(),
    address: z.string().trim().min(3).max(300),
    notes: z.string().max(400).optional(),
  }),
  z.object({ action: z.literal('approve') }),
  z.object({ action: z.literal('reject'), reason: z.string().max(240).optional() }),
  z.object({ action: z.literal('activate') }),
  z.object({ action: z.literal('block'), reason: z.string().max(240).optional() }),
  z.object({ action: z.literal('revoke'), reason: z.string().max(240).optional() }),
  z.object({ action: z.literal('reset_password'), newPassword: z.string().min(8).max(128) }),
  z.object({
    action: z.literal('extend_trial'),
    extendDays: z.number().int().min(1).max(365),
    reason: z.string().max(240).optional(),
  }),
]);

export async function GET(_req: Request, context: { params: Promise<{ id: string }> }) {
  const auth = await requireAdminApi();
  if (!auth.ok) return auth.response;

  const { id } = await context.params;
  const report = await getShopReport(id);
  if (!report) return NextResponse.json({ ok: false, error: 'Shop not found.' }, { status: 404 });
  return NextResponse.json({ ok: true, ...report });
}

export async function PATCH(req: Request, context: { params: Promise<{ id: string }> }) {
  const auth = await requireAdminApi();
  if (!auth.ok) return auth.response;

  const { id } = await context.params;
  const body = await req.json().catch(() => null);
  const parsed = patchSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { ok: false, error: parsed.error.issues[0]?.message || 'Invalid update request.' },
      { status: 400 }
    );
  }

  const shopRes = await dbQuery(`SELECT * FROM shops WHERE id = $1 LIMIT 1`, [id]);
  const shop = shopRes.rows[0] ? mapShop(shopRes.rows[0]) : null;
  if (!shop) return NextResponse.json({ ok: false, error: 'Shop not found.' }, { status: 404 });

  const now = new Date();
  const data = parsed.data;

  if (data.action === 'edit') {
    await dbQuery(
      `UPDATE shops SET shop_name=$2, owner_name=$3, mobile_number=$4, email=$5, address=$6, notes=$7, updated_at=$8 WHERE id=$1`,
      [id, data.shopName, data.ownerName, data.mobileNumber, (data.email || '').toLowerCase(), data.address, data.notes || '', now]
    );
    await recordAdminAudit({
      adminId: auth.session.adminId,
      adminUsername: auth.session.username,
      action: 'shop_updated',
      targetShopId: shop._id,
      targetShopCode: shop.shopCode,
      details: `Updated shop profile for "${data.shopName}".`,
    });
  } else if (data.action === 'approve') {
    const trialRes = await dbQuery(`SELECT * FROM trial_subscriptions WHERE shop_id=$1 LIMIT 1`, [id]);
    const trial = trialRes.rows[0] ? mapTrial(trialRes.rows[0]) : null;
    const expired = trial?.trialExpiresAt && trial.trialExpiresAt.getTime() <= now.getTime();
    await dbQuery(`UPDATE shops SET status=$2, updated_at=$3 WHERE id=$1`, [id, expired ? 'expired' : 'active', now]);
    if (trial) {
      await dbQuery(`UPDATE trial_subscriptions SET status=$2, updated_at=$3 WHERE id=$1`, [
        trial._id,
        expired ? 'expired' : trial.trialStartedAt ? 'active' : 'pending_first_login',
        now,
      ]);
    }
    await recordAdminAudit({
      adminId: auth.session.adminId,
      adminUsername: auth.session.username,
      action: 'shop_approved',
      targetShopId: shop._id,
      targetShopCode: shop.shopCode,
      details: `Approved registration for "${shop.shopName}" (${shop.email || shop.username}). Trial starts on first successful desktop login.`,
    });
  } else if (data.action === 'reject') {
    await dbQuery(`UPDATE shops SET status='rejected', updated_at=$2 WHERE id=$1`, [id, now]);
    await dbQuery(`UPDATE trial_subscriptions SET status='rejected', updated_at=$2 WHERE shop_id=$1`, [id, now]);
    await recordAdminAudit({
      adminId: auth.session.adminId,
      adminUsername: auth.session.username,
      action: 'shop_rejected',
      targetShopId: shop._id,
      targetShopCode: shop.shopCode,
      details: `Rejected registration for "${shop.shopName}" (${shop.email || shop.username}).${data.reason ? ` Reason: ${data.reason}` : ''}`,
    });
  } else if (data.action === 'activate') {
    const trialRes = await dbQuery(`SELECT * FROM trial_subscriptions WHERE shop_id=$1 LIMIT 1`, [id]);
    const trial = trialRes.rows[0] ? mapTrial(trialRes.rows[0]) : null;
    const expired = trial?.trialExpiresAt && trial.trialExpiresAt.getTime() <= now.getTime();
    await dbQuery(`UPDATE shops SET status=$2, updated_at=$3 WHERE id=$1`, [id, expired ? 'expired' : 'active', now]);
    if (trial) {
      await dbQuery(`UPDATE trial_subscriptions SET status=$2, updated_at=$3 WHERE id=$1`, [
        trial._id,
        expired ? 'expired' : trial.trialStartedAt ? 'active' : 'pending_first_login',
        now,
      ]);
    }
    await recordAdminAudit({
      adminId: auth.session.adminId,
      adminUsername: auth.session.username,
      action: 'shop_activated',
      targetShopId: shop._id,
      targetShopCode: shop.shopCode,
      details: expired
        ? `Unblocked shop "${shop.shopName}" (trial remains expired; extend trial to restore access).`
        : `Activated shop "${shop.shopName}".`,
    });
  } else if (data.action === 'block') {
    await dbQuery(`UPDATE shops SET status='blocked', updated_at=$2 WHERE id=$1`, [id, now]);
    await dbQuery(`UPDATE trial_subscriptions SET status='blocked', updated_at=$2 WHERE shop_id=$1`, [id, now]);
    await recordAdminAudit({
      adminId: auth.session.adminId,
      adminUsername: auth.session.username,
      action: 'shop_blocked',
      targetShopId: shop._id,
      targetShopCode: shop.shopCode,
      details: `Temporarily blocked "${shop.shopName}".${data.reason ? ` Reason: ${data.reason}` : ''}`,
    });
  } else if (data.action === 'revoke') {
    await dbQuery(`UPDATE shops SET status='revoked', updated_at=$2 WHERE id=$1`, [id, now]);
    await dbQuery(`UPDATE trial_subscriptions SET status='revoked', updated_at=$2 WHERE shop_id=$1`, [id, now]);
    await recordAdminAudit({
      adminId: auth.session.adminId,
      adminUsername: auth.session.username,
      action: 'shop_revoked',
      targetShopId: shop._id,
      targetShopCode: shop.shopCode,
      details: `Permanently revoked access for "${shop.shopName}".${data.reason ? ` Reason: ${data.reason}` : ''}`,
    });
  } else if (data.action === 'reset_password') {
    await dbQuery(`UPDATE shops SET password_hash=$2, updated_at=$3 WHERE id=$1`, [id, hashPassword(data.newPassword), now]);
    await recordAdminAudit({
      adminId: auth.session.adminId,
      adminUsername: auth.session.username,
      action: 'password_reset',
      targetShopId: shop._id,
      targetShopCode: shop.shopCode,
      details: `Reset login password for "${shop.shopName}".`,
    });
  } else if (data.action === 'extend_trial') {
    const trialRes = await dbQuery(`SELECT * FROM trial_subscriptions WHERE shop_id=$1 LIMIT 1`, [id]);
    const trial = trialRes.rows[0] ? mapTrial(trialRes.rows[0]) : null;
    if (!trial) {
      return NextResponse.json({ ok: false, error: 'Trial subscription missing.' }, { status: 404 });
    }
    if (trial.trialExpiresAt) {
      const baseMs = Math.max(now.getTime(), trial.trialExpiresAt.getTime());
      const newExpiry = new Date(baseMs + data.extendDays * DAY_MS);
      const nextTrialStatus = shop.status === 'blocked' ? 'blocked' : shop.status === 'revoked' ? 'revoked' : 'active';
      await dbQuery(
        `UPDATE trial_subscriptions SET trial_expires_at=$2, status=$3, extended_days_total=extended_days_total+$4, updated_at=$5 WHERE id=$1`,
        [trial._id, newExpiry, nextTrialStatus, data.extendDays, now]
      );
      if (shop.status === 'expired') {
        await dbQuery(`UPDATE shops SET status='active', updated_at=$2 WHERE id=$1`, [id, now]);
      }
      await recordAdminAudit({
        adminId: auth.session.adminId,
        adminUsername: auth.session.username,
        action: 'trial_extended',
        targetShopId: shop._id,
        targetShopCode: shop.shopCode,
        details: `Extended trial by ${data.extendDays} day(s) until ${newExpiry.toISOString()}.${data.reason ? ` Reason: ${data.reason}` : ''}`,
      });
    } else {
      await dbQuery(
        `UPDATE trial_subscriptions SET duration_days=duration_days+$2, extended_days_total=extended_days_total+$2, updated_at=$3 WHERE id=$1`,
        [trial._id, data.extendDays, now]
      );
      await dbQuery(
        `UPDATE shops SET trial_duration_days=trial_duration_days+$2, updated_at=$3 WHERE id=$1`,
        [id, data.extendDays, now]
      );
      await recordAdminAudit({
        adminId: auth.session.adminId,
        adminUsername: auth.session.username,
        action: 'trial_extended',
        targetShopId: shop._id,
        targetShopCode: shop.shopCode,
        details: `Increased pending trial duration by ${data.extendDays} day(s) (not yet started).${data.reason ? ` Reason: ${data.reason}` : ''}`,
      });
    }
  }

  const report = await getShopReport(id);
  return NextResponse.json({ ok: true, ...report });
}

export async function DELETE(_req: Request, context: { params: Promise<{ id: string }> }) {
  const auth = await requireAdminApi();
  if (!auth.ok) return auth.response;

  const { id } = await context.params;
  const shopRes = await dbQuery(`SELECT * FROM shops WHERE id = $1 LIMIT 1`, [id]);
  const shop = shopRes.rows[0] ? mapShop(shopRes.rows[0]) : null;
  if (!shop) return NextResponse.json({ ok: false, error: 'Shop not found.' }, { status: 404 });

  // CASCADE removes shop_devices & trial_subscriptions; usage_events, print_job_summaries, activity_logs & admin_audit_logs stay retained!
  await dbQuery(`DELETE FROM shops WHERE id = $1`, [id]);

  await recordAdminAudit({
    adminId: auth.session.adminId,
    adminUsername: auth.session.username,
    action: 'shop_deleted',
    targetShopId: shop._id,
    targetShopCode: shop.shopCode,
    details: `Deleted shop account "${shop.shopName}" (@${shop.username}). Historical usage stats retained.`,
  });

  return NextResponse.json({ ok: true });
}
