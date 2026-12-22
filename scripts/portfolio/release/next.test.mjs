import test from 'node:test';
import assert from 'node:assert/strict';
import { inspect } from './inspect.mjs';
import { staffPage } from './next.mjs';
import { portals, digest } from './candidate.mjs';

const host = digest('preview-abc12345-test');
function fixture() {
  return Object.fromEntries(portals.map(role => [role, {
    environment: 'preview', readyState: 'READY', deploymentProtection: ['vercel_authentication'],
    id: 'dpl_' + role, url: 'https://preview-abc12345-' + role + '-test.vercel.app',
  }]));
}

test('offline receipts cannot authorize deployment or leak host details', () => {
  const report = inspect(fixture(), host);
  assert.equal(report.deploymentEnabled, false);
  assert.equal(report.liveProtectionVerified, false);
  assert.equal(report.count, 3);
  assert.doesNotMatch(JSON.stringify(report), /dpl_|vercel\.app/);
});

test('reject mixed targets, unprotected, incomplete or duplicate deployments', () => {
  for (const change of [
    r => delete r.seller,
    r => { r.admin.environment = 'production'; },
    r => { r.customer.readyState = 'ERROR'; },
    r => { r.admin.deploymentProtection = []; },
    r => { r.seller.url = r.customer.url; },
    r => { r.seller.id = r.customer.id; },
    r => { r.seller.url += '.invalid'; },
    r => { r.seller.url = r.seller.url.replace('preview-', 'other-'); },
  ]) {
    const receipts = fixture();
    change(receipts);
    assert.throws(() => inspect(receipts, host), { message: 'Invalid Preview receipt' });
  }
});

test('staff templates cannot silently fall back to the old API', () => {
  const source = "import { getSellerOrders } from '../../lib/order';";
  assert.match(staffPage(source, 'seller'), /portal-orders/);
  assert.throws(() => staffPage(source, 'admin'));
  assert.throws(() => staffPage(source + source, 'seller'));
});
