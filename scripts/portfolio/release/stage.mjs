import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { pathToFileURL } from 'node:url';
import { digest } from './candidate.mjs';
import { inspectPackage } from './check-package.mjs';

export const rootDirectory = 'apps/webs/customer-web';

export function validatePaths(names, entries) {
  const seen = new Set();
  for (const path of names) {
    assert.ok(path.split('/').every(part => /^[A-Za-z0-9_\[\]-][A-Za-z0-9_\[\].-]*$/.test(part)
      && !part.endsWith('.') && !/^(?:con|prn|aux|nul|com\d|lpt\d)(?:\.|$)/i.test(part)
      && !/^node_modules$/i.test(part)));
    assert.ok(!seen.has(path.toLowerCase()));
    seen.add(path.toLowerCase());
    assert.ok(Object.hasOwn(entries, path));
    assert.match(entries[path], /^[a-f0-9]{64}$/);
  }
  for (const file of ['package.json', 'next.config.js', 'pnpm-lock.yaml']) assert.ok(names.includes(file));
  assert.deepEqual([...names].sort(), Object.keys(entries).sort());
}

// Both expected digests must come from the trusted build record. The new parent
// contains only the application tree, never the receipt or provider settings.
export function stagePreview(folder, checksum, receipt, revision) {
  const summary = inspectPackage(folder, checksum, receipt);
  const bytes = readFileSync(join(folder, 'preview.tgz'));
  const record = readFileSync(join(folder, 'receipt.json'));
  assert.equal(digest(bytes), checksum);
  assert.equal(digest(record), receipt);
  const { entries, release, next } = JSON.parse(record);
  if (revision !== undefined) {
    assert.equal(summary.mode, 'checkout');
    assert.match(revision, /^[0-9a-f]{40}$/);
    assert.equal(release.revision, revision);
  }
  const tar = flags => execFileSync('tar', [flags, '-'], {
    input: bytes, encoding: 'utf8', windowsHide: true, stdio: 'pipe',
    env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, LC_ALL: 'C' },
  }).trimEnd().split(/\r?\n/);
  const names = tar('-tzf');
  validatePaths(names, entries);
  const modes = tar('-tvzf');
  assert.ok(modes.length === names.length && modes.every(line => line.startsWith('-')));
  const root = mkdtempSync(join(tmpdir(), 'vd-preview-'));
  try {
    const dir = join(root, rootDirectory);
    mkdirSync(dir, { recursive: true });
    execFileSync('tar', ['-xzf', '-', '--no-same-owner', '--no-same-permissions'], {
      cwd: dir, input: bytes, windowsHide: true, stdio: 'pipe',
      env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, LC_ALL: 'C' },
    });
    const files = [];
    for (const name of readdirSync(dir, { recursive: true })) {
      const path = join(dir, name);
      const stat = lstatSync(path);
      if (stat.isDirectory()) continue;
      assert.ok(stat.isFile() && stat.nlink === 1);
      const relative = name.replaceAll('\\', '/');
      assert.equal(digest(readFileSync(path)), entries[relative]);
      files.push(relative);
    }
    assert.deepEqual(files.sort(), names.sort());
    return { root, dir, summary, entries, release, next };
  } catch (error) {
    rmSync(root, { recursive: true, force: true });
    throw error;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    assert.equal(process.argv.length, 5);
    const { root, summary } = stagePreview(...process.argv.slice(2));
    console.log(JSON.stringify({ ...summary, root, rootDirectory, deploymentEnabled: false }));
  } catch {
    console.error('Preview staging blocked');
    process.exitCode = 1;
  }
}
