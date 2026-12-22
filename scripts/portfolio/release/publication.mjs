import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { lstatSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { checkText, digest } from './candidate.mjs';

// Only the reviewed Firebase certificate endpoint and package deprecation contact.
const contacts = new Map([
  ['artifacts/checkout-postgres-probe/firebase-prisma-preview/backend.ts', 'b0edfb3e71a8f743292420a83f6d83f6fdcc518b178a1949c6d33ea247fe8be0'],
  ['pnpm-lock.yaml', 'b0373516d594ddd199b25c3655332b354837e065c5cc232f5043189897900ca7'],
]);

export function review(name, bytes) {
  assert.ok(name.split('/').every(part => part && part !== '..' && part !== '.' && !/[\\:\0]/.test(part)));
  assert.ok(!/(^|\/)(?:\.git|\.env[^/]*|node_modules|\.vercel|desktop\.json|deployment-[^/]+|.*\.(?:key|pfx|pem|dump|tgz))($|\/)/i.test(name));
  if (name.startsWith('.github/')) assert.equal(name, '.github/workflows/portfolio.yml');
  if (name === 'apps/webs/customer-web/public/favicon.ico') {
    assert.equal(bytes.readUInt32LE(), 65536);
    return;
  }
  const text = new TextDecoder('utf8', { fatal: true }).decode(bytes);
  assert.ok(!text.includes('\0'));
  checkText(text);
  if (name === 'README.md' || name.endsWith('.tsx')) {
    assert.ok(!/\bv[- ]?shop\b|\bVieDora Customer\b|VieDora Preview\b/i.test(text));
  }
  if (name.endsWith('/Footer.tsx')) {
    assert.ok(text.includes('VieDora-Shop'));
    assert.ok(!/href=["']#["']|Bộ Công Thương|mã số doanh nghiệp|hotline|VietQR|tel:|mailto:/i.test(text));
  }
  assert.ok(!/\b(?:prj_|team_|dpl_)[a-z0-9]{12,}|https:\/\/[a-z\d-]+\.vercel\.app\b|[a-z]:[\\/]+users[\\/]+|Bearer\s+[\w.-]{25,}/i.test(text));
  for (const [address] of text.matchAll(/[\w.+-]+@[\w.-]+\.[a-z]{2,}\b/gi)) {
    if (!address.endsWith('@example.invalid')) assert.equal(digest(address), contacts.get(name));
  }
}

function publication(mode) {
  assert.ok(['--audit', '--exact', '--export'].includes(mode));
  const list = readFileSync('scripts/portfolio/release/checkout.txt', 'utf8').trimEnd().split(/\r?\n/);
  const wanted = new Set(list);
  assert.deepEqual(list, [...wanted].sort());
  const git = (...args) => execFileSync('git', args, { encoding: 'utf8', windowsHide: true });
  const available = git('ls-files', '-co', '--exclude-standard', '-z').split('\0').filter(Boolean);
  const inventory = new Set(available);
  const template = 'docs/portfolio/preview-readme.md';
  const source = name => name === 'README.md' && mode !== '--exact' && inventory.has(template) ? template : name;
  const inputs = new Set(list.map(source));
  const outside = available.filter(path => !inputs.has(path));
  if (mode === '--exact') {
    assert.equal(outside.length, 0);
    assert.equal(git('status', '--porcelain'), '');
  }
  const approved = [];
  for (const name of list) {
    const file = source(name);
    assert.ok(inventory.has(file));
    let path = '.';
    for (const part of file.split('/')) {
      path = join(path, part);
      assert.ok(!lstatSync(path).isSymbolicLink());
    }
    assert.ok(lstatSync(file).isFile());
    const bytes = readFileSync(file);
    try { review(name, bytes); }
    catch { throw Error('Review file number ' + (approved.length + 1)); }
    approved.push([name, bytes]);
  }
  const tree = digest(JSON.stringify(approved.map(([file, bytes]) => [file, digest(bytes)])));
  if (mode === '--export') {
    mkdirSync('tmp', { recursive: true });
    assert.ok(lstatSync('tmp').isDirectory());
    const folder = join('tmp', 'checkout-' + tree);
    mkdirSync(folder);
    for (const [file, bytes] of approved) {
      const target = join(folder, file);
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, bytes, { flag: 'wx' });
    }
  }
  return { tree, files: approved.length, excluded: outside.length, mode };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    console.log(JSON.stringify(publication(process.argv[2] ?? '--audit')));
  } catch (error) {
    console.error(/^Review file number \d+$/.test(error.message) ? error.message : 'Checkout inventory rejected');
    process.exitCode = 1;
  }
}
