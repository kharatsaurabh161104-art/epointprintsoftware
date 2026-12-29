import { NextResponse } from 'next/server';
import { dbQuery } from '@/lib/db';

export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    await dbQuery('SELECT 1 AS ok');
    return NextResponse.json({
      ok: true,
      service: 'ePoint-Printing-Admin',
      db: 'connected',
      engine: 'postgresql',
      serverTimeUtc: new Date().toISOString(),
    });
  } catch (err) {
    return NextResponse.json(
      {
        ok: false,
        service: 'ePoint-Printing-Admin',
        db: 'unavailable',
        engine: 'postgresql',
        error: err instanceof Error ? err.message : 'Database ping failed',
        serverTimeUtc: new Date().toISOString(),
      },
      { status: 503 }
    );
  }
}
