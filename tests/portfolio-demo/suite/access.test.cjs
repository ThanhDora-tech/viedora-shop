const { test } = require('node:test');
const assert = require('node:assert/strict');
const load = require('./source.cjs');
const knowledge = load.knowledge();
const { MarketingPreferenceRepository } = load('iam', 'marketing-preference', 'repositories/marketing-preference.repository');

function context(subject, groups) {
  const deleted = [];
  return {
    auth: { getUserIdentity: async () => ({ subject, groups }) },
    db: {
      get: async id => ({ _id: id, storageId: 'asset' }),
      delete: async id => deleted.push(id),
    },
    storage: { delete: async id => deleted.push(id) },
    deleted,
  };
}

for (const [id, subject, groups] of [
  ['K01', 'customer', ['CUSTOMER']], ['K02', 'shared-demo', ['ADMIN']],
]) {
  test(id + ' AC-11.3 ' + subject + ' cannot delete a knowledge file', async () => {
    const ctx = context(subject, groups);
    await assert.rejects(knowledge.deleteFile(ctx, { id: 'kb' }),
      e => e.data?.code === 'FORBIDDEN');
    assert.deepEqual(ctx.deleted, []);
  });
}

test('K03 AC-11.3 shared admin must not see unclassified knowledge files', async () => {
  const ctx = context('shared-demo', ['ADMIN']);
  const row = { _id: 'hidden', title: 'private-marker', storageId: 'private-asset',
    status: 'ready', createdAt: 1000 };
  ctx.db.query = () => ({ order: () => ({ collect: async () => [row] }) });
  const list = await knowledge.list(ctx, {});
  assert.deepEqual(list, [], 'unclassified document reached the shared admin');
});

test('K04 AC-11.3 owner can remove a knowledge file', async () => {
  const ctx = context('project-owner', ['ADMIN', 'OWNER']);
  await knowledge.deleteFile(ctx, { id: 'kb' });
  assert.deepEqual(ctx.deleted.sort(), ['asset', 'kb']);
});

test('M01 AC-12.1 consent is per topic, unsubscribe preserves the other choice', async () => {
  const prefs = new Map();
  const repo = new MarketingPreferenceRepository({
    $transaction: calls => Promise.all(calls),
    user: { findUnique: ({ where }) => where.email === 'a@example.invalid' ? { id: 'a' } : null },
    marketingPreference: {
      async upsert({ where, create, update }) {
        const { userId, topic } = where.userId_topic;
        assert.equal(userId, 'a');
        const prior = prefs.get(topic);
        prefs.set(topic, prior ? { ...prior, ...update } : create);
      },
    },
  });
  await repo.update({ userId: 'a', promotionOffers: true, voucherReminders: false,
    consentSource: 'PROFILE', consentVersion: '1' });
  assert.equal(prefs.get('PROMOTION_OFFERS').optedIn, true);
  assert.equal(prefs.get('VOUCHER_REMINDERS').optedIn, false);
  await repo.update({ userId: 'a', promotionOffers: true, voucherReminders: true,
    consentSource: 'PROFILE', consentVersion: '1' });
  for (let i = 0; i < 2; i++) {
    await repo.unsubscribe({ email: 'a@example.invalid', topic: 'PROMOTION_OFFERS' });
  }
  assert.equal(prefs.get('PROMOTION_OFFERS').optedIn, false);
  assert.ok(prefs.get('PROMOTION_OFFERS').withdrawnAt instanceof Date);
  assert.equal(prefs.get('VOUCHER_REMINDERS').optedIn, true);
});

test('M02 AC-12.4 the reminder query must exclude offers-only recipients', async () => {
  const rows = [
    { id: 'only-offers', topic: 'PROMOTION_OFFERS', optedIn: true },
    { id: 'withdrawn', topic: 'VOUCHER_REMINDERS', optedIn: false },
    { id: 'eligible', topic: 'VOUCHER_REMINDERS', optedIn: true },
  ];
  const select = ({ where }) => {
    const filter = where.marketingPreferences?.some ?? {};
    return rows.filter(row => Object.entries(filter).every(([key, value]) => row[key] === value));
  };
  const repo = new MarketingPreferenceRepository({ user: {
    count: query => select(query).length, findMany: select,
  } });
  const result = await repo.listRecipients({ topic: 'VOUCHER_REMINDERS' });
  assert.equal(result.totalItems, 1);
  assert.deepEqual(result.recipients.map(r => r.userId), ['eligible']);
});
