import assert from 'node:assert/strict';
import { readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { candidate, digest, portals, rehearsal } from './candidate.mjs';

// One local pointer for all three roles. Its parent is exclusive to this run.
export function switchDrill(root, inputs, baseline, bundle, probe) {
  const lab = rehearsal();
  const pointer = join(root, 'rehearsal.json');
  const save = () => {
    writeFileSync(pointer + '.new', JSON.stringify(lab.read()), { flag: 'wx' });
    renameSync(pointer + '.new', pointer);
  };
  const active = () => {
    const state = JSON.parse(readFileSync(pointer, 'utf8'));
    assert.deepEqual(state, lab.read());
    return state.active;
  };
  const before = candidate(inputs);
  const builds = Object.fromEntries(portals.map(role => {
    const item = inputs.builds[role];
    return [role, { ...item, artifact: digest(JSON.stringify([item.artifact, bundle.checksum, bundle.next])) }];
  }));
  const next = { ...inputs, builds };
  const after = candidate(next);
  assert.equal(baseline.version, '16.1.7');
  assert.equal(bundle.next.version, '16.4.5');
  assert.equal(baseline.runtime, bundle.next.runtime);
  assert.equal(baseline.routes, bundle.next.routes);
  assert.deepEqual(bundle.next.http, portals);
  lab.activate(null, inputs, inputs.schema);
  save();
  assert.equal(active().id, before.id);
  lab.activate(before.id, next, inputs.schema);
  save();
  try {
    assert.equal(active().id, after.id);
    probe('candidate');
  } finally {
    // Only an isolated no-data drill. Never presume a live DB is healthy.
    lab.rollback(after.id, { schema: inputs.schema, damaged: false });
    save();
    assert.equal(active().id, before.id);
    probe('rollback');
  }
  return { release: after, rollback: { from: after.id, to: before.id, verified: portals } };
}
