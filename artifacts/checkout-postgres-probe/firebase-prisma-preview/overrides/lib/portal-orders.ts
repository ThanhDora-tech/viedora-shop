import type { OrderStatus } from '@common/constants/order.constant';
import type { GetManyOrdersResponse } from '@common/interfaces/models/order';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { readSession, sessionCookie, portal } from './firebase-preview';
import { cache } from 'react';
import { ApiError, orders, type ReadTiming } from './prisma-preview/backend.mjs';
// React owns the lifetime of this request-local record. It never holds session or order data.
export const listProbe = cache((): { timing?: ReadTiming } => ({}));
export const portalAccess = readSession;
export async function readPortalOrders(id?: string) {
  return orders((await cookies()).get(sessionCookie)?.value, portal, { id });
}
export async function getSellerOrders(query: {
  page?: number; limit?: number; status?: OrderStatus | null; shopId?: string; code?: string;
} = {}): Promise<GetManyOrdersResponse> {
  // orders checks the session, GET permission and shop scope before reading.
  try {
    return await orders((await cookies()).get(sessionCookie)?.value, portal, query, listProbe().timing);
  } catch (error) {
    if (error instanceof ApiError && [401, 403].includes(error.status)) {
      redirect('/firebase-preview?message=permission');
    }
    throw error;
  }
}
