import { NextRequest, NextResponse,after } from 'next/server';
import {meterAfter} from '../../../../lib/prisma-preview/backend.mjs';
meterAfter(after);
import { ApiError, recoverPreview } from '../../../../lib/prisma-preview/backend.mjs';

export const maxDuration = 60;
export async function POST(request: NextRequest) {
  const headers = { 'cache-control': 'no-store' };
  if (request.headers.has('origin') || request.headers.has('cookie') || request.nextUrl.search ||
      (await request.text()).length) return new NextResponse(null,{status:403,headers});
  try {
    const result = await recoverPreview(request.headers.get('x-scan-time') ?? '',
      request.headers.get('x-scan-nonce') ?? '', request.headers.get('x-scan-signature') ?? '',
      request.headers.get('x-scan-usage') ?? '');
    return NextResponse.json(result, {headers,status:result.failed ? 503 : 200});
  } catch (e) {
    return new NextResponse(null,{status:e instanceof ApiError ? e.status : 503,headers});
  }
}
