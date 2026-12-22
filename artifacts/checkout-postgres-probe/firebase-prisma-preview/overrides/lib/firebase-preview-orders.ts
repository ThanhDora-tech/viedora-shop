import type { OrderStatus } from '@common/constants/order.constant';
import type { GetManyOrdersResponse, GetOrderResponse } from '@common/interfaces/models/order';
import { cookies } from 'next/headers';
import { readSession, sessionCookie, portal } from './firebase-preview';
import { orderReviews } from './prisma-preview/backend.mjs';
export async function getOrderReviews(id:string) {
  return orderReviews((await cookies()).get(sessionCookie)?.value,portal,id);
}
import { orders } from './prisma-preview/backend.mjs';
export async function listPreviewOrders(page = 1, limit = 10, status: OrderStatus | null = null): Promise<GetManyOrdersResponse | null> {
  if (!await readSession()) return null;
  return orders((await cookies()).get(sessionCookie)?.value, portal, { page, limit, status });
}
export async function findPreviewOrder(id: string): Promise<(GetOrderResponse & { refundReview?: string }) | null> {
  if (!await readSession()) return null;
  return orders((await cookies()).get(sessionCookie)?.value, portal, { id });
}
