import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { contactAction, contactLimits } from '../src/data/contact.mjs';
import { handleContact } from '../workers/contact/handler.mjs';

const origin = 'https://anthonymaiorana.com';
const endpoint = 'https://contact-api.anthonymaiorana.com/submit';
const fields = {
  name: ' Taylor Example ', email: 'taylor+web@example.org', organization: ' Example Labs ',
  reason: 'collaboration', message: 'Hello.\r\nI’d like to connect.', website: '', token: 'valid-token',
};

function makeRequest(body = fields, headers = {}, method = 'POST') {
  return new Request(endpoint, {
    method,
    headers: {
      Origin: origin, 'Content-Type': 'application/json', 'CF-Connecting-IP': '192.0.2.10', ...headers,
    },
    ...(method === 'POST' && { body: JSON.stringify(body) }),
  });
}

function fixtures() {
  const sent = [];
  const verifications = [];
  const env = {
    ALLOWED_ORIGINS: [origin],
    CONTACT_FROM: 'contact@example.org',
    CONTACT_TO: 'private-destination@example.org',
    TURNSTILE_SECRET: 'test-secret',
    RATE_KEY: 'test-hmac-key',
    GUARD: { getByName: () => ({ claimToken: async () => true, takeSubmission: async () => 0 }) },
    EMAIL: { send: async message => sent.push(message) },
  };
  const verify = async (url, options) => {
    assert.equal(options.redirect, 'manual');
    verifications.push([url, JSON.parse(options.body)]);
    return Response.json({ success: true, hostname: new URL(origin).hostname, action: contactAction });
  };
  return { env, sent, verify, verifications };
}

test('awaits email acceptance and uses the visitor email only as Reply-To and body text', async () => {
  const { env, sent, verify, verifications } = fixtures();
  let release;
  let startSend;
  const sending = new Promise(resolve => { startSend = resolve; });
  env.EMAIL.send = async message => {
    sent.push(message);
    startSend();
    await new Promise(resolve => { release = resolve; });
  };

  let completed = false;
  const pending = handleContact(makeRequest(), env, verify).then(response => {
    completed = true;
    return response;
  });
  await Promise.race([sending, pending.then(response => assert.fail('Expected an email send, got HTTP ' + response.status))]);
  assert.equal(completed, false);
  release();

  const response = await pending;
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('Cache-Control'), 'no-store');
  assert.equal(response.headers.get('Access-Control-Allow-Origin'), origin);
  assert.deepEqual(await response.json(), { ok: true });
  assert.deepEqual(verifications, [[
    'https://challenges.cloudflare.com/turnstile/v0/siteverify',
    { secret: env.TURNSTILE_SECRET, response: fields.token },
  ]]);
  assert.deepEqual(sent, [{
    to: env.CONTACT_TO,
    from: { email: env.CONTACT_FROM, name: 'AnthonyMaiorana.com' },
    replyTo: fields.email,
    subject: '[Website Inquiry] Collaboration',
    text: 'Name: Taylor Example\nEmail: taylor+web@example.org\nOrganization: Example Labs\n\nHello.\nI’d like to connect.',
  }]);
});

test('rejects invalid or missing fields, header injection, attachments, and populated honeypots', async () => {
  const { env, sent, verify, verifications } = fixtures();
  for (const change of [
    { name: undefined }, { email: '' }, { message: ' ' }, { reason: 'constructor' }, { token: '' },
    { email: 'invalid@example' }, { email: 'a..b@example.org' }, { email: 'a@example.org, b@example.org' },
    { email: 'taylor@example.org\r\nBcc: attacker@example.org' }, { email: 'taylor@example.org\r\n' },
    { message: 'x'.repeat(contactLimits.message + 1) }, { website: 'https://example.org' },
    { attachments: [] }, { message: 'Surprise\u0000' },
  ]) {
    const response = await handleContact(makeRequest({ ...fields, ...change }), env, verify);
    assert.equal(response.status, 400, JSON.stringify(change).slice(0, 100));
  }
  assert.equal(verifications.length, 0);
  assert.equal(sent.length, 0);
  assert.equal((await handleContact(makeRequest({
    ...fields, organization: undefined, message: 'é'.repeat(contactLimits.message),
  }), env, verify)).status, 200);
});

test('caps declared and streamed payloads, and rejects non-JSON and foreign origins', async () => {
  const { env, sent, verify, verifications } = fixtures();
  const bytes = contactLimits.requestBytes + 1;
  const stream = new ReadableStream({
    start(controller) {
      controller.enqueue(new Uint8Array(17000));
      controller.enqueue(new Uint8Array(17000));
      controller.close();
    },
  });
  const streamed = new Request(endpoint, {
    method: 'POST', duplex: 'half', headers: { Origin: origin, 'Content-Type': 'application/json' }, body: stream,
  });
  assert.equal((await handleContact(streamed, env, verify)).status, 413);
  assert.equal((await handleContact(makeRequest(fields, { 'Content-Length': String(bytes) }), env, verify)).status, 413);
  assert.equal((await handleContact(makeRequest(fields, { 'Content-Type': 'multipart/form-data' }), env, verify)).status, 415);

  for (const suppliedOrigin of ['https://unrelated.example.org', origin + '.example.org', '', 'null']) {
    const denied = await handleContact(makeRequest(fields, { Origin: suppliedOrigin }), env, verify);
    assert.equal(denied.status, 403);
    assert.equal(denied.headers.has('Access-Control-Allow-Origin'), false);
  }

  const preflight = await handleContact(makeRequest(null, { 'Access-Control-Request-Method': 'POST' }, 'OPTIONS'), env, verify);
  assert.equal(preflight.status, 204);
  assert.equal(preflight.headers.get('Access-Control-Allow-Origin'), origin);
  assert.equal(preflight.headers.get('Access-Control-Allow-Headers'), 'Content-Type');
  assert.equal(verifications.length, 0);
  assert.equal(sent.length, 0);
});

