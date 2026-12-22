import { after, NextRequest, NextResponse } from 'next/server';
import { cookies } from 'next/headers';
import { portal, sessionCookie } from '../../../../lib/firebase-preview';
import { ApiError, createDurableCheckout, fulfillmentStatus, cancelFulfillment, settleFulfillment } from '../../../../lib/prisma-preview/backend.mjs';
import { allowedOrigin } from '../session/origin';
const failure = (error: unknown) => NextResponse.json({ error: error instanceof ApiError ? error.code : 'unavailable' },
  { status: error instanceof ApiError ? error.status : 503, headers: { 'cache-control': 'no-store' } });
export async function GET(request: NextRequest) {
  try {
    return NextResponse.json(await fulfillmentStatus((await cookies()).get(sessionCookie)?.value, portal,
      request.nextUrl.searchParams.get('id') ?? ''), { headers: { 'cache-control': 'private, no-store' } });
  } catch (error) { return failure(error); }
}
export async function POST(request: NextRequest) {
  if (!allowedOrigin(request)) return new NextResponse(null, { status: 403 });
  try {
    const raw = await request.text();
    if (Buffer.byteLength(raw) > 4096) return new NextResponse(null, { status: 413 });
    const body = JSON.parse(raw), token = (await cookies()).get(sessionCookie)?.value;
    if (body.intent === 'cancel-paid' || body.intent === 'cancel-order') {
      if (typeof body.orderId !== 'string' || !body.orderId) return new NextResponse(null, { status: 400 });
      return NextResponse.json(await cancelFulfillment(token, portal, '', body.orderId), { headers: { 'cache-control': 'no-store' } });
    }
    if (body.intent === 'cancel') return NextResponse.json(await cancelFulfillment(token, portal, body.id), { headers: { 'cache-control': 'no-store' } });
    if (body.intent === 'retry') {
      await fulfillmentStatus(token, portal, body.id);
      after(() => settleFulfillment(body.id));
      return NextResponse.json({ accepted: true }, { status: 202, headers: { 'cache-control': 'no-store' } });
    }
    const result = await createDurableCheckout(token, portal, body);
    after(() => settleFulfillment(result.id));
    return NextResponse.json(result, { status: result.state === 'READY' ? 200 : 202, headers: { 'cache-control': 'no-store' } });
  } catch (error) { return failure(error); }
}
