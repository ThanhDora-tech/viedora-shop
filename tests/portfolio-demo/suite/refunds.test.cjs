const { test } = require('node:test');
const assert = require('node:assert/strict');
const load = require('./source.cjs');
const { PaymentRepository } = load('payment', 'payment', 'repositories/payment.repository');
const { RefundService } = load('payment', 'refund', 'services/refund.service');
const { RefundRepository } = load('payment', 'refund', 'repositories/refund.repository');
const { classifyPaymentCancellation } = load('payment', 'payment', 'services/payment-cancellation.policy');

test('P01 AC-08.1 unpaid COD and ONLINE cancel without cash refund', () => {
  for (const method of ['COD', 'ONLINE']) {
    assert.equal(classifyPaymentCancellation('PENDING', method), 'CANCELLED');
  }
  assert.equal(classifyPaymentCancellation('SUCCESS', 'ONLINE'), 'REFUND_PENDING');
  assert.equal(classifyPaymentCancellation('REFUNDED', 'ONLINE'), 'REFUNDED');
});

test('P02 AC-08.2 cancel only the paid allocation, replay cannot issue another refund', async () => {
  const payment = { id: 'pay', method: 'ONLINE', status: 'SUCCESS', allocations: [
    { id: 'aa', orderId: 'A', amount: 30000, status: 'SUCCESS' },
    { id: 'bb', orderId: 'B', amount: 70000, status: 'SUCCESS' },
  ] };
  const refunds = [];
  const tx = {
    paymentCancellationCommand: { upsert: ({ create }) => create },
    payment: { findUnique: () => structuredClone(payment),
      updateMany: ({ data }) => Object.assign(payment, data) },
    paymentAllocation: {
      updateMany({ where, data }) {
        const row = payment.allocations.find(r => r.id === where.id && where.status.in.includes(r.status));
        if (row) Object.assign(row, data);
        return { count: row ? 1 : 0 };
      },
      count: ({ where }) => payment.allocations.filter(r => where.status.in.includes(r.status)).length,
    },
    refund: { upsert: ({ create }) => refunds.push(create) },
  };
  const repo = new PaymentRepository({ $transaction: run => run(tx) });
  const event = { paymentId: 'pay', orderId: 'A', cancellationId: 'cancel', userId: 'buyer',
    eventId: 'e1', reasonCode: 'BUYER_REQUEST', amount: 100000 };
  for (let attempt = 0; attempt < 2; attempt++) {
    assert.equal(await repo.cancelOrderPayment(event), 'REFUND_PENDING');
  }
  assert.deepEqual(refunds.map(r => [r.orderId, r.amount, r.status]), [['A', 30000, 'PENDING']]);
  assert.equal(payment.status, 'SUCCESS');
  assert.deepEqual(payment.allocations.map(a => a.status), ['REFUND_PENDING', 'SUCCESS']);
});

test('P03 AC-08.4 G3 generic status update cannot reopen rejected refund without a reason', async () => {
  const record = { id: '25c5598f-a075-4a18-b642-74c5fb213a86', status: 'REJECTED', orderId: 'A' };
  const writes = [];
  const service = new RefundService(new RefundRepository({ refund: {
    findUnique: () => structuredClone(record),
    update({ where, data }) {
      assert.equal(where.id, record.id);
      writes.push(data);
      return Object.assign(record, data);
    },
  } }));
  await assert.rejects(service.updateStatus({
    id: record.id, status: 'PENDING', updatedById: '8c66438e-7fe6-41c5-8d49-bb9dee312703',
  }), error => /reason|forbidden|not allowed|invalid.transition|unauthorized/i.test(error.message));
  assert.equal(record.status, 'REJECTED');
  assert.equal(writes.length, 0);
});