test('fails closed on invalid, expired, mismatched, or unavailable verification and email delivery', async () => {
  const { env, sent, verify } = fixtures();
  for (const result of [
    { success: false, 'error-codes': ['invalid-input-response'] },
    { success: false, 'error-codes': ['timeout-or-duplicate'] },
    { success: true, hostname: 'unrelated.example.org', action: contactAction },
    { success: true, hostname: 'anthonymaiorana.com', action: 'other_action' },
  ]) {
    assert.equal((await handleContact(makeRequest(), env, async () => Response.json(result))).status, 400);
  }
  assert.equal(sent.length, 0);
  const down = await handleContact(makeRequest(), env, async () => new Response(null, { status: 502 }));
  assert.equal(down.status, 503);
  env.EMAIL.send = async () => { throw new Error(env.CONTACT_TO); };
  const rejected = await handleContact(makeRequest(), env, verify);
  assert.equal(rejected.status, 503);
  assert.deepEqual(await rejected.json(), { ok: false, code: 'unavailable' });
});

// Use the Workers simulator already pinned by Wrangler to test SQLite object transactions and RPC.
const require = createRequire(import.meta.url);
const { Miniflare, convertV4MiniflareOptions } = createRequire(require.resolve('wrangler/package.json'))('miniflare');
const root = fileURLToPath(new URL('../', import.meta.url));
const runtime = new Miniflare(convertV4MiniflareOptions({
  name: 'contact-test',
  compatibilityDate: '2026-11-12',
  modulesRoot: root,
  modules: [
    { type: 'ESModule', path: root + 'tests/contact-fixture.mjs', contents: `
      import { ContactGuard } from '../workers/contact/worker.mjs';
      import { handleContact } from '../workers/contact/handler.mjs';
      export class TestGuard extends ContactGuard {
        async seed(submissions) { await this.ctx.storage.put('state', { submissions }); }
      }
      export default {
        fetch(request, env) {
          return handleContact(request, { ...env, EMAIL: { send: async () => {} } }, async (url, options) => {
            // Construct a real Workers Request to validate Siteverify fetch options in the runtime.
            const verification = new Request(url, options);
            if (verification.redirect !== 'manual') return new Response(null, { status: 502 });
            return Response.json({ success: true, hostname: 'anthonymaiorana.com', action: 'website_contact' });
          });
        },
      };
    ` },
    { type: 'ESModule', path: root + 'workers/contact/worker.mjs' },
    { type: 'ESModule', path: root + 'workers/contact/handler.mjs' },
    { type: 'ESModule', path: root + 'src/data/contact.mjs' },
  ],
  durableObjects: { GUARD: { className: 'TestGuard', useSQLite: true } },
  bindings: {
    ALLOWED_ORIGINS: [origin], CONTACT_FROM: 'contact@example.org', CONTACT_TO: 'private@example.org',
    TURNSTILE_SECRET: 'test-secret', RATE_KEY: 'test-hmac-key',
  },
}));
after(async () => runtime.dispose());

async function submit(token, ip = '192.0.2.10') {
  return runtime.dispatchFetch(endpoint, {
    method: 'POST',
    headers: { Origin: origin, 'CF-Connecting-IP': ip, 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...fields, token }),
  });
}

test('SQLite guard allows only one concurrent use of a verified token across different IPs', async () => {
  const results = await Promise.all([
    submit('one-token', '192.0.2.21'), submit('one-token', '192.0.2.22'),
  ]);
  assert.deepEqual(results.map(response => response.status).sort(), [200, 400]);
  const reused = await submit('one-token', '192.0.2.23');
  assert.deepEqual(await reused.json(), { ok: false, code: 'verification' });
});

test('SQLite guard enforces three per rolling hour under concurrency', async () => {
  const results = await Promise.all(['one', 'two', 'three', 'four'].map(submitToken => submit(submitToken)));
  assert.deepEqual(results.map(response => response.status).sort(), [200, 200, 200, 429]);
  const limited = results.find(response => response.status === 429);
  assert.ok(Number(limited.headers.get('Retry-After')) > 3500);
});

test('SQLite guard rejects an eleventh submission in a rolling day and releases expired slots', async () => {
  const namespace = await runtime.getDurableObjectNamespace('GUARD');
  const guard = namespace.getByName('daily-limit-test');
  const now = Date.now();
  const spaced = Array.from({ length: 10 }, (_, index) => now - (21 - index * 2) * 60 * 60 * 1000);
  await guard.seed(spaced);
  assert.ok(await guard.takeSubmission() > 2 * 60 * 60);
  // Once the oldest submission is beyond 24 hours, the next request can use its slot.
  spaced[0] = now - 25 * 60 * 60 * 1000;
  await guard.seed(spaced);
  assert.equal(await guard.takeSubmission(), 0);
  assert.ok(await guard.takeSubmission() > 0);
});
