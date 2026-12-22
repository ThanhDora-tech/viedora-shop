import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { candidate, digest, portals, previewConfig } from './candidate.mjs';
import { switchDrill } from './switch.mjs';
import { verifyTree } from './package.mjs';

function workspace(t) {
  const path = mkdtempSync(join(tmpdir(), 'viedora-pack-'));
  t.after(() => rmSync(path, { recursive: true, force: true }));
  return path;
}

function data() {
  const shared = { source: digest('source'), schema: digest('schema'), revision: 'b'.repeat(40) };
  const builds = Object.fromEntries(portals.map(role => [role, {
    role, ...shared, config: digest(JSON.stringify(previewConfig(role))), artifact: digest(role), target: 'preview',
  }]));
  const baseline = { version: '16.1.7', routes: 52, runtime: digest('workers'), http: portals };
  const bundle = { checksum: digest('bundle'), next: { ...baseline, version: '16.4.5' } };
  return [{ ...shared, builds }, baseline, bundle];
}

test('unpacked files are exact, extra files and changed bytes fail', t => {
  const path = workspace(t);
  const entries = { app: digest('abc') };
  assert.throws(() => verifyTree(path, entries));
  writeFileSync(join(path, 'app'), 'abc');
  verifyTree(path, entries);
  writeFileSync(join(path, 'app'), 'abd');
  assert.throws(() => verifyTree(path, entries));
  writeFileSync(join(path, 'app'), 'abc');
  writeFileSync(join(path, 'extra'), '');
  assert.throws(() => verifyTree(path, entries));
});

test('failed candidate probe restores all role bindings before returning failure', t => {
  const root = workspace(t);
  const [inputs, baseline, bundle] = data();
  const previous = candidate(inputs);
  const events = [];
  assert.throws(() => switchDrill(root, inputs, baseline, bundle, phase => {
    const { active } = JSON.parse(readFileSync(join(root, 'rehearsal.json'), 'utf8'));
    events.push(phase);
    if (phase === 'candidate') {
      assert.notEqual(active.id, previous.id);
      throw Error('fixture rejected');
    }
    assert.deepEqual(active, previous);
  }), /fixture rejected/);
  assert.deepEqual(events, ['candidate', 'rollback']);
});

test('incompatible target is refused before switching any role', t => {
  const root = workspace(t);
  for (const key of ['runtime', 'routes', 'version', 'http']) {
    const [inputs, baseline, bundle] = data();
    bundle.next[key] = undefined;
    assert.throws(() => switchDrill(root, inputs, baseline, bundle, () => {}));
  }
  assert.throws(() => readFileSync(join(root, 'rehearsal.json')), { code: 'ENOENT' });
});
