import assert from 'node:assert/strict';
import { createCipheriv, createDecipheriv, createPublicKey, privateDecrypt, publicEncrypt, randomBytes } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { digest } from './candidate.mjs';
import { inspectPackage } from './check-package.mjs';

export const repository = 'ThanhDora-tech/viedora-shop';
const magic = Buffer.from('VD-CD-01');
const keySize = 384;
const headerSize = magic.length + 12 + keySize;
const maxArchive = 64 * 1024 * 1024;
const maxReceipt = 2 * 1024 * 1024;
const hash = /^[a-f0-9]{64}$/;

function label({ revision, run, attempt }) {
  assert.match(revision, /^[a-f0-9]{40}$/);
  for (const value of [run, attempt]) assert.match(value, /^[1-9][0-9]{0,19}$/);
  return Buffer.from([repository, 'refs/heads/main', revision, run, attempt].join('\n'));
}

export function recipient(encoded) {
  assert.match(encoded, /^[A-Za-z0-9+/]{500,600}={0,2}$/);
  const key = createPublicKey({ key: Buffer.from(encoded, 'base64'), type: 'spki', format: 'der' });
  assert.equal(key.export({ type: 'spki', format: 'der' }).toString('base64'), encoded);
  assert.equal(key.asymmetricKeyType, 'rsa');
  assert.equal(key.asymmetricKeyDetails.modulusLength, 3072);
  return key;
}

export function encryptBundle(archive, receipt, context, publicKey) {
  assert.ok(archive.length && archive.length <= maxArchive && receipt.length && receipt.length <= maxReceipt);
  const key = randomBytes(32);
  const iv = randomBytes(12);
  try {
    const wrapped = publicEncrypt({ key: publicKey, oaepHash: 'sha256', oaepLabel: label(context) }, key);
    assert.equal(wrapped.length, keySize);
    const header = Buffer.concat([magic, iv, wrapped]);
    const size = Buffer.alloc(4);
    size.writeUInt32BE(receipt.length);
    const cipher = createCipheriv('aes-256-gcm', key, iv);
    cipher.setAAD(header);
    return Buffer.concat([header, cipher.update(size), cipher.update(receipt), cipher.update(archive),
      cipher.final(), cipher.getAuthTag()]);
  } finally { key.fill(0); }
}

// Authentication must finish before interpreting the lengths or writing any files.
export function decryptBundle(bytes, context, privateKey) {
  assert.ok(bytes.length > headerSize + 20 && bytes.length <= headerSize + 20 + maxArchive + maxReceipt);
  assert.ok(bytes.subarray(0, magic.length).equals(magic));
  const header = bytes.subarray(0, headerSize);
  const key = privateDecrypt({ key: privateKey, oaepHash: 'sha256', oaepLabel: label(context) },
    header.subarray(magic.length + 12));
  try {
    const cipher = createDecipheriv('aes-256-gcm', key, header.subarray(magic.length, magic.length + 12));
    cipher.setAAD(header);
    cipher.setAuthTag(bytes.subarray(-16));
    const data = Buffer.concat([cipher.update(bytes.subarray(headerSize, -16)), cipher.final()]);
    const end = data.readUInt32BE() + 4;
    assert.ok(end > 4 && end <= maxReceipt + 4 && data.length > end && data.length - end <= maxArchive);
    return { receipt: data.subarray(4, end), archive: data.subarray(end) };
  } finally { key.fill(0); }
}

export function validateBuild(record, archive, context, checksum, receiptHash) {
  label(context);
  assert.match(checksum, hash);
  assert.match(receiptHash, hash);
  assert.equal(digest(record), receiptHash);
  assert.equal(digest(archive), checksum);
  const report = JSON.parse(record);
  assert.equal(report.checksum, checksum);
  assert.equal(report.size, archive.length);
  assert.equal(report.mode, 'checkout');
  assert.equal(report.target, 'preview');
  assert.equal(report.release.revision, context.revision);
  return report;
}

function seal(reportPath, output, env) {
  assert.equal(env.GITHUB_REPOSITORY, repository);
  assert.equal(env.GITHUB_REF, 'refs/heads/main');
  assert.equal(env.GITHUB_EVENT_NAME, 'push');
  const context = { revision: env.GITHUB_SHA, run: env.GITHUB_RUN_ID, attempt: env.GITHUB_RUN_ATTEMPT };
  const report = JSON.parse(readFileSync(reportPath));
  const { checksum, receipt } = report.packed;
  assert.match(checksum, hash);
  const folder = resolve('tmp', 'preview-' + checksum);
  const summary = inspectPackage(folder, checksum, receipt);
  const record = readFileSync(join(folder, 'receipt.json'));
  const archive = readFileSync(join(folder, 'preview.tgz'));
  validateBuild(record, archive, context, checksum, receipt);
  assert.equal(summary.release, report.id);
  const bytes = encryptBundle(archive, record, context, recipient(env.RELEASE_RECIPIENT));
  writeFileSync(output, bytes, { flag: 'wx', mode: 0o600, flush: true });
  assert.equal(digest(readFileSync(output)), digest(bytes));
  console.log(JSON.stringify({ ...context, release: report.id, checksum, receipt, sealed: digest(bytes) }));
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try { seal(process.argv[2], process.argv[3], process.env); }
  catch { console.error('Preview handoff blocked'); process.exitCode = 1; }
}
