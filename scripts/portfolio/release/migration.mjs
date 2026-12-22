import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';

export const migrations = [
  'order-service/prisma/migrations/202612200001_checkout_voucher/migration.sql',
  'payment-service/prisma/migrations/202612200001_refund_history/migration.sql',
  'payment-service/prisma/migrations/202612200002_refund_execution/migration.sql',
].map(path => 'apps/services/' + path);

export async function migrate(root) {
  const { PGlite } = createRequire(import.meta.url)(
    '../../../artifacts/checkout-postgres-probe/restore-memory/node_modules/@electric-sql/pglite');
  const db = await PGlite.create('memory://');
  try {
    await db.exec(`
      CREATE TYPE "RefundStatus" AS ENUM ('PENDING','APPROVED','REJECTED');
      CREATE TABLE "Refund" (id TEXT PRIMARY KEY, status "RefundStatus" NOT NULL);
      CREATE TABLE "Order" (id TEXT PRIMARY KEY);
      INSERT INTO "Order" VALUES ('old');
      INSERT INTO "Refund" VALUES ('old','PENDING');
    `);
    const legacy = 'SELECT id,status FROM "Refund" ORDER BY id';
    const before = (await db.query(legacy)).rows;
    for (const path of migrations) {
      const sql = readFileSync(root + '/' + path, 'utf8');
      if (/\b(?:DROP|TRUNCATE|RENAME|DELETE\s+FROM)\b|(?:^|;)\s*UPDATE\s+/im.test(sql)) throw Error('Unexpected migration');
      await db.exec(sql);
    }
    assert.deepEqual((await db.query(legacy)).rows, before);
    assert.deepEqual((await db.query('SELECT "hasCheckoutVoucher" FROM "Order"')).rows, [{ hasCheckoutVoucher: null }]);
    assert.deepEqual((await db.query('SELECT version FROM "Refund"')).rows, [{ version: 0 }]);
    await db.exec(`
      INSERT INTO "Refund" (id,status) VALUES ('new','APPROVED');
      INSERT INTO "RefundStatusChange" ("refundId", version, "from", "to", "actorId")
        VALUES ('new',1,'PENDING','APPROVED','operator');
    `);
    const insert = (id, refund, amount) => db.query(
      'INSERT INTO "RefundExecution" (id,"refundId",version,"orderId","allocationId","paymentId",amount) VALUES ($1,$2,1,$1,$1,$1,$3)',
      [id, refund, amount]);
    await assert.rejects(insert('orphan','missing',1), { code: '23503' });
    await assert.rejects(insert('invalid','new',0), { code: '23514' });
    await insert('one','new',1);
    await assert.rejects(insert('two','new',1), { code: '23505' });
    assert.deepEqual((await db.query(legacy)).rows, [{ id: 'new', status: 'APPROVED' }, ...before]);
  } finally {
    await db.close();
  }
}
