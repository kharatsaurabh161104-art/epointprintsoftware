import { NextResponse } from 'next/server';
import { verifyDesktopBearer } from '@/lib/auth';
import { desktopEventsBatchSchema } from '@/lib/privacy';
import { ingestDesktopEvents } from '@/lib/repo';

export const dynamic = 'force-dynamic';

export async function POST(req: Request) {
  const auth = verifyDesktopBearer(req);
  if (!auth.ok) return auth.response;

  try {
    const body = await req.json().catch(() => null);
    const parsed = desktopEventsBatchSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        {
          ok: false,
          code: 'INVALID_TELEMETRY',
          error: 'Rejected telemetry payload: only non-sensitive metadata and allowed fields are accepted.',
        },
        { status: 400 }
      );
    }

    const res = await ingestDesktopEvents(auth.payload, parsed.data);
    if (!res.ok) {
      return NextResponse.json({ ok: false, code: res.code, error: res.error }, { status: res.status });
    }
    return NextResponse.json(res);
  } catch (err) {
    console.error('[desktop/events] error:', err instanceof Error ? err.message : 'unknown');
    return NextResponse.json({ ok: false, error: 'Telemetry ingestion failed.' }, { status: 500 });
  }
}
