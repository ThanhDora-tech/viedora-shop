'use server';

import { createServerApi } from '../../../../lib/api';
import type { Decision, Review } from './RefundReview';

export async function readRefund(orderId: string): Promise<Review | null> {
  const api = await createServerApi();
  const response = await api.get('/payment/refund', {
    params: { orderId, limit: 1, page: 1 },
    validateStatus: (s) => [200, 403, 404].includes(s),
  });
  const item = response.data?.data?.refunds?.[0];
  if (response.status !== 200 || !item || item.orderId !== orderId) return null;
  const { id, status, amount, version } = item;
  return { id, status, amount, version: version ?? 0 };
}

export async function decideRefund(input: Decision): Promise<boolean> {
  const api = await createServerApi();
  const result = await api.put('/payment/refund/status', input, {
    validateStatus: (s) => s < 500,
  });
  return result.status === 200;
}
