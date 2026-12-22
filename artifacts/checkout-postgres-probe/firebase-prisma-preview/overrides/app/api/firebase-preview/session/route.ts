import { NextRequest, NextResponse } from 'next/server';
import { authErrorCode, portal, sessionCookie, sessionSeconds, signInCustomer, revokeSession, exchangeCustomer } from '../../../../lib/firebase-preview';
const cookieOptions = { httpOnly: true, secure: true, sameSite: 'lax', path: '/' } as const;
import { allowedOrigin } from './origin';
import {customerPath,loginPath} from '../../../../lib/return-path';
export async function POST(request: NextRequest) {
  const origin = allowedOrigin(request);
  if (!origin) return new NextResponse(null, { status: 403 });
  if (!request.headers.get('content-type')?.startsWith('application/x-www-form-urlencoded')) return new NextResponse(null, { status: 400 });
  const text = await request.text();
  if (Buffer.byteLength(text) > 8192) return new NextResponse(null, { status: 413 });
  const form = new URLSearchParams(text);
  const target=portal==='customer'?customerPath(form.get('returnTo')):undefined;
  const success=target??(portal==='customer'?'/profile/orders':'/orders');
  const redirect = (path: string) => NextResponse.redirect(new URL(path, origin), 303);
  try {
    if (form.get('intent') === 'logout') {
      await revokeSession();
      const response = redirect('/firebase-preview');
      response.cookies.set(sessionCookie, '', { ...cookieOptions, maxAge: 0 });
      return response;
    }
    if (form.get('intent') === 'exchange') {
      const token = await exchangeCustomer(form.get('idToken') ?? '', form.get('refreshToken') ?? '');
      const response = redirect(success);
      response.headers.set('cache-control', 'private, no-store');
      response.cookies.set(sessionCookie, token, { ...cookieOptions, maxAge: sessionSeconds });
      return response;
    }
    if (form.get('intent') !== 'login') return new NextResponse(null, { status: 400 });
    const email = form.get('email') ?? '', password = form.get('password') ?? '';
    if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || password.length < 8 || password.length > 128)
      return redirect(loginPath(target,'credentials'));
    const token = await signInCustomer(email, password);
    const response = redirect(success);
    response.headers.set('cache-control', 'private, no-store');
    response.cookies.set(sessionCookie, token, { ...cookieOptions, maxAge: sessionSeconds });
    return response;
  } catch (error) { return redirect(loginPath(target,authErrorCode(error))); }
}
