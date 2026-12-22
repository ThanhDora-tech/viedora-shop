import { execFileSync } from 'node:child_process';
import { lstatSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import assert from 'node:assert/strict';
import { candidate, checkText, digest } from './candidate.mjs';
import { build, preview } from './build.mjs';
import { migrate, migrations } from './migration.mjs';
import { nextBuild } from './next.mjs';
import { pack, publishLocal } from './package.mjs';

const pin = '499f3e6c51fd01ec3c8e624134b7ff0cb4132970715f2c9611d5b819241faadd';
const git = (...args) => execFileSync('git', args, { encoding: 'utf8', windowsHide: true }).trim();
const read = path => readFileSync(path, 'utf8');
const hashFile = path => digest(readFileSync(path));
const strict = process.argv.includes('--ci');
const progress = label => { phase = label; };
let phase = 'runtime';

function locked() {
  const lock = 'specs/portfolio-demo/test-lock.v1.json';
  assert.equal(hashFile(lock), pin);
  const { files } = JSON.parse(read(lock));
  for (const [name, hash] of Object.entries(files)) {
    assert.ok(lstatSync(name).isFile());
    assert.equal(hashFile(name), hash);
  }
  const suite = 'tests/portfolio-demo/suite/';
  assert.deepEqual(readdirSync(suite, { recursive: true }).map(p => suite + p.replaceAll('\\', '/')).sort(),
    Object.keys(files).filter(p => p.startsWith(suite)).sort());
}

function snapshot(dest) {
  const selected = git('ls-files', '-co', '--exclude-standard', '-z', '--', 'apps/services', 'apps/webs',
    'libs', 'scripts/portfolio/release', preview, 'artifacts/checkout-postgres-probe/restore-memory',
    'package.json', 'tsconfig.base.json', 'pnpm-lock.yaml', 'pnpm-workspace.yaml', '.github/workflows', 'apps/bffs')
    .split('\0').filter(path => /\.(?:tsx?|mts|mjs|cjs|prisma|sql|proto|yaml|yml)$|(?:^|\/)(?:package(?:-lock)?|tsconfig(?:\.base)?|provinces|districts|wards)\.json$/.test(path) ||
      /^(?:libs\/web-theme\/src\/presets\/\w+\.js|apps\/webs\/customer-web\/(?:src\/app\/global\.css|(?:tailwind|postcss)\.config\.js|public\/favicon\.ico))$/.test(path))
    .filter(path => !/\/(?:node_modules|\.runtime|\.next|\.wrangler|dist|generated)\//.test(path)).sort();
  assert.deepEqual(selected.filter(p => p.includes('/prisma/migrations/') && p.endsWith('.sql')), migrations);
  const hashes = [];
  for (const path of selected) {
    assert.ok(lstatSync(path).isFile());
    const bytes = readFileSync(path);
    if (dest) {
      let text = bytes.toString('utf8');
      if (path.endsWith('/vitest.config.ts')) {
        text = text.replace(/postgresql:\/\/\w+:\w+@localhost:5432\/test'/g, "local-test'");
      }
      if (path !== preview + '/session-return-check.mjs' ||
          digest(bytes) !== '2c43cf14e7f273537c112d793ebffb03b94ecc877b0b050f4b802438c4c24c10') checkText(text);
      const target = join(dest, path);
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, bytes);
    }
    hashes.push([path, digest(bytes)]);
  }
  return { paths: selected, source: digest(JSON.stringify(hashes)) };
}

function run(args, cwd, config = {}) {
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) =>
    /^(systemroot|windir|path|pathext|temp|tmp|appdata|localappdata|userprofile|comspec|programfiles)$/i.test(k)));
  const stdout = execFileSync(process.execPath, args, { env: { ...env, CHECKPOINT_DISABLE: '1',
    PRISMA_HIDE_UPDATE_MESSAGE: '1', NEXT_TELEMETRY_DISABLED: '1', CI: 'true', ...config }, windowsHide: true, cwd,
    timeout: 300000, maxBuffer: 8 * 1024 * 1024, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  checkText(stdout);
  return stdout;
}

async function verify() {
  assert.equal(process.versions.node, '22.20.0');
  assert.equal(JSON.parse(read('package.json')).packageManager, 'pnpm@10.25.0');
  const revision = git('rev-parse', 'HEAD');
  const clean = () => {
    if (strict) {
      progress('checkout');
      assert.equal(process.env.GITHUB_SHA, revision);
      assert.equal(git('status', '--porcelain'), '');
    }
  };
  progress('QA lock');
  locked();
  clean();
  if (process.argv.includes('--inputs')) return { inputs: 'ok' };
  const temp = resolve('tmp');
  mkdirSync(temp, { recursive: true });
  assert.ok(lstatSync(temp).isDirectory());
  // Bundlers include relative paths in module identifiers. Keep the path stable
  // and acquire it exclusively. Never reuse or clean up another run's folder.
  const root = join(temp, 'preview-ci');
  progress('exclusive build directory');
  mkdirSync(root);
  try {
    progress('sources');
    const { paths, source } = snapshot(root);
    progress('QA');
    const tap = run(['--test', '--test-reporter=tap', 'suite/**/*.test.cjs'], 'tests/portfolio-demo');
    assert.match(tap, /^# fail 0\s*$/m);
    const passed = Number(tap.match(/^# pass (\d+)/m)?.[1]);
    assert.equal(passed, 15);
    progress('migration');
    await migrate(root);
    const { schema, builds, clients, entries } = await build(root, paths, revision, source, run, progress);
    const next = await nextBuild(root, source, run, progress);
    for (const role of Object.keys(builds)) {
      const item = builds[role];
      item.artifact = digest(JSON.stringify([item.artifact, next.fingerprint, next.runtime, item.config]));
    }
    const inputs = { revision, source, schema, builds };
    const bundle = process.argv.includes('--package') ? await pack(root, inputs, next, run, progress) : null;
    progress('integrity');
    locked();
    assert.equal(snapshot().source, source);
    assert.equal(git('rev-parse', 'HEAD'), revision);
    clean();
    const release = bundle?.release ?? candidate(inputs);
    const mode = strict ? 'checkout' : 'workspace';
    progress('local receipt');
    const packed = bundle ? publishLocal(root, bundle, release, next, mode) : undefined;
    return { mode, packed, passed, entries, clients, inputs: paths.length,
      negativeControl: 'seller inventory blocked', next, ...release };
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

try {
  console.log(JSON.stringify(await verify()));
} catch {
  console.error('Blocked all portals at ' + phase);
  process.exitCode = 1;
}
