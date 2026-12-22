import { NextRequest, NextResponse } from 'next/server';
import { cookies } from 'next/headers';
import { portal, sessionCookie } from '../../../../lib/firebase-preview';
import { ApiError, orders, checkout } from '../../../../lib/prisma-preview/backend.mjs';
import { allowedOrigin } from '../session/origin';
export async function GET(request: NextRequest) {
  try {
    const data = await orders((await cookies()).get(sessionCookie)?.value, portal, Object.fromEntries(request.nextUrl.searchParams));
    return NextResponse.json(data, { status: data ? 200 : 404, headers: { 'cache-control': 'private, no-store' } });
  } catch (error) { return NextResponse.json({ error: error instanceof ApiError ? error.code : 'unavailable' },
    { status: error instanceof ApiError ? error.status : 503, headers: { 'cache-control': 'no-store' } }); }
}
export async function POST(request: NextRequest) {
  if (!allowedOrigin(request)) return new NextResponse(null, { status: 403 });
  try {
    const text = await request.text();
    if (Buffer.byteLength(text) > 4096) return new NextResponse(null, { status: 413 });
    const data = await checkout((await cookies()).get(sessionCookie)?.value, portal, JSON.parse(text));
    return NextResponse.json(data, { headers: { 'cache-control': 'no-store' } });
  } catch (error) { return NextResponse.json({ error: error instanceof ApiError ? error.code : 'unavailable' },
    { status: error instanceof ApiError ? error.status : 503 }); }
}
