import { NextRequest, NextResponse } from 'next/server';
import { ApiError, sandboxPayment } from '../../../../lib/prisma-preview/backend.mjs';
export async function POST(request: NextRequest) {
  try {
    const raw = await request.text();
    if (Buffer.byteLength(raw) > 2048) return new NextResponse(null, { status: 413 });
    return NextResponse.json(await sandboxPayment(raw, request.headers.get('x-sandbox-timestamp') ?? '', request.headers.get('x-sandbox-signature') ?? ''),
      { headers: { 'cache-control': 'no-store' } });
  } catch (error) { return NextResponse.json({ error: error instanceof ApiError ? error.code : 'unavailable' },
    { status: error instanceof ApiError ? error.status : 503 }); }
}
