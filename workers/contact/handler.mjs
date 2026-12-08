import { contactAction, contactLimits, contactReasons } from '../../src/data/contact.mjs';

const verifyUrl = 'https://challenges.cloudflare.com/turnstile/v0/siteverify';
const encoder = new TextEncoder();
const controls = /[\u0000-\u001f\u007f-\u009f]/u;
const messageControls = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/u;
const localPart = /^[a-z\d!#$%&'*+\/=?^_`{|}~-]+(?:\.[a-z\d!#$%&'*+\/=?^_`{|}~-]+)*$/i;
const domainLabel = /^[a-z\d](?:[a-z\d-]{0,61}[a-z\d])?$/i;
const allowedFields = new Set(['name', 'email', 'organization', 'reason', 'message', 'website', 'token']);

function respond(status, origin, code, extraHeaders = {}) {
  const headers = {
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'Vary': 'Origin',
    ...extraHeaders,
  };
  if (origin) headers['Access-Control-Allow-Origin'] = origin;
  if (status === 204) return new Response(null, { status, headers });
  return Response.json(code ? { ok: false, code } : { ok: true }, { status, headers });
}

async function readBody(request) {
  if (Number(request.headers.get('Content-Length')) > contactLimits.requestBytes) {
    return { status: 413, code: 'too_large' };
  }
  if (!request.body) return { status: 400, code: 'invalid' };

  const reader = request.body.getReader();
  const buffer = new Uint8Array(contactLimits.requestBytes);
  let bytesRead = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (bytesRead + value.byteLength > buffer.byteLength) {
        void reader.cancel().catch(() => {});
        return { status: 413, code: 'too_large' };
      }
      buffer.set(value, bytesRead);
      bytesRead += value.byteLength;
    }
    const json = new TextDecoder('utf-8', { fatal: true }).decode(buffer.subarray(0, bytesRead));
    return { value: JSON.parse(json) };
  } catch {
    return { status: 400, code: 'invalid' };
  } finally {
    reader.releaseLock();
  }
}

function validate(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value) ||
      Object.entries(value).some(([key, field]) => !allowedFields.has(key) || typeof field !== 'string')) {
    return null;
  }

  const { name, email, organization = '', reason, message, website = '', token } = value;
  if (website !== '' || !name?.trim() || !email || !message?.trim() ||
      !Object.hasOwn(contactReasons, reason) || !token || /[\s\u0000-\u001f\u007f]/u.test(token) ||
      name.length > contactLimits.name || email.length > contactLimits.email ||
      organization.length > contactLimits.organization || message.length > contactLimits.message ||
      token.length > contactLimits.token || [name, email, organization].some(field => controls.test(field))) {
    return null;
  }
  const normalizedMessage = message.replace(/\r\n?/g, '\n').trim();
  const address = email.trim();
  const [local, domain, ...extra] = address.split('@');
  if (messageControls.test(normalizedMessage) || !local || local.length > 64 || !localPart.test(local) ||
      !domain?.includes('.') || extra.length || !domain.split('.').every(label => domainLabel.test(label))) {
    return null;
  }

  return { name: name.trim(), email: address, organization: organization.trim(), reason, message: normalizedMessage, token };
}

async function verifyToken(token, env, hostname, verifyRequest) {
  const response = await verifyRequest(verifyUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ secret: env.TURNSTILE_SECRET, response: token }),
    // Fail closed on 3xx without forwarding the secret, including on older Workers runtimes.
    redirect: 'manual',
    signal: AbortSignal.timeout(8000),
  });
  if (!response.ok) {
    console.error('Contact Siteverify returned HTTP', response.status);
    throw new Error('Verification service unavailable');
  }
  const result = await response.json();
  const serviceError = ['internal-error', 'missing-input-secret', 'invalid-input-secret']
    .find(code => result['error-codes']?.includes(code));
  if (serviceError) {
    console.error('Contact Siteverify error', serviceError);
    throw new Error('Verification service unavailable');
  }
  return result.success === true && result.hostname === hostname && result.action === contactAction;
}

