import test from 'node:test';
import assert from 'node:assert/strict';
import { candidate, digest, portals, previewConfig } from './candidate.mjs';
import { previewPlan, checkStagedSet } from './preview-plan.mjs';

function fixture() {
  const revision = 'c'.repeat(40);
  const shared = { revision, source: digest('src'), schema: digest('db') };
  const builds = Object.fromEntries(portals.map(role => [role, {
    ...shared, role, target: 'preview', config: digest(JSON.stringify(previewConfig(role))), artifact: digest(role),
  }]));
  const release = candidate({ ...shared, builds });
  const report = { target: 'preview', release, checksum: digest('archive'), mode: 'workspace',
    rollback: { from: release.id } };
  const baseline = { baseline: digest('known') };
  const plan = previewPlan(report, baseline, baseline.baseline, revision);
  const observed = { currentBaseline: baseline.baseline,
    deployments: plan.roles.map(({ role, config, artifact }) => ({
      role, config, artifact, deploymentHash: digest('id-' + role), target: 'preview',
      release: release.id, revision, schema: release.schema, checksum: report.checksum,
      ready: true, vercelAuthentication: true, isolatedData: true, externalWrites: false,
      resetEnabled: false, marketingEnabled: false, roleChecksPassed: true,
    })) };
  return { revision, report, baseline, plan, observed };
}

test('matching synthetic set stays inert and requires an independently verified release', () => {
  const { plan, observed } = fixture();
  assert.equal(plan.deploymentEnabled, false);
  assert.ok(plan.pending.includes('clean-checkout'));
  assert.ok(plan.pending.includes('owner-permission'));
  observed.deployments.reverse();
  assert.deepEqual(checkStagedSet(plan, observed), { matched: 3, deploymentEnabled: false });
});

test('source commit, baseline and plan must remain bound to the same set', () => {
  const { revision, report, baseline, plan, observed } = fixture();
  assert.throws(() => previewPlan(report, baseline, digest('stale'), revision));
  assert.throws(() => previewPlan(report, baseline, baseline.baseline, 'd'.repeat(40)));
  assert.throws(() => checkStagedSet(plan, { ...observed, currentBaseline: digest('new') }));
  plan.roles[0].config = digest('tampered');
  assert.throws(() => checkStagedSet(plan, observed));
});

test('refuse all roles for one mismatch, partial target, missing protection or real side effects', () => {
  const { plan, observed } = fixture();
  const bad = { target: 'production', ready: false, vercelAuthentication: false, isolatedData: false,
    externalWrites: true, marketingEnabled: true, resetEnabled: true, roleChecksPassed: false,
    checksum: digest('other'), role: 'admin', schema: digest('other'), revision: 'e'.repeat(40),
    release: digest('other'), config: digest('other'), artifact: digest('other'),
    deploymentHash: observed.deployments[0].deploymentHash };
  for (const [key, value] of Object.entries(bad)) {
    const copy = structuredClone(observed);
    copy.deployments[1][key] = value;
    assert.throws(() => checkStagedSet(plan, copy), key);
  }
  observed.deployments.pop();
  assert.throws(() => checkStagedSet(plan, observed));
});
