import { NextResponse } from 'next/server';
import { z } from 'zod';
import { requireAdminApi } from '@/lib/auth';
import { dbQuery } from '@/lib/db';
import { computeRemainingDays, createShopRecord, effectiveShopStatus, mapShop, mapTrial } from '@/lib/repo';

export const dynamic = 'force-dynamic';

const createShopSchema = z.object({
  shopName: z.string().trim().min(2).max(100),
  ownerName: z.string().trim().min(2).max(100),
  mobileNumber: z.string().trim().min(6).max(20),
  email: z.string().trim().email().or(z.literal('')).optional(),
  address: z.string().trim().min(3).max(300),
  username: z
    .string()
    .trim()
    .min(3)
    .max(40)
    .regex(/^[a-zA-Z0-9._-]+$/),
  password: z.string().min(6).max(128),
  trialDurationDays: z.number().int().min(1).max(365).optional(),
  notes: z.string().max(400).optional(),
});

export async function GET(req: Request) {
  const auth = await requireAdminApi();
  if (!auth.ok) return auth.response;

  const url = new URL(req.url);
  const search = (url.searchParams.get('search') || '').trim().toLowerCase();
  const statusFilter = (url.searchParams.get('status') || 'all').toLowerCase();

  const now = new Date();
  const [shopsRes, trialsRes, devRes, jobAggRes] = await Promise.all([
    dbQuery(`SELECT * FROM shops ORDER BY created_at DESC`),
    dbQuery(`SELECT * FROM trial_subscriptions`),
    dbQuery(
      `SELECT shop_id,
              COUNT(*)::int AS total_devices,
              COUNT(*) FILTER (WHERE status='active')::int AS active_devices
       FROM shop_devices GROUP BY shop_id`
    ),
    dbQuery(
      `SELECT shop_id,
              COUNT(*)::int AS jobs,
              COALESCE(SUM(pages_count),0)::int AS pages,
              COALESCE(SUM(sheets_count),0)::int AS sheets
       FROM print_job_summaries GROUP BY shop_id`
    ),
  ]);

  const trialMap = new Map(trialsRes.rows.map((r) => {
    const t = mapTrial(r);
    return [t.shopId, t];
  }));
  const devMap = new Map(devRes.rows.map((r) => [String(r.shop_id), { active: Number(r.active_devices), total: Number(r.total_devices) }]));
  const jobMap = new Map(jobAggRes.rows.map((r) => [String(r.shop_id), { jobs: Number(r.jobs), pages: Number(r.pages), sheets: Number(r.sheets) }]));

  let rows = shopsRes.rows.map((raw) => {
    const s = mapShop(raw);
    const { passwordHash: _omit, ...safeShop } = s;
    const trial = trialMap.get(s._id) ?? null;
    const effStatus = effectiveShopStatus(s, trial, now);
    const devCounts = devMap.get(s._id) || { active: 0, total: 0 };
    const usage = jobMap.get(s._id) || { jobs: 0, pages: 0, sheets: 0 };
    return {
      ...safeShop,
      effectiveStatus: effStatus,
      trial: trial
        ? {
            durationDays: trial.durationDays,
            trialStartedAt: trial.trialStartedAt,
            trialExpiresAt: trial.trialExpiresAt,
            status: trial.status,
            extendedDaysTotal: trial.extendedDaysTotal,
          }
        : null,
      remainingDays: computeRemainingDays(trial?.trialExpiresAt ?? null, now),
      activeDevices: devCounts.active,
      totalDevices: devCounts.total,
      usage,
    };
  });

  if (statusFilter !== 'all') {
    rows = rows.filter((r) => r.effectiveStatus === statusFilter);
  }
  if (search) {
    rows = rows.filter(
      (r) =>
        r.shopName.toLowerCase().includes(search) ||
        r.ownerName.toLowerCase().includes(search) ||
        r.shopCode.toLowerCase().includes(search) ||
        r.username.toLowerCase().includes(search) ||
        (r.email || '').toLowerCase().includes(search) ||
        r.mobileNumber.toLowerCase().includes(search)
    );
  }

  return NextResponse.json({ ok: true, shops: rows });
}

export async function POST(req: Request) {
  const auth = await requireAdminApi();
  if (!auth.ok) return auth.response;

  const body = await req.json().catch(() => null);
  const parsed = createShopSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { ok: false, error: parsed.error.issues[0]?.message || 'Invalid shop details.' },
      { status: 400 }
    );
  }

  try {
    const created = await createShopRecord({
      ...parsed.data,
      admin: { adminId: auth.session.adminId, username: auth.session.username },
    });
    return NextResponse.json({ ok: true, ...created }, { status: 201 });
  } catch (err: unknown) {
    const pgErr = err as { code?: string };
    if (pgErr && pgErr.code === '23505') {
      return NextResponse.json(
        { ok: false, error: 'A shop with that username or email already exists.' },
        { status: 409 }
      );
    }
    console.error('[admin/shops POST] error:', err instanceof Error ? err.message : 'unknown');
    return NextResponse.json({ ok: false, error: 'Failed to register shop.' }, { status: 500 });
  }
}
