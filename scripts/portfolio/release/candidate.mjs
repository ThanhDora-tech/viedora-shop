import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';

export const portals = ['customer', 'seller', 'admin'];
export const digest = data => createHash('sha256').update(data).digest('hex');
const hash = /^[0-9a-f]{64}$/;

export function previewConfig(role) {
  assert.ok(portals.includes(role));
  return Object.freeze({ VERCEL_ENV: 'preview', VIEDORA_CUSTOMER_PREVIEW: '1', VIEDORA_TRIAL_PORTAL: role });
}

export function checkText(text, client = false) {
  const aws = /\bAKIA[A-Z0-9]{16}\b/;
  const tokens = /\b(?:gh[pousr]_|github_pat_|AIza)[\w-]{30,}\b/;
  const secret = /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----|postgres(?:ql)?:\/\/[^\s/'"]+:[^\s/'"]+@|(?<![\w-])(?:password|client_secret|refresh_token|api_key)\s*["']?\s*[:=]\s*["'][^"'\s]{12,}["']/i;
  const server = /\b(?:VIEDORA_PORTAL_DATABASE_URL|DATABASE_URL|[A-Z_]+_(?:SECRET|PRIVATE_KEY|SERVICE_ACCOUNT|SMTP_PASSWORD))\b|https?:\/\/(?:localhost|127\.0\.0\.1|[\w.-]+\.(?:ngrok\S*|trycloudflare\.com))\b/;
  if (aws.test(text) || tokens.test(text) || secret.test(text) || (client && server.test(text))) throw Error('Unsafe content');
}

// This is an integrity check for a local rehearsal, never a deployment credential.
export function candidate({ revision, source, schema, builds }) {
  assert.match(revision, /^[a-f0-9]{40}$/);
  for (const value of [source, schema]) assert.match(value, hash);
  assert.deepEqual(Object.keys(builds).sort(), [...portals].sort());
  const roles = portals.map(role => {
    const item = builds[role];
    assert.deepEqual(item, { role, revision, source, schema, target: 'preview',
      config: digest(JSON.stringify(previewConfig(role))), artifact: item.artifact });
    assert.match(item.artifact, hash);
    return Object.freeze({ ...item });
  });
  assert.equal(new Set(roles.map(item => item.artifact)).size, 3);
  const release = { revision, source, schema, roles: Object.freeze(roles) };
  return Object.freeze({ ...release, id: digest(JSON.stringify(release)) });
}

// Both pointers move in one assignment. A failed gate leaves the previous set intact.
export function rehearsal() {
  let state = Object.freeze({ active: null, previous: null });
  return {
    read: () => state,
    activate(expected, inputs, databaseSchema) {
      const next = candidate(inputs);
      assert.equal(state.active?.id ?? null, expected, 'Stale release');
      assert.notEqual(next.id, expected, 'Already active');
      assert.equal(next.schema, databaseSchema, 'Schema not verified');
      state = Object.freeze({ active: next, previous: state.active });
    },
    rollback(expected, { schema, damaged }) {
      assert.ok(state.previous && state.active.id === expected, 'No matching rollback');
      assert.ok(damaged === false && state.previous.schema === schema, 'Isolate writes and reconcile data first');
      state = Object.freeze({ active: state.previous, previous: null });
    },
  };
}
