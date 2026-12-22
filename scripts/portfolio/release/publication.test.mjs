import test from 'node:test';
import assert from 'node:assert/strict';
import { review } from './publication.mjs';

test('public branding excludes unverified contacts, badges and placeholder links', () => {
  const path = 'apps/webs/customer-web/src/components/Footer.tsx';
  for (const content of ['V-' + 'Shop', 'Bộ Công Thương', 'Hotline', 'href="#"', 'VietQR', 'mailto:']) {
    assert.throws(() => review(path, Buffer.from('VieDora-Shop ' + content)));
  }
  assert.throws(() => review('README.md', Buffer.from('V-' + 'Shop')));
  review(path, Buffer.from('VieDora-Shop'));
});

test('the public checkout excludes local configuration, archives and unrelated automation', () => {
  for (const path of ['.env.local', 'nested/desktop.json', '.vercel/project.json',
    'release/preview.tgz', 'nested/../escape', '.github/workflows/old.yml']) {
    assert.throws(() => review(path, Buffer.from('example')));
  }
  review('.github/workflows/portfolio.yml', Buffer.from('name: check'));
});

test('the publication review catches contacts and private hosting metadata without printing them', () => {
  for (const value of ['dev' + '@mail.example.org', 'https://' + 'example.vercel.app',
    'prj_' + 'a'.repeat(18), 'password=' + JSON.stringify('a'.repeat(20))]) {
    assert.throws(() => review('sample.ts', Buffer.from(value)), e => !e.message.includes(value));
  }
});
