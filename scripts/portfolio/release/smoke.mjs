import { createServer } from 'node:http';
import { once } from 'node:events';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { readFileSync } from 'node:fs';
import { portals, checkText } from './candidate.mjs';

const role = process.env.VIEDORA_TRIAL_PORTAL;
const require = createRequire(resolve('package.json'));
const next = require('next');
assert.equal(require('next/package.json').version,
  JSON.parse(readFileSync('.next/diagnostics/framework.json', 'utf8')).version);
assert.ok(portals.includes(role));
assert.equal(process.env.VERCEL_ENV, 'preview');
assert.equal(process.env.VIEDORA_CUSTOMER_PREVIEW, '1');
for (const name of ['VIEDORA_PORTAL_DATABASE_URL', 'VIEDORA_CUSTOMER_SESSION_KEY', 'VIEDORA_FIREBASE_WEB_KEY']) {
  assert.equal(process.env[name], undefined);
}

const hostname = '127.0.0.1';
const server = createServer();
server.listen(0, hostname);
await once(server, 'listening');
const { port } = server.address();
const site = next({ hostname, port, dir: process.cwd(), dev: false });
const origin = 'http://' + hostname + ':' + port;
const request = (path, options) => fetch(origin + path, {
  redirect: 'manual', signal: AbortSignal.timeout(20000), ...options,
});
try {
  await site.prepare();
  server.on('request', site.getRequestHandler());
  const login = await request('/firebase-preview');
  assert.equal(login.status, 200);
  const html = await login.text();
  checkText(html);
  const brand = 'VieDora-Shop · ' + role[0].toUpperCase() + role.slice(1);
  assert.ok(html.includes('<title>' + brand + '</title>'), 'Unexpected portal metadata');
  const header = html.match(/<header\b[^>]*>([\s\S]*?)<\/header>/)?.[1] ?? '';
  const home = role === 'customer' ? '/' : '/firebase-preview';
  assert.ok(header.includes('href="' + home + '">' + brand + '</a>'), 'Unexpected portal identity');
  const assets = new Set([...html.matchAll(/(?:src|href)="(\/_next\/static\/[^"?]+\.(?:js|css))(?:\?[^"]*)?"/g)]
    .map(match => match[1]));
  assert.ok(assets.size > 0);
  for (const path of assets) {
    const response = await request(path);
    assert.equal(response.status, 200);
    assert.match(response.headers.get('content-type') ?? '', path.endsWith('.css') ? /text\/css/ : /javascript/);
    const body = await response.text();
    assert.ok(body.length > 0);
    checkText(body, true);
  }
  const title = html.match(/<h1[^>]*>(.*?)<\/h1>/s)?.[1].replace(/<[^>]*>/g, '').trim();
  assert.equal(title, 'Đăng nhập ' + role[0].toUpperCase() + role.slice(1));
  const routes = { customer: '/cart', seller: '/inventory', admin: '/budget' };
  for (const [owner, path] of Object.entries(routes)) {
    const res = await request('/api/firebase-preview' + path);
    if (owner !== role) assert.equal(res.status, 404);
    else {
      assert.equal(res.status, 401, role + ' expected session rejection, got ' + res.status);
      assert.match(res.headers.get('cache-control'), /no-store/);
    }
    await res.body?.cancel();
  }
  const denied = await request('/api/firebase-preview/session', {
    method: 'POST', headers: { origin: 'https://invalid.example' },
  });
  assert.equal(denied.status, 403);
  await denied.body?.cancel();
  console.log('PASS ' + role);
} finally {
  server.close();
  server.closeAllConnections();
  await site.close();
}
