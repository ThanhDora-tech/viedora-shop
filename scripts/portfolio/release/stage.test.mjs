import test from 'node:test';
import assert from 'node:assert/strict';
import { digest } from './candidate.mjs';
import { validatePaths, rootDirectory } from './stage.mjs';

const base = ['package.json', 'next.config.js', 'pnpm-lock.yaml', 'src/app/[id]/page.tsx'];
const manifest = names => Object.fromEntries(names.map(n => [n, digest(n)]));

test('stage requires the complete standalone project at the configured root', () => {
  assert.equal(rootDirectory, 'apps/webs/customer-web');
  validatePaths(base, manifest(base));
  assert.throws(() => validatePaths(base.slice(0, 3), manifest(base)));
  assert.throws(() => validatePaths(base.slice(1), manifest(base.slice(1))));
  assert.throws(() => validatePaths([...base, 'extra'], manifest(base)));
});

test('ambiguous or private archive names cannot enter Preview', () => {
  for (const path of ['../x', 'src/../x', 'src//x', 'src\\x', '/file', 'C:/x', 'file:ads',
    '.env', '.vercel/project.json', 'src/node_modules/a', 'CON.txt', 'package.json', 'Package.json']) {
    const names = [...base, path];
    assert.throws(() => validatePaths(names, manifest(names)));
  }
});
