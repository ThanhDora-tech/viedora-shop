import assert from 'node:assert/strict';
import { readFileSync, lstatSync } from 'node:fs';
import { resolve, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { candidate, digest, portals } from './candidate.mjs';

export function inspectPackage(folder, checksum, receipt) {
  assert.match(checksum, /^[a-f0-9]{64}$/);
  assert.match(receipt, /^[a-f0-9]{64}$/);
  assert.ok(lstatSync(folder).isDirectory());
  const checked = (file, expected) => {
    const path = join(folder, file);
    assert.ok(lstatSync(path).isFile());
    const bytes = readFileSync(path);
    assert.equal(digest(bytes), expected);
    return bytes;
  };
  const data = JSON.parse(checked('receipt.json', receipt).toString('utf8'));
  const { format, target, release, baseline, next, rollback } = data;
  assert.equal(format, 1);
  assert.equal(target, 'preview');
  assert.equal(data.checksum, checksum);
  assert.equal(checked('preview.tgz', checksum).length, data.size);
  const builds = Object.fromEntries(release.roles.map(item => [item.role, item]));
  assert.deepEqual(candidate({ ...release, builds }), release);
  assert.equal(rollback.from, release.id);
  assert.notEqual(rollback.to, release.id);
  assert.match(rollback.to, /^[a-f0-9]{64}$/);
  assert.deepEqual(rollback.verified, portals);
  assert.deepEqual(next.http, portals);
  assert.equal(next.version, '16.4.5');
  assert.equal(baseline.version, '16.1.7');
  assert.equal(baseline.routes, next.routes);
  assert.equal(baseline.runtime, next.runtime);
  return { target, mode: data.mode, release: release.id, version: next.version, files: Object.keys(data.entries).length };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    console.log(JSON.stringify(inspectPackage(...process.argv.slice(2))));
  } catch {
    console.error('Package or receipt rejected');
    process.exitCode = 1;
  }
}
