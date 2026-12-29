import { NextResponse } from 'next/server';
import { requireAdminApi } from '@/lib/auth';
import { dbQuery } from '@/lib/db';
import { mapActivity, mapAudit } from '@/lib/repo';

export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  const auth = await requireAdminApi();
  if (!auth.ok) return auth.response;

  const url = new URL(req.url);
  const type = url.searchParams.get('type') === 'audit' ? 'audit' : 'activity';
  const search = (url.searchParams.get('search') || '').trim();
  const shopId = url.searchParams.get('shopId') || '';
  const moduleFilter = url.searchParams.get('module') || '';
  const limit = Math.max(10, Math.min(250, Number(url.searchParams.get('limit')) || 100));

  if (type === 'audit') {
    const where: string[] = [];
    const params: unknown[] = [];
    if (shopId && shopId !== 'all') {
      params.push(shopId);
      where.push(`target_shop_id = $${params.length}`);
    }
    if (search) {
      params.push(`%${search}%`);
      const p = `$${params.length}`;
      where.push(`(action ILIKE ${p} OR details ILIKE ${p} OR COALESCE(target_shop_code,'') ILIKE ${p} OR admin_username ILIKE ${p})`);
    }
    params.push(limit);
    const resDb = await dbQuery(
      `SELECT * FROM admin_audit_logs ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY created_at DESC LIMIT $${params.length}`,
      params
    );
    return NextResponse.json({ ok: true, type: 'audit', items: resDb.rows.map(mapAudit) });
  }

  const where: string[] = [];
  const params: unknown[] = [];
  if (shopId && shopId !== 'all') {
    params.push(shopId);
    where.push(`shop_id = $${params.length}`);
  }
  if (moduleFilter && moduleFilter !== 'all') {
    params.push(moduleFilter);
    where.push(`module = $${params.length}`);
  }
  if (search) {
    params.push(`%${search}%`);
    const p = `$${params.length}`;
    where.push(`(shop_code ILIKE ${p} OR shop_name ILIKE ${p} OR device_id ILIKE ${p} OR event_type ILIKE ${p} OR message ILIKE ${p} OR status ILIKE ${p})`);
  }
  params.push(limit);
  const resDb = await dbQuery(
    `SELECT * FROM activity_logs ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY timestamp DESC LIMIT $${params.length}`,
    params
  );
  return NextResponse.json({ ok: true, type: 'activity', items: resDb.rows.map(mapActivity) });
}