function hex(digest) {
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
}

async function hashedIP(ip, secret) {
  const key = await crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const digest = await crypto.subtle.sign('HMAC', key, encoder.encode(ip));
  return hex(digest);
}

export async function handleContact(request, env, verifyRequest = (url, options) => fetch(url, options)) {
  const { pathname, search } = new URL(request.url);
  if (pathname !== '/submit' || search) return respond(404, null, 'not_found');

  const origin = request.headers.get('Origin');
  if (!origin || !Array.isArray(env.ALLOWED_ORIGINS) || !env.ALLOWED_ORIGINS.includes(origin)) {
    return respond(403, null, 'forbidden');
  }

  if (request.method === 'OPTIONS') {
    if (request.headers.get('Access-Control-Request-Method') !== 'POST') {
      return respond(405, origin, 'method', { Allow: 'POST, OPTIONS' });
    }
    return respond(204, origin, null, {
      'Access-Control-Allow-Methods': 'POST',
      'Access-Control-Allow-Headers': 'Content-Type',
      'Access-Control-Max-Age': '600',
      'Vary': 'Origin, Access-Control-Request-Method, Access-Control-Request-Headers',
    });
  }
  if (request.method !== 'POST') return respond(405, origin, 'method', { Allow: 'POST, OPTIONS' });
  if (request.headers.get('Content-Type')?.split(';', 1)[0].trim().toLowerCase() !== 'application/json' ||
      request.headers.has('Content-Encoding')) {
    return respond(415, origin, 'invalid');
  }

  const body = await readBody(request);
  if (body.code) return respond(body.status, origin, body.code);
  const inquiry = validate(body.value);
  if (!inquiry) return respond(400, origin, 'invalid');

  const ip = request.headers.get('CF-Connecting-IP');
  if (!ip || !env.TURNSTILE_SECRET || !env.CONTACT_TO || !env.CONTACT_FROM || !env.RATE_KEY) {
    console.error(ip ? 'Contact Worker configuration unavailable' : 'Contact Worker IP header unavailable');
    return respond(503, origin, 'unavailable');
  }

  let stage = 'Turnstile verification';
  try {
    if (!await verifyToken(inquiry.token, env, new URL(origin).hostname, verifyRequest)) {
      return respond(400, origin, 'verification');
    }

    stage = 'replay protection';
    // Siteverify redemption can take time to propagate. Reserve each token globally before sending.
    const tokenDigest = hex(await crypto.subtle.digest('SHA-256', encoder.encode(inquiry.token)));
    if (!await env.GUARD.getByName('token:' + tokenDigest).claimToken()) {
      return respond(400, origin, 'verification');
    }

    stage = 'rate limit';
    const ipDigest = await hashedIP(ip, env.RATE_KEY);
    const retryAfter = await env.GUARD.getByName('ip:' + ipDigest).takeSubmission();
    if (retryAfter) return respond(429, origin, 'limited', { 'Retry-After': String(retryAfter) });

    stage = 'email sending';
    await env.EMAIL.send({
      from: { email: env.CONTACT_FROM, name: 'AnthonyMaiorana.com' },
      to: env.CONTACT_TO,
      replyTo: inquiry.email,
      subject: '[Website Inquiry] ' + contactReasons[inquiry.reason],
      text: [
        'Name: ' + inquiry.name,
        'Email: ' + inquiry.email,
        'Organization: ' + (inquiry.organization || 'Not provided'),
        '',
        inquiry.message,
      ].join('\n'),
    });
    return respond(200, origin);
  } catch (error) {
    const code = typeof error?.code === 'string' && /^E_[A-Z_]{2,40}$/.test(error.code) ? error.code : undefined;
    console.error('Contact Worker failed', stage, code ?? '');
    return respond(503, origin, 'unavailable');
  }
}
