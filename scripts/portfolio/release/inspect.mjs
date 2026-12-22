import { readFileSync, lstatSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { portals, digest } from './candidate.mjs';
import { preview } from './build.mjs';

// Local receipts describe a past state. They are never proof of live protection.
const previewHost = 'd2e4b9ea494790e2e2d8b1e60022f63be6f1456bff5f4132a4df08662dd87689';
export function inspect(receipts, host = previewHost) {
  const ids = new Set();
  const urls = new Set();
  const roles = [];
  for (const role of portals) {
    const item = receipts[role];
    const target = typeof item?.url === 'string' &&
      item.url.match(/^https:\/\/([a-z0-9-]+-[a-f0-9]{8})-[a-z0-9]+-([a-z0-9-]+)\.vercel\.app$/);
    if (item?.environment !== 'preview' || item.readyState !== 'READY' ||
      !Array.isArray(item.deploymentProtection) || !item.deploymentProtection.includes('vercel_authentication') ||
      typeof item.id !== 'string' || !/^dpl_[a-zA-Z0-9]+$/.test(item.id) ||
      !target || digest(target[1] + '-' + target[2]) !== host ||
      ids.has(item.id) || urls.has(item.url)) throw Error('Invalid Preview receipt');
    ids.add(item.id);
    urls.add(item.url);
    roles.push([role, item.id, item.url]);
  }
  return { evidence: 'offline', count: roles.length, baseline: digest(JSON.stringify(roles)),
    liveProtectionVerified: false, deploymentEnabled: false };
}

export function savedBaseline() {
  const receipts = Object.fromEntries(portals.map(role => {
    const file = join(preview, 'deployment-' + role + '.json');
    if (!lstatSync(file).isFile()) throw Error();
    return [role, JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, ''))];
  }));
  return inspect(receipts);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    console.log(JSON.stringify(savedBaseline()));
  } catch {
    console.error('Preview baseline unavailable or inconsistent');
    process.exitCode = 1;
  }
}
