import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import assert from 'node:assert/strict';
import { preview } from './build.mjs';
import { privateFiles } from './runtime-files.mjs';
import { digest, checkText, portals, previewConfig } from './candidate.mjs';

const read = file => readFileSync(file, 'utf8');
const write = (path, data) => {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, data);
};

export function staffPage(source, role) {
  const path = role === 'seller' ? '../../lib/order' : '../../../lib/order';
  const from = "import { getSellerOrders } from '" + path + "';";
  assert.equal(source.split(from).length, 2);
  return source.replace(from, "import { getSellerOrders } from '../lib/portal-orders';");
}

function shell(root, source, run) {
  const webs = join(root, 'apps/webs');
  const app = join(webs, 'preview');
  const path = name => join(app, name);
  for (const file of ['tailwind.config.js', 'postcss.config.js', 'public/favicon.ico',
    'src/app/global.css', 'src/app/not-found.tsx', 'src/app/profile/orders/page.tsx',
    'src/app/profile/orders/[id]/OrderRouteButton.tsx', 'src/app/profile/orders/[id]/cancel-reasons.ts',
    'src/components/Footer.tsx', 'src/components/MainShell.tsx', 'src/components/ProductCard.tsx']) {
    write(path(file), readFileSync(join(webs, 'customer-web', file)));
  }
  for (const [role, file] of [['admin', 'admin-web/src/app/(dashboard)/orders/page.tsx'],
    ['seller', 'seller-web/src/app/orders/page.tsx']]) {
    write(path('src/trial-pages/' + role + '.tsx'), staffPage(read(join(webs, file)), role));
  }
  write(path('src/lib/order.ts'), `import { redirect } from 'next/navigation';
import { findPreviewOrder, listPreviewOrders } from './firebase-preview-orders';
import type { OrderStatus } from '@common/constants/order.constant';
export const getMyOrderById = findPreviewOrder;
export async function getMyOrders(query: { page?: number; limit?: number; status?: OrderStatus | null } = {}) {
  const result = await listPreviewOrders(query.page, query.limit, query.status);
  if (!result) redirect('/firebase-preview');
  return result;
}`);
  // Keep unused integrations (Convex, legacy auth clients) out of the Preview module graph.
  write(join(root, 'libs/web-ui/src/preview.ts'),
    "export { CopyButton } from './lib/CopyButton';\nexport { Pagination } from './lib/Pagination';\n");
  const config = JSON.parse(read(join(webs, 'customer-web/tsconfig.json')));
  const { paths } = JSON.parse(read(join(root, 'tsconfig.base.json'))).compilerOptions;
  config.compilerOptions.baseUrl = '../../..';
  config.compilerOptions.paths = { ...paths, '@common/web-ui/index': ['libs/web-ui/src/preview.ts'] };
  config.include = ['src/**/*.ts', 'src/**/*.tsx', 'src/**/*.mts', '.next/types/**/*.ts', 'next-env.d.ts'];
  write(path('tsconfig.json'), JSON.stringify(config));
  write(path('next.config.js'), `module.exports = {
  outputFileTracingRoot: require('path').resolve(__dirname,'../../..'),
  generateBuildId: async () => '${source}',
  serverExternalPackages: ['@nestjs/common','@prisma/client','@prisma/adapter-pg','reflect-metadata'],
  outputFileTracingIncludes: {
    '/api/firebase-preview/ai': ['./private-ai/**/*'],
    '/api/firebase-preview/chat': ['./private-media/**/*'],
    '/api/firebase-preview/inventory': ['./private-media/**/*'],
    '/api/firebase-preview/media': ['./private-media/**/*']
  },
  experimental: { inlineCss: true, cpus: 1, serverActions: { bodySizeLimit: '15mb' } }
};`);
  run([join(root, preview, 'prepare.mjs'), '--pages-only', '--isolated-shell'], process.cwd());
  // Avoid a Google Fonts request during the offline rehearsal. Preserve the CSS font stack.
  const layout = path('src/app/layout.tsx');
  const html = read(layout).replace("import { Be_Vietnam_Pro } from 'next/font/google';", '')
    .replace(/const textFont = Be_Vietnam_Pro\(\{[\s\S]*?\}\);/, '')
    .replace(' className={textFont.className}', '');
  assert.ok(!/textFont|next\/font\/google/.test(html));
  write(layout, html);
  return app;
}

export function smoke(app, root, run, progress) {
  for (const role of portals) {
    progress('HTTP ' + role);
    const result = run([join(root, 'scripts/portfolio/release/smoke.mjs')], app,
      { NODE_ENV: 'production', ...previewConfig(role) });
    assert.ok(result.includes('PASS ' + role));
  }
}

export async function nextBuild(root, source, run, progress, prepared) {
  progress('shell');
  const app = prepared?.app ?? shell(root, source, run);
  const modules = prepared?.modules ?? resolve('node_modules');
  const version = JSON.parse(read(join(modules, 'next/package.json'))).version;
  assert.equal(version, prepared ? '16.4.5' : '16.1.7');
  progress('next build');
  run([join(modules, 'next/dist/bin/next'), 'build', '--webpack'], app);
  progress('next routes');
  const out = join(app, '.next');
  assert.equal(JSON.parse(read(join(out, 'diagnostics/framework.json'))).version, version);
  assert.equal(read(join(out, 'BUILD_ID')).trim(), source);
  const routes = JSON.parse(read(join(out, 'server/app-paths-manifest.json')));
  const expected = readdirSync(join(app, 'src/app'), { recursive: true })
    .filter(name => /^(?:.*[\\/])?(?:page\.tsx|route\.ts)$/.test(name))
    .map(name => '/' + name.replaceAll('\\', '/').replace(/\.tsx?$/, ''));
  for (const name of expected) assert.ok(routes[name], name);
  progress('private runtime');
  const runtime = privateFiles(app);
  progress('next client');
  const assets = join(out, 'static');
  const files = readdirSync(assets, { recursive: true }).filter(p => /\.(js|css)$/.test(p));
  assert.ok(files.length);
  for (const file of files) checkText(read(join(assets, file)), true);
  const fingerprint = digest(JSON.stringify(files.map(name => [name.replaceAll('\\', '/'),
    digest(readFileSync(join(assets, name)))]).sort()));
  smoke(app, root, run, progress);
  return { version, routes: expected.length, assets: files.length, runtime, fingerprint, http: portals };
}
