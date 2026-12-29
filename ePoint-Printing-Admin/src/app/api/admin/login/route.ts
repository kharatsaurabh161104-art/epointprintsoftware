import { NextResponse } from 'next/server';
import { z } from 'zod';
import { TRIAL_CONFIG } from '@/lib/config';
import { createAdminSessionToken, verifyPassword } from '@/lib/crypto';
import { dbQuery } from '@/lib/db';
import { mapAdmin, recordAdminAudit } from '@/lib/repo';

export const dynamic = 'force-dynamic';

const schema = z.object({
  identifier: z.string().trim().min(2).max(120),
  password: z.string().min(1).max(128),
});

export async function POST(req: Request) {
  try {
    const body = await req.json().catch(() => null);
    const parsed = schema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ ok: false, error: 'Username/email and password are required.' }, { status: 400 });
    }

    const id = parsed.data.identifier.toLowerCase();
    const resDb = await dbQuery(`SELECT * FROM admins WHERE username = $1 OR email = $1 LIMIT 1`, [id]);
    const admin = resDb.rows[0] ? mapAdmin(resDb.rows[0]) : null;
    if (!admin || !verifyPassword(parsed.data.password, admin.passwordHash)) {
      return NextResponse.json({ ok: false, error: 'Invalid administrator credentials.' }, { status: 401 });
    }

    await dbQuery(`UPDATE admins SET last_login_at = NOW(), updated_at = NOW() WHERE id = $1`, [admin._id]);
    await recordAdminAudit({
      adminId: admin._id,
      adminUsername: admin.username,
      action: 'admin_login',
      details: 'Administrator signed in to web portal.',
    });

    const token = createAdminSessionToken(admin);
    const res = NextResponse.json({
      ok: true,
      admin: {
        adminId: admin._id,
        username: admin.username,
        email: admin.email,
        name: admin.name,
        role: admin.role,
      },
    });
    res.cookies.set(TRIAL_CONFIG.adminCookieName, token, {
      httpOnly: true,
      sameSite: 'lax',
      secure: TRIAL_CONFIG.cookieSecure,
      path: '/',
      maxAge: 60 * 60 * 24,
    });
    return res;
  } catch (err) {
    console.error('[admin/login] error:', err instanceof Error ? err.message : 'unknown');
    return NextResponse.json({ ok: false, error: 'Login failed due to server error.' }, { status: 500 });
  }
}
