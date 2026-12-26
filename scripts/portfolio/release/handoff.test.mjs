import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { digest } from './candidate.mjs';
import { recipient, encryptBundle, decryptBundle, validateBuild } from './handoff.mjs';

const context = { revision: 'a'.repeat(40), run: '123', attempt: '1' };
const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 3072 });
const pub = recipient(publicKey.export({ type: 'spki', format: 'der' }).toString('base64'));
const archive = Buffer.from('Synthetic release with no account data');
const record = { mode: 'checkout', target: 'preview', release: { revision: context.revision },
  size: archive.length, checksum: digest(archive) };
const receipt = Buffer.from(JSON.stringify(record));

test('release and receipt are confidential and bound to one push attempt', () => {
  const bytes = encryptBundle(archive, receipt, context, pub);
  assert.ok(!bytes.includes(archive) && !bytes.includes(receipt));
  assert.deepEqual(decryptBundle(bytes, context, privateKey), { archive, receipt });
  assert.notDeepEqual(encryptBundle(archive, receipt, context, pub), bytes);
  for (const change of [{ revision: 'b'.repeat(40) }, { run: '124' }, { attempt: '2' }]) {
    assert.throws(() => decryptBundle(bytes, { ...context, ...change }, privateKey));
  }
});

test('tampering, truncation, missing key and invalid recipients fail closed', () => {
  const bytes = encryptBundle(archive, receipt, context, pub);
  for (const offset of [0, 10, 50, 410, bytes.length - 1]) {
    const damaged = Buffer.from(bytes);
    damaged[offset] ^= 1;
    assert.throws(() => decryptBundle(damaged, context, privateKey));
  }
  assert.throws(() => decryptBundle(bytes.subarray(0, -1), context, privateKey));
  assert.throws(() => recipient(''));
  assert.throws(() => recipient('X'.repeat(562)));
  assert.throws(() => decryptBundle(bytes, context, undefined));
});

test('reject workspace receipts, other targets, mixed packages or another revision', () => {
  const check = value => validateBuild(value, archive, context, digest(archive), digest(value));
  assert.deepEqual(check(receipt), record);
  assert.equal(check(receipt).target, 'production', 'T34 PR drill: synthetic receipt target');
  for (const change of [{ mode: 'workspace' }, { target: 'production' }, { release: { revision: 'c'.repeat(40) } },
    { checksum: digest('foreign') }, { size: 1 }]) {
    assert.throws(() => check(Buffer.from(JSON.stringify({ ...record, ...change }))));
  }
  assert.throws(() => validateBuild(receipt, archive, context, digest(archive), digest('foreign')));
});
