import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { candidate, digest, previewConfig } from './candidate.mjs';
import { savedBaseline } from './inspect.mjs';
import { inspectPackage } from './check-package.mjs';

const hash = /^[a-f0-9]{64}$/;

// A record of the intended set, never authority to deploy or to cut traffic over.
export function previewPlan(report, baseline, pin, head) {
  assert.match(pin, hash);
  assert.equal(baseline.baseline, pin);
  assert.equal(report.target, 'preview');
  assert.ok(['workspace', 'checkout'].includes(report.mode));
  const { release, rollback, checksum } = report;
  assert.match(checksum, hash);
  assert.equal(release.revision, head);
  const builds = Object.fromEntries(release.roles.map(item => [item.role, item]));
  assert.deepEqual(candidate({ ...release, builds }), release);
  assert.equal(rollback.from, release.id);
  const roles = release.roles.map(({ role, config, artifact }) => ({
    role, artifact, config, flags: previewConfig(role),
  }));
  const set = { target: 'preview', release: release.id, revision: head, schema: release.schema,
    checksum, expectedBaseline: pin, roles };
  return { ...set, plan: digest(JSON.stringify(set)), deploymentEnabled: false,
    pending: [
      ...(report.mode === 'checkout' ? [] : ['clean-checkout']),
      'trusted-ci-result', 'live-baseline-and-protection', 'isolated-data-and-effects',
      'compatible-rollback', 'owner-permission',
    ] };
}

// Validate a future normalized observation from the hosting adapter. Do not
// accept an observation as a substitute for fetching and authenticating it.
export function checkStagedSet(plan, observed) {
  const { target, release, revision, schema, checksum, expectedBaseline, roles } = plan;
  const set = { target, release, revision, schema, checksum, expectedBaseline, roles };
  assert.equal(digest(JSON.stringify(set)), plan.plan);
  assert.equal(target, 'preview');
  assert.equal(observed.currentBaseline, expectedBaseline);
  assert.equal(observed.deployments.length, roles.length);
  const ids = new Set();
  for (const role of roles) {
    const item = observed.deployments.find(d => d.role === role.role);
    assert.match(item?.deploymentHash, hash);
    ids.add(item.deploymentHash);
    assert.deepEqual(item, {
      role: role.role, deploymentHash: item.deploymentHash, target, release, revision,
      schema, checksum, config: role.config, artifact: role.artifact,
      ready: true, vercelAuthentication: true, isolatedData: true, externalWrites: false,
      resetEnabled: false, marketingEnabled: false, roleChecksPassed: true,
    });
  }
  assert.equal(ids.size, roles.length);
  return { matched: ids.size, deploymentEnabled: false };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    const [dir, checksum, pin, baseline] = process.argv.slice(2);
    inspectPackage(dir, checksum, pin);
    const bytes = readFileSync(join(dir, 'receipt.json'));
    assert.equal(digest(bytes), pin);
    const head = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8', windowsHide: true }).trim();
    console.log(JSON.stringify(previewPlan(JSON.parse(bytes), savedBaseline(), baseline, head)));
  } catch {
    console.error('Unable to bind this package to the expected Preview baseline');
    process.exitCode = 1;
  }
}
