import { after, NextRequest, NextResponse } from 'next/server';
import { cookies } from 'next/headers';
import { portal, sessionCookie } from '../../../../lib/firebase-preview';
import { ApiError, operation, dispatchRefund, postCompletion } from '../../../../lib/prisma-preview/backend.mjs';
import { allowedOrigin } from '../session/origin';
export async function POST(request: NextRequest) {
  if (!allowedOrigin(request)) return new NextResponse(null, { status: 403 });
  try {
    const text = await request.text();
    if (Buffer.byteLength(text) > 4096) return new NextResponse(null, { status: 413 });
    const input = JSON.parse(text);
    const result = await operation((await cookies()).get(sessionCookie)?.value, portal, input);
    if (input.operation === 'refund' && result.status === 'APPROVED') {
      after(() => dispatchRefund(result.id, result.version));
    }
    if (input.operation === 'delivery' && result.status === 'COMPLETED') {
      after(async () => {
        try { await postCompletion(input.orderId); }
        catch { console.warn('Order completion pending reconciliation'); }
      });
    }
    return NextResponse.json(result,
      { headers: { 'cache-control': 'no-store' } });
  } catch (error) { return NextResponse.json({ error: error instanceof ApiError ? error.code : 'unavailable' },
    { status: error instanceof ApiError ? error.status : 503 }); }
}
