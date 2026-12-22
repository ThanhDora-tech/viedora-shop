import { createRequire } from 'node:module';
import { join, relative } from 'node:path';
import { readFileSync, writeFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import assert from 'node:assert/strict';
import { checkText, digest, portals, previewConfig } from './candidate.mjs';

export const preview = 'artifacts/checkout-postgres-probe/firebase-prisma-preview';
const tools = createRequire(join(process.cwd(), preview, 'package.json'));
const routes = { customer: '/cart', seller: '/inventory', admin: '/budget' };

export function checkProxy(js, role) {
  class NextResponse {
    constructor(_, { status }) { this.status = status; }
    static next() { return { status: 200 }; }
  }
  const env = { ...previewConfig(role) };
  const module = {};
  runInNewContext(js, { module, process: { env }, require(name) {
    assert.equal(name, 'next/server');
    return { NextResponse };
  } }, { timeout: 2000 });
  const status = pathname => module.exports.proxy({ method: 'GET', nextUrl: { pathname } }).status;
  for (const other of portals) assert.equal(status(routes[other]), other === role ? 200 : 404);
  env.VERCEL_ENV = 'production';
  assert.equal(status(routes[role]), 404);
  env.VERCEL_ENV = 'preview';
  env.VIEDORA_CUSTOMER_PREVIEW = '0';
  assert.equal(status(routes[role]), 404);
}

export async function build(root, paths, revision, source, run, progress) {
  const app = join(root, preview);
  const esbuild = tools('esbuild');
  progress('prepare');
  run(['prepare.mjs'], app);
  const schemaPath = join(app, '.runtime/schema.prisma');
  progress('prisma');
  run([join(process.cwd(), preview, 'node_modules/prisma/build/index.js'), 'generate', '--schema', schemaPath], root);
  const schema = digest(JSON.stringify([digest(readFileSync(schemaPath)),
    ...paths.filter(p => p.endsWith('.sql')).map(p => [p, digest(readFileSync(join(root, p)))])]));
  progress('backend');
  const common = { absWorkingDir: app, bundle: true, platform: 'node', target: 'node22',
    format: 'esm', packages: 'external', write: false, logLevel: 'silent', tsconfig: 'tsconfig.json' };
  const backend = await esbuild.build({ ...common, entryPoints: ['backend.ts'], outfile: 'backend.mjs' });
  const server = backend.outputFiles[0];
  checkText(server.text);
  writeFileSync(join(app, 'overrides/lib/prisma-preview/backend.mjs'), server.contents);
  writeFileSync(join(app, 'overrides/app/orders/[id]/RefundReview.tsx'),
    readFileSync(join(root, 'apps/webs/admin-web/src/app/(dashboard)/orders/[id]/RefundReview.tsx')));
  const entries = paths.filter(p => p.startsWith(preview + '/overrides/') && /\.tsx?$/.test(p))
    .map(p => p.slice(preview.length + 1));
  const clients = entries.filter(p => /^\s*['"]use client['"]/.test(readFileSync(join(app, p), 'utf8')));
  clients.push('overrides/app/orders/[id]/RefundReview.tsx');
  progress('client');
  const client = await esbuild.build({ ...common, platform: 'browser', entryPoints: clients, outdir: 'client' });
  for (const out of client.outputFiles) checkText(out.text, true);
  const builds = {};
  const compileProxy = async (role, contents) => {
    const result = await esbuild.build({ ...common, format: 'cjs',
      define: { 'process.env.VIEDORA_TRIAL_PORTAL': JSON.stringify(role) },
      stdin: { contents, loader: 'ts', resolveDir: app } });
    checkProxy(result.outputFiles[0].text, role);
  };
  const proxy = readFileSync(join(app, 'overrides/proxy.ts'), 'utf8');
  progress('negative control');
  const broken = proxy.replace("'/inventory'", "'/intentionally-missing'");
  assert.notEqual(broken, proxy);
  await assert.rejects(compileProxy('seller', broken), { code: 'ERR_ASSERTION', actual: 404, expected: 200 });
  for (const role of portals) {
    progress(role);
    const define = { 'process.env.VIEDORA_TRIAL_PORTAL': JSON.stringify(role) };
    await compileProxy(role, role === 'seller' && process.argv.includes('--broken-seller') ? broken : proxy);
    // External modules supplied by the original Next shell are not part of this build.
    const bundle = await esbuild.build({ ...common, define, entryPoints: entries, outdir: 'roles',
      splitting: true, external: ['./global.css', '../../components/MainShell', '../../trial-pages/seller', '../../trial-pages/admin'] });
    const outputs = [...client.outputFiles, ...bundle.outputFiles].map(file => {
      checkText(file.text);
      return [relative(app, file.path).replaceAll('\\', '/'), digest(file.contents)];
    }).sort();
    builds[role] = { role, revision, source, schema, target: 'preview',
      config: digest(JSON.stringify(previewConfig(role))),
      artifact: digest(JSON.stringify([digest(server.contents), outputs])) };
  }
  return { schema, builds, clients: clients.length, entries: entries.length };
}
