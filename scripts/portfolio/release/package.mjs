import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { lstatSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync, renameSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { checkText, digest } from './candidate.mjs';
import { switchDrill } from './switch.mjs';
import { inspectPackage } from './check-package.mjs';
import { nextBuild, smoke } from './next.mjs';

const read = path => readFileSync(path, 'utf8');
const sha = path => digest(readFileSync(path));
const toolchain = resolve('tmp/release-toolchain');

export function verifyTree(root, entries) {
  const actual = readdirSync(root, { recursive: true }).map(name => {
    const stat = lstatSync(join(root, name));
    assert.ok(stat.isFile() || stat.isDirectory());
    return stat.isFile() ? name.replaceAll('\\', '/') : null;
  }).filter(Boolean).sort();
  assert.deepEqual(actual, Object.keys(entries).sort());
  for (const name of actual) assert.equal(sha(join(root, name)), entries[name]);
}

function populate(root, dest) {
  const app = join(root, 'apps/webs/preview');
  const entries = {};
  function add(file, data) {
    assert.ok(!Object.hasOwn(entries, file));
    if (typeof data === 'string' || /\.(js|ts|tsx|mjs|mts|css|json|yaml|cjs)$/.test(file)) {
      const source = data.toString();
      checkText(source);
      assert.ok(!source.includes(process.cwd()) && !source.includes(JSON.stringify(process.cwd()).slice(1, -1)));
    }
    mkdirSync(dirname(join(dest, file)), { recursive: true });
    writeFileSync(join(dest, file), data);
    entries[file] = sha(join(dest, file));
  }
  function copy(from, directory, accept) {
    for (const name of readdirSync(join(from, directory), { recursive: true })) {
      const path = directory + '/' + name.replaceAll('\\', '/');
      const src = join(from, path);
      if (lstatSync(src).isDirectory()) continue;
      assert.ok(lstatSync(src).isFile());
      if (accept(path)) add(path, readFileSync(src));
    }
  }
  for (const file of ['package.json', 'pnpm-lock.yaml']) {
    const path = join(root, 'scripts/portfolio/release/preview', file);
    assert.equal(sha(path), sha(join(toolchain, file)));
    add(file, readFileSync(path));
  }
  // A root dependency must not mask a missing direct dependency of the package.
  const dependencies = JSON.parse(read(join(dest, 'package.json'))).dependencies;
  for (const name of ['next', 'tslib', 'react', 'react-dom']) {
    const installed = JSON.parse(read(join(toolchain, 'node_modules', name, 'package.json')));
    assert.equal(installed.version, dependencies[name]);
  }
  for (const dir of ['src', 'public', 'private-ai', 'private-media']) {
    copy(app, dir, name => /\.(?:tsx?|css|mts|mjs|cjs|wasm|node|so\.1|ico)$/.test(name));
  }
  for (const dir of ['constants/src/lib', 'interfaces/src/lib/models', 'schemas/src/lib']) {
    copy(root, 'libs/' + dir, name => name.endsWith('.ts') && !/\.(spec|test)\.ts$/.test(name));
  }
  for (const name of ['web-theme/src/presets/base.js', 'web-theme/src/presets/storefront.js',
    'web-ui/src/preview.ts', 'web-ui/src/lib/CopyButton.tsx', 'web-ui/src/lib/Pagination.tsx',
    'utils/src/lib/generate-skus.util.ts']) {
    add('libs/' + name, readFileSync(join(root, 'libs', name)));
  }
  for (const name of ['tailwind.config.js', 'postcss.config.js', 'next.config.js']) {
    add(name, read(join(app, name)).replaceAll('../../../libs/', './libs/').replace("'../../..'", "'.'"));
  }
  const base = JSON.parse(read(join(root, 'tsconfig.base.json')));
  const config = JSON.parse(read(join(root, 'apps/webs/customer-web/tsconfig.json')));
  const paths = Object.fromEntries(Object.entries(base.compilerOptions.paths)
    .filter(([name]) => /^@common\/(?:constants|interfaces|schemas|utils)\//.test(name)));
  config.compilerOptions = { ...base.compilerOptions, ...config.compilerOptions, baseUrl: '.',
    paths: { ...paths, '@common/web-ui/index': ['libs/web-ui/src/preview.ts'] } };
  delete config.extends;
  config.include = ['src/**/*.ts', 'src/**/*.tsx', 'src/**/*.mts', '.next/types/**/*.ts', 'next-env.d.ts'];
  add('tsconfig.json', JSON.stringify(config));
  return entries;
}

export async function pack(root, inputs, baseline, run, progress) {
  // The locked-input check imports this module before installing dependencies.
  const tar = createRequire(import.meta.url)('next/dist/compiled/tar');
  progress('package inputs');
  assert.ok(lstatSync(toolchain).isDirectory());
  const stage = join(root, 'pack');
  const archive = join(root, 'preview.tgz');
  const entries = populate(root, stage);
  verifyTree(stage, entries);
  progress('archive');
  await tar.c({ file: archive, cwd: stage, portable: true, noMtime: true, gzip: true }, Object.keys(entries).sort());
  const checksum = sha(archive);
  const app = join(toolchain, 'probe');
  mkdirSync(app);
  try {
    progress('unpack');
    // Only unpack our own just-created archive, never user-supplied files.
    const bytes = readFileSync(archive);
    assert.equal(digest(bytes), checksum);
    const extract = tar.x({ cwd: app, strict: true });
    await new Promise((done, fail) => {
      extract.on('error', fail).on('close', done);
      extract.end(bytes);
    });
    verifyTree(app, entries);
    const next = await nextBuild(root, inputs.source, run, progress,
      { app, modules: join(toolchain, 'node_modules') });
    const prior = join(root, 'apps/webs/preview');
    progress('switch drill');
    const drill = switchDrill(root, inputs, baseline, { next, checksum }, phase => {
      smoke(phase === 'candidate' ? app : prior, root, run, label => progress(phase + ' ' + label));
    });
    return { archive, checksum, entries, size: bytes.length, next, ...drill };
  } finally {
    rmSync(app, { recursive: true, force: true });
  }
}

export function publishLocal(root, bundle, release, baseline, mode) {
  const { archive, checksum, entries, size, next, rollback } = bundle;
  assert.equal(sha(archive), checksum);
  const report = { format: 1, target: 'preview', mode, release, baseline, next, checksum, size, entries, rollback };
  const staged = join(root, 'ready');
  mkdirSync(staged);
  renameSync(archive, join(staged, 'preview.tgz'));
  writeFileSync(join(staged, 'receipt.json'), JSON.stringify(report, null, 2));
  const receipt = sha(join(staged, 'receipt.json'));
  inspectPackage(staged, checksum, receipt);
  const destination = resolve('tmp', 'preview-' + checksum);
  try {
    renameSync(staged, destination);
  } catch (error) {
    if (!['EPERM','EEXIST','ENOTEMPTY'].includes(error.code)) throw error;
    assert.ok(lstatSync(destination).isDirectory());
    verifyTree(destination, { 'preview.tgz': checksum, 'receipt.json': sha(join(staged, 'receipt.json')) });
  }
  return { checksum, receipt, size, files: Object.keys(entries).length, next, rollback };
}
