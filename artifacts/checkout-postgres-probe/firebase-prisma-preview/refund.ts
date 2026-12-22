import { createHmac, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import { ApiError, db, digest } from './backend';
import { setTimeout as wait } from 'node:timers/promises';
import { RefundRepository } from './.runtime/refund.repository';

const decision = z.object({
  operation: z.literal('refund'),
  id: z.uuid(),
  expectedVersion: z.number().int().min(0).max(2147483646),
  status: z.enum(['REJECTED', 'PENDING', 'APPROVED']),
  reopenReason: z.string().trim().min(1).max(500).optional(),
}).strict();

// Called only after resolveSession has authorized the Admin owner grant.
export async function reviewRefund(actorId: string, input: unknown) {
  const result = decision.safeParse(input);
  if (!result.success || (result.data.status === 'PENDING') !== !!result.data.reopenReason)
    throw new ApiError(400, 'refund-decision');
  const data = result.data;
  return db().$transaction(async tx => {
    const refund = await tx.refund.findUnique({ where: { id: data.id, deletedAt: null } });
    if (!refund) throw new ApiError(404, 'refund');
    await tx.$queryRaw`SELECT id FROM "prisma_probe"."Order" WHERE id=${refund.orderId} FOR UPDATE`;
    const order = await tx.order.findUnique({ where: { id: refund.orderId, deletedAt: null } });
    if (!order || order.userId !== refund.userId || order.status !== 'CANCELLED' ||
        order.paymentStatus !== 'REFUND_PENDING' || order.paymentMethod !== 'ONLINE' ||
        order.grandTotal !== refund.amount || refund.amount <= 0 ||
        !await tx.paymentAllocation.count({ where: { orderId: order.id, paymentId: order.paymentId,
          amount: refund.amount, status: 'REFUND_PENDING', payment: { method: 'ONLINE', userId: refund.userId, deletedAt: null } } }))
      throw new ApiError(409, 'refund-mismatch');
    const current = await tx.refund.findUniqueOrThrow({ where: { id: data.id } });
    if (current.version !== data.expectedVersion || current.status !== (data.status === 'PENDING' ? 'REJECTED' : 'PENDING'))
      throw new ApiError(409, 'refund-version');
    const repo = new RefundRepository({ $transaction: (fn: any) => fn(tx) } as any);
    const changed = await repo.updateStatus({ ...data, updatedById: actorId });
    return { id: changed.id, status: changed.status, version: changed.version };
  }, { timeout: 15000 });
}

const receipt = z.object({
  environment: z.literal('sandbox'), result: z.literal('REFUNDED'), method: z.literal('ONLINE'),
  eventId: z.string().regex(/^[A-Za-z0-9_-]{8,100}$/), executionId: z.uuid(), refundId: z.uuid(),
  orderId: z.uuid(), paymentId: z.uuid(), allocationId: z.uuid(), amount: z.number().int().positive(),
}).strict();

export function refundSignature(timestamp: string, raw: string) {
  const root = process.env.VIEDORA_CUSTOMER_SESSION_KEY ?? '';
  if (!/^[a-f0-9]{64}$/.test(root)) throw new ApiError(503, 'unavailable');
  const key = createHmac('sha256', Buffer.from(root, 'hex')).update('sandbox-refunds-v1').digest();
  return createHmac('sha256', key).update(timestamp + '.' + raw).digest('hex');
}

export async function sandboxRefund(raw: string, timestamp: string, signature: string) {
  if (process.env.VERCEL_ENV === 'production' || !/^\d{13}$/.test(timestamp) ||
      Math.abs(Date.now() - Number(timestamp)) > 300000 || !/^[a-f0-9]{64}$/.test(signature) ||
      !timingSafeEqual(Buffer.from(signature, 'hex'), Buffer.from(refundSignature(timestamp, raw), 'hex')))
    throw new ApiError(401, 'signature');
  let body: unknown;
  try { body = JSON.parse(raw); } catch { throw new ApiError(400, 'invalid-json'); }
  const parsed = receipt.safeParse(body);
  if (!parsed.success) throw new ApiError(400, 'refund-event');
  const r = parsed.data;
  try {
    return await db().$transaction(async tx => {
      // Serialize callbacks for all allocations of this payment, including replays.
      await tx.$queryRaw`SELECT id FROM "prisma_probe"."Payment" WHERE id=${r.paymentId} FOR UPDATE`;
      const command = await tx.refundExecution.findUnique({ where: { id: r.executionId }, include: { refund: true } });
      if (!command || command.refundId !== r.refundId || command.orderId !== r.orderId ||
          command.paymentId !== r.paymentId || command.allocationId !== r.allocationId || command.amount !== r.amount)
        throw new ApiError(409, 'refund-mismatch');
      if (command.eventId) {
        if (command.eventId !== r.eventId) throw new ApiError(409, 'refund-already-settled');
        return { accepted: true, replayed: true };
      }
      const f = command.refund;
      if (f.deletedAt || f.status !== 'APPROVED' || f.version !== command.version ||
          f.orderId !== r.orderId || f.amount !== r.amount)
        throw new ApiError(409, 'refund-state');
      // A refund covers an allocation. Its capture covers the entire checkout.
      const cancellation = await tx.paymentCancellationCommand.findUnique({
        where: { orderId: r.orderId, paymentId: r.paymentId, userId: f.userId,
          amount: r.amount, reasonCode: 'PREVIEW_CANCEL' },
        select: { cancellationId: true },
      });
      const payment = await tx.payment.findUnique({
        where: { id: r.paymentId, orderId: { has: r.orderId }, method: 'ONLINE', userId: f.userId, deletedAt: null },
        select: { amount: true },
      });
      if (!cancellation || !payment || payment.amount < r.amount ||
          !await tx.portfolioSandboxEvent.findFirst({
            where: { paymentId: r.paymentId, fingerprint: digest(JSON.stringify({
              id: cancellation.cancellationId, amount: payment.amount,
            })) },
            select: { eventId: true },
          })) throw new ApiError(409, 'refund-capture');
      const allocation = await tx.paymentAllocation.updateMany({
        where: { id: r.allocationId, amount: r.amount, orderId: r.orderId, paymentId: r.paymentId, status: 'REFUND_PENDING',
          payment: { method: 'ONLINE', userId: f.userId, status: { in: ['REFUND_PENDING', 'SUCCESS'] }, deletedAt: null } },
        data: { status: 'REFUNDED' },
      });
      const order = await tx.order.updateMany({
        where: { id: r.orderId, userId: f.userId, paymentId: r.paymentId, paymentMethod: 'ONLINE',
          grandTotal: r.amount, status: 'CANCELLED', paymentStatus: 'REFUND_PENDING', deletedAt: null },
        data: { paymentStatus: 'REFUNDED' },
      });
      if (allocation.count !== 1 || order.count !== 1) throw new ApiError(409, 'refund-state');
      const receiptWrite = await tx.refundExecution.updateMany({ where: { id: command.id, eventId: null },
        data: { eventId: r.eventId, receivedAt: new Date() } });
      if (receiptWrite.count !== 1) throw new ApiError(409, 'refund-already-settled');
      await tx.orderCancellationStep.updateMany({where:{cancellation:{orderId:r.orderId},effect:'PAYMENT',status:'PENDING'},
        data:{status:'COMPLETED',completedAt:new Date()}});
      if (!await tx.paymentAllocation.count({ where: { paymentId: r.paymentId, status: { notIn: ['CANCELLED', 'REFUNDED'] } } }))
        await tx.payment.update({ where: { id: r.paymentId }, data: { status: 'REFUNDED' } });
      return { accepted: true, replayed: false };
    }, { timeout: 15000 });
  } catch (error: any) {
    if (error.code === 'P2002') throw new ApiError(409, 'refund-event-conflict');
    throw error;
  }
}

const retryDecision = z.object({
  operation: z.literal('refund-reconcile'),
  id: z.uuid(),
  expectedVersion: z.number().int().positive(),
}).strict();

// This provider runs entirely in the Admin Preview. It never takes an amount,
// receipt, payment identity or target URL from the browser.
export async function reconcileRefund(input: unknown) {
  if (process.env.VERCEL_ENV !== 'preview' || process.env.VIEDORA_CUSTOMER_PREVIEW !== '1' ||
      process.env.VIEDORA_TRIAL_PORTAL !== 'admin' || process.env.VIEDORA_AUTO_REFUND !== '1')
    throw new ApiError(403, 'sandbox-disabled');
  const parsed = retryDecision.safeParse(input);
  if (!parsed.success) throw new ApiError(400, 'refund-command');
  const { id, expectedVersion } = parsed.data;
  const command = await db().refundExecution.findUnique({
    where: { refundId: id, version: expectedVersion,
      refund: { status: 'APPROVED', version: expectedVersion, deletedAt: null } },
  });
  if (!command) throw new ApiError(409, 'refund-command');
  if (command.eventId) return { accepted: true, replayed: true };
  const raw = JSON.stringify({
    environment: 'sandbox', method: 'ONLINE', result: 'REFUNDED',
    eventId: 'sandbox-refund-' + command.id, executionId: command.id, refundId: command.refundId,
    orderId: command.orderId, allocationId: command.allocationId,
    paymentId: command.paymentId, amount: command.amount,
  });
  const stamp = String(Date.now());
  return sandboxRefund(raw, stamp, refundSignature(stamp, raw));
}

// Run only after the approval transaction committed. A failed attempt leaves
// the durable command open. A later owner visit retries the same command.
export async function dispatchRefund(id: string, version: number) {
  for (const delay of [0, 500, 2000]) {
    if (delay) await wait(delay);
    try {
      await reconcileRefund({ operation: 'refund-reconcile', id, expectedVersion: version });
      return;
    } catch (error) {
      if (error instanceof ApiError && error.status < 500) {
        console.warn('Refund reconciliation blocked', error.code);
        return;
      }
    }
  }
  console.warn('Sandbox receipt delivery pending after retries');
}
