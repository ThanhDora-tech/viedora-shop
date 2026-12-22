import test from 'node:test';
import assert from 'node:assert/strict';
import { digest, rehearsal, portals, checkText, previewConfig } from './candidate.mjs';
import { checkProxy } from './build.mjs';
import { migrate } from './migration.mjs';

const schema = digest('expanded');
function fixture(version) {
  const revision = version.repeat(40);
  const source = digest(version);
  const builds = Object.fromEntries(portals.map(role => [role, {
    role, revision, source, schema, artifact: digest(role + version), target: 'preview',
    config: digest(JSON.stringify(previewConfig(role))),
  }]));
  return { revision, source, schema, builds };
}

test('all roles move together and rollback restores the prior set once', () => {
  const lab = rehearsal();
  lab.activate(null, fixture('a'), schema);
  const first = lab.read().active;
  lab.activate(first.id, fixture('b'), schema);
  const second = lab.read().active;
  assert.deepEqual(second.roles.map(x => x.revision), Array(3).fill('b'.repeat(40)));
  assert.throws(() => lab.activate(first.id, fixture('c'), schema));
  assert.throws(() => lab.rollback(first.id, { schema, damaged: false }));
  assert.equal(lab.read().active, second);
  lab.rollback(second.id, { schema, damaged: false });
  assert.equal(lab.read().active, first);
  assert.throws(() => lab.rollback(second.id, { schema, damaged: false }));
});

test('partial, mixed, malformed and cross-environment releases are refused as a unit', () => {
  const lab = rehearsal();
  lab.activate(null, fixture('a'), schema);
  const initial = lab.read();
  for (const breakBuild of [
    b => delete b.admin,
    b => { b.seller.revision = 'a'.repeat(40); },
    b => { b.customer.source = digest('changed'); },
    b => { b.admin.schema = digest('changed'); },
    b => { b.admin.target = 'production'; },
    b => { b.seller.config = b.admin.config; },
    b => { b.seller.artifact = b.customer.artifact; },
    b => { b.seller.artifact = ''; },
    b => { b.seller = b.customer; },
    b => { b.extra = b.admin; },
  ]) {
    const next = fixture('b');
    breakBuild(next.builds);
    assert.throws(() => lab.activate(initial.active.id, next, schema));
    assert.equal(lab.read(), initial);
  }
});

test('schema discrepancy or damage holds traffic for a separate recovery', () => {
  const lab = rehearsal();
  lab.activate(null, fixture('a'), schema);
  assert.throws(() => lab.activate(lab.read().active.id, fixture('b'), digest('unknown')));
  lab.activate(lab.read().active.id, fixture('b'), schema);
  const current = lab.read();
  for (const db of [{ schema, damaged: true }, { schema }, { schema: digest('new'), damaged: false }]) {
    assert.throws(() => lab.rollback(current.active.id, db));
    assert.equal(lab.read(), current);
  }
});

test('production and other role paths must never pass the Preview proxy probe', () => {
  assert.throws(() => checkProxy('module.exports={proxy:()=>({status:200})}', 'admin'));
});

test('secret checks never echo the matched value', () => {
  for (const value of ['ghp_' + 'x'.repeat(36), 'AKIA' + '1'.repeat(16), 'postgresql://' + 'u:p@host/db',
    'process.env.DATABASE_URL', 'http://localhost:3333']) {
    assert.throws(() => checkText(value, true), { message: 'Unsafe content' });
  }
  checkText('process.env.DATABASE_URL');
});

test('migration preserves legacy reads and constraints', () => migrate(process.cwd()));
