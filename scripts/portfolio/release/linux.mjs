import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkText, portals, previewConfig } from './candidate.mjs';
import { stagePreview, rootDirectory } from './stage.mjs';
import { privateFiles } from './runtime-files.mjs';

let phase = 'platform';
const json = file => JSON.parse(readFileSync(file, 'utf8'));
const script = file => fileURLToPath(new URL(file, import.meta.url));
const base = { PATH: process.env.PATH, HOME: process.env.HOME, NEXT_TELEMETRY_DISABLED: '1',
  CI: 'true', CHECKPOINT_DISABLE: '1', LANG: 'C.UTF-8' };

function checkRuntime(run, model) {
  phase = 'media';
  const media = 'private-media/media-worker.cjs';
  const sample = run('node', [media, 'sample']);
  const result = run('node', [media, 'video/mp4'], { input: sample });
  assert.equal(result.toString('ascii', 4, 8), 'ftyp');
  assert.ok(result.length > 512 && !result.equals(sample));
  phase = 'onnx';
  run('node', ['-e', "require('./private-ai/onnxruntime_binding.node')"]);
  if (model) {
    phase = 'embeddings';
    const texts = ['query: giày đi bộ', 'passage: giày thể thao', 'query: giày đi bộ'];
    const rows = JSON.parse(run('node', ['private-ai/worker.cjs'], { input: JSON.stringify(texts) }));
    assert.equal(rows.length, texts.length);
    for (const row of rows) {
      assert.equal(row.length, 384);
      assert.ok(row.every(Number.isFinite) && Math.abs(Math.hypot(...row) - 1) < 0.001);
    }
    assert.deepEqual(rows[0], rows[2]);
    assert.notDeepEqual(rows[0], rows[1]);
  }
  return { mp4Bytes: result.length, native: true, embeddings: model ? 3 : 0 };
}

function verify() {
  assert.equal(process.platform, 'linux');
  assert.equal(process.arch, 'x64');
  assert.equal(process.versions.node, '22.20.0');
  const [folder, checksum, receipt, flag] = process.argv.slice(2);
  assert.ok(!flag || flag === '--model' || flag === '--ci');
  phase = 'receipt';
  const revision = flag === '--ci' ? process.env.GITHUB_SHA ?? '' : undefined;
  const { root, dir, summary, entries, release, next } = stagePreview(resolve(folder), checksum, receipt, revision);
  const run = (file, args, { input, env } = {}) => execFileSync(file, args, {
    cwd: dir, env: { ...base, ...env }, input, timeout: 300000, maxBuffer: 8 * 1024 * 1024,
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  try {
    phase = 'dependencies';
    assert.equal(run('pnpm', ['--version']).toString().trim(), '10.25.0');
    const store = flag === '--ci' ? [] : ['--store-dir=/home/node/store'];
    run('pnpm', ['install', '--offline', '--frozen-lockfile', '--ignore-scripts', ...store]);
    const pkg = json(join(dir, 'package.json'));
    for (const [name, version] of Object.entries({ ...pkg.dependencies, ...pkg.devDependencies })) {
      assert.equal(json(join(dir, 'node_modules', name, 'package.json')).version, version);
    }
    const workers = checkRuntime(run, flag === '--model');
    console.log(JSON.stringify({ step: 'offline', files: summary.files, workers }));
    phase = 'next build';
    checkText(run('pnpm', ['run', 'build']).toString());
    phase = 'output';
    const out = join(dir, '.next');
    assert.equal(privateFiles(dir), next.runtime);
    assert.equal(json(join(out, 'diagnostics/framework.json')).version, next.version);
    assert.equal(readFileSync(join(out, 'BUILD_ID'), 'utf8').trim(), release.source);
    const routes = json(join(out, 'server/app-paths-manifest.json'));
    const expected = Object.keys(entries).filter(name => /^src\/app\/(?:.*\/)?(?:page\.tsx|route\.ts)$/.test(name));
    assert.equal(expected.length, next.routes);
    for (const name of expected) assert.ok(routes[name.slice(7).replace(/\.tsx?$/, '')]);
    const assets = join(out, 'static');
    const files = readdirSync(assets, { recursive: true }).filter(n => /\.(js|css)$/.test(n));
    assert.ok(files.length);
    for (const name of files) checkText(readFileSync(join(assets, name), 'utf8'), true);
    for (const role of portals) {
      phase = 'HTTP ' + role;
      const result = run('node', [script('./smoke.mjs')], {
        env: { NODE_ENV: 'production', ...previewConfig(role) },
      }).toString();
      assert.ok(result.includes('PASS ' + role));
    }
    return { ...summary, rootDirectory, routes: expected.length, assets: files.length, runtime: next.runtime, http: portals, workers };
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

try {
  console.log(JSON.stringify(verify()));
} catch (error) {
  const code = String(error.code ?? error.status ?? 'failed');
  console.error('Linux verification stopped at ' + phase, /^[A-Z_0-9]+$/.test(code) ? code : 'failed');
  process.exitCode = 1;
}
