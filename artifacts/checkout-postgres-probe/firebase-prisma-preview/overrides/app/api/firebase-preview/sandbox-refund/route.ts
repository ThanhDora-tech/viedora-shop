import { NextRequest, NextResponse } from 'next/server';
import { portal } from '../../../../lib/firebase-preview';
import { ApiError, sandboxRefund } from '../../../../lib/prisma-preview/backend.mjs';

export async function POST(request: NextRequest) {
  if (portal !== 'admin') return new NextResponse(null, { status: 404 });
  const headers = { 'cache-control': 'no-store' };
  try {
    const raw = await request.text();
    if (Buffer.byteLength(raw) > 2048) return new NextResponse(null, { status: 413 });
    return NextResponse.json(await sandboxRefund(raw, request.headers.get('x-sandbox-timestamp') ?? '',
      request.headers.get('x-sandbox-signature') ?? ''), { headers });
  } catch (error) {
    return NextResponse.json({ error: error instanceof ApiError ? error.code : 'unavailable' },
      { status: error instanceof ApiError ? error.status : 503, headers });
  }
}
