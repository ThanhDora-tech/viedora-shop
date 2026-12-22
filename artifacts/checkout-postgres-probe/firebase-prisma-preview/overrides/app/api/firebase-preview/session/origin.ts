import type { NextRequest } from 'next/server';
export function allowedOrigin(request: NextRequest) {
  const host = process.env.VERCEL_URL;
  const local = process.env.VIEDORA_CUSTOMER_LOCAL_ORIGIN;
  const origin = host && /^viedora-customer-hobby-38aad250-[a-z0-9-]+\.vercel\.app$/.test(host)
    ? 'https://' + host : !host && local && /^http:\/\/127\.0\.0\.1:\d+$/.test(local) ? local : null;
  return origin && request.headers.get('origin') === origin ? origin : null;
}
