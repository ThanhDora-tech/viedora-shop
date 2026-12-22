const { test } = require('node:test');
const assert = require('node:assert/strict');
const load = require('./source.cjs');
const order = file => load('order', 'order', file);
const { allocateOrderDiscounts } = order('services/order-allocation');
const { OrderRepository } = order('repositories/order.repository');
const { RedemptionRepository } = load('promotion', 'redemption', 'repositories/redemption.repository');
const { getOutboxQueueKey } = order('services/order-outbox-routing');
const { canCancelOrder, isGenericTransitionAllowed } = order('services/order-cancellation.policy');

test('O01 AC-07.1 voucher then coins, no negative amount, input order preserved', () => {
  const lines = [{ key: 'B', itemTotal: 80000, shippingFee: 0 },
    { key: 'A', itemTotal: 25000, shippingFee: 5000 }];
  const before = structuredClone(lines);
  const result = allocateOrderDiscounts(lines, 35000, 20000);
  assert.deepEqual(lines, before);
  assert.deepEqual(result.map(r => [r.key, r.voucherDiscount, r.coinApplied, r.grandTotal]),
    [['B', 5000, 20000, 55000], ['A', 30000, 0, 0]]);
  const [free] = allocateOrderDiscounts([lines[0]], 79000, 9000);
  assert.equal(free.coinApplied, 1000);
  assert.equal(free.grandTotal, 0);
});

test('O02 AC-07.3 full transition matrix and separate cancellation path', () => {
  const states = ['CREATING', 'PENDING', 'CONFIRMED', 'SHIPPING', 'COMPLETED', 'CANCELLED', 'REFUNDED'];
  const next = { PENDING: 'CONFIRMED', CONFIRMED: 'SHIPPING', SHIPPING: 'COMPLETED' };
  for (const from of states) {
    assert.equal(canCancelOrder(from), ['PENDING', 'CONFIRMED'].includes(from), from);
    for (const to of states) assert.equal(isGenericTransitionAllowed(from, to), next[from] === to, from + ' -> ' + to);
  }
});

// An in-memory Prisma port for one checkout. All business decisions and event
// selection come from the real repositories. This does not simulate DB isolation.
function checkout(voucher) {
  const parts = allocateOrderDiscounts([
    { key: 'A', itemTotal: 30000, shippingFee: 0 },
    { key: 'B', itemTotal: 70000, shippingFee: 0 },
  ], voucher, 0);
  const orders = new Map(parts.map(part => [part.key, {
    ...part, id: part.key, shopId: 'shop-' + part.key, userId: 'buyer', status: 'PENDING',
    paymentMethod: 'COD', paymentId: 'payment', paymentStatus: 'PENDING', items: [], timeline: [],
  }]));
  const redemption = { id: 'use-1', promotionId: 'promo', orderIds: ['A', 'B'], usedAt: new Date(0) };
  const events = [];
  const tx = {
    $transaction: callback => callback(tx),
    order: {
      findFirst: ({ where }) => structuredClone(orders.get(where.id)),
      updateMany({ where, data }) {
        const record = orders.get(where.id);
        if (!record || record.status !== where.status) return { count: 0 };
        Object.assign(record, data);
        return { count: 1 };
      },
      findUniqueOrThrow: ({ where }) => structuredClone(orders.get(where.id)),
    },
    orderCancellation: {
      create({ data }) {
        const record = orders.get(data.orderId);
        assert.ok(!record.cancellation, 'duplicate cancellation');
        record.cancellation = { ...data, id: 'cancel-' + data.orderId };
        return structuredClone(record.cancellation);
      },
    },
    outboxEvent: { createMany: ({ data }) => { events.push(...data); return { count: data.length }; } },
    redemptionCancellation: { upsert: ({ create }) => create },
    redemption: {
      findFirst: ({ where }) => redemption.orderIds.includes(where.orderIds.has) ? structuredClone(redemption) : null,
      update({ where, data }) {
        assert.equal(where.id, redemption.id);
        Object.assign(redemption, data);
      },
    },
    promotion: {
      updateMany({ where, data }) {
        assert.equal(where.id, redemption.promotionId);
        store.usedCount -= data.usedCount.decrement;
        return { count: 1 };
      },
    },
  };
  const repository = new OrderRepository(tx);
  const consumer = new RedemptionRepository(tx);
  const store = {
    orders, events, redemption, usedCount: 1,
    cancel: (orderId, actorId = 'buyer') => repository.cancel({
      orderId, processId: 'process-' + orderId, actorType: 'CUSTOMER', actorId, reasonCode: 'BUYER_REQUEST',
    }),
    async deliver() {
      // Replay every previously queued event, including duplicates.
      for (const event of events) {
        if (getOutboxQueueKey(event.eventType) === 'PROMOTION_COMMAND') {
          await consumer.releaseOrder({ orderId: event.payload.orderId, eventId: event.aggregateId });
        }
      }
    },
  };
  return store;
}

test('O03 AC-04.1 AC-07.2 deny another buyer even on replay, cancel only once', async () => {
  const db = checkout(12000);
  await assert.rejects(db.cancel('A', 'other'), /not authorized/i);
  assert.equal(db.events.length, 0);
  assert.equal(db.orders.get('A').status, 'PENDING');
  await db.cancel('A');
  await db.cancel('A');
  await assert.rejects(db.cancel('A', 'other'), /not authorized/i);
  assert.equal(db.events.filter(e => e.eventType === 'PAYMENT_CANCEL').length, 1);
  assert.equal(db.orders.get('A').status, 'CANCELLED');
  assert.equal(db.orders.get('B').status, 'PENDING');
});

for (const [id, voucher, first, last] of [
  ['O04', 40000, 'A', 'B'], ['O05', 12000, 'A', 'B'], ['O06', 12000, 'B', 'A'],
]) {
  test(id + ' AC-07.4 G2 voucher ' + voucher + ', cancel ' + first + ' then ' + last, async () => {
    const db = checkout(voucher);
    assert.equal(db.orders.get('B').voucherDiscount, voucher === 40000 ? 10000 : 0);
    await db.cancel(first);
    await db.deliver();
    assert.equal(db.usedCount, 1, 'voucher released too early');
    assert.ok(db.redemption.usedAt);
    assert.equal(db.orders.get(last).status, 'PENDING');
    await db.cancel(last);
    await db.deliver();
    await db.cancel(last);
    await db.deliver();
    assert.equal(db.usedCount, 0, 'voucher still counted after both cancellations');
    assert.deepEqual(db.redemption.orderIds, []);
    assert.equal(db.redemption.usedAt, null);
  });
}
