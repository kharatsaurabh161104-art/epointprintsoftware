import { NextResponse } from 'next/server';
import { z } from 'zod';
import { requireAdminApi } from '@/lib/auth';
import { hashPassword, verifyPassword } from '@/lib/crypto';
import { dbQuery } from '@/lib/db';
import { mapAdmin, recordAdminAudit } from '@/lib/repo';

export const dynamic = 'force-dynamic';

const schema = z.object({
  currentPassword: z.string().min(1).max(128),
  newPassword: z.string().min(8).max(128),
});

export async function POST(req: Request) {
  const auth = await requireAdminApi();
  if (!auth.ok) return auth.response;

  const body = await req.json().catch(() => null);
  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { ok: false, error: 'Current password required; new password must be at least 8 characters.' },
      { status: 400 }
    );
  }

  const resDb = await dbQuery(`SELECT * FROM admins WHERE id = $1 LIMIT 1`, [auth.session.adminId]);
  const admin = resDb.rows[0] ? mapAdmin(resDb.rows[0]) : null;
  if (!admin || !verifyPassword(parsed.data.currentPassword, admin.passwordHash)) {
    return NextResponse.json({ ok: false, error: 'Current password is incorrect.' }, { status: 403 });
  }

  await dbQuery(`UPDATE admins SET password_hash = $2, updated_at = NOW() WHERE id = $1`, [
    admin._id,
    hashPassword(parsed.data.newPassword),
  ]);
  await recordAdminAudit({
    adminId: admin._id,
    adminUsername: admin.username,
    action: 'admin_password_changed',
    details: 'Administrator password updated.',
  });

  return NextResponse.json({ ok: true });
}
