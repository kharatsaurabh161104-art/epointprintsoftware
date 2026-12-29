import { NextResponse, type NextRequest } from 'next/server';

const PROTECTED_PREFIXES = ['/shops', '/logs', '/settings'];

export function middleware(req: NextRequest) {
  const { pathname } = req.nextUrl;
  const hasCookie = Boolean(req.cookies.get('epoint_admin_session')?.value);

  const isProtectedPage =
    pathname === '/' || PROTECTED_PREFIXES.some((p) => pathname === p || pathname.startsWith(`${p}/`));

  // UX redirect only — every API route verifies the HMAC cookie signature and expiry server-side!
  if (isProtectedPage && !hasCookie) {
    const loginUrl = req.nextUrl.clone();
    loginUrl.pathname = '/login';
    loginUrl.search = '';
    return NextResponse.redirect(loginUrl);
  }

  return NextResponse.next();
}

export const config = {
  matcher: ['/', '/shops/:path*', '/logs/:path*', '/settings/:path*'],
};
