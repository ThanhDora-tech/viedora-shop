import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { digest } from './candidate.mjs';

const read = file => readFileSync(file, 'utf8');

export function privateFiles(app) {
  const hashes = new Map();
  for (const route of ['ai', 'chat', 'inventory', 'media']) {
    const manifest = join(app, '.next/server/app/api/firebase-preview', route, 'route.js.nft.json');
    const files = JSON.parse(read(manifest)).files.map(f => resolve(dirname(manifest), f));
    const expected = route === 'ai'
      ? ['private-ai/worker.cjs', 'private-ai/onnxruntime_binding.node', 'private-ai/libonnxruntime.so.1']
      : ['private-media/media-worker.cjs', 'private-media/ffmpeg-core.cjs', 'private-media/ffmpeg-core.wasm'];
    for (const file of expected) {
      const path = join(app, file);
      assert.ok(files.includes(path), 'Missing dependency for ' + route + ': ' + file);
      if (!hashes.has(file)) {
        const bytes = readFileSync(path);
        assert.ok(bytes.length > 0);
        hashes.set(file, digest(bytes));
      }
    }
  }
  return digest(JSON.stringify([...hashes]));
}
