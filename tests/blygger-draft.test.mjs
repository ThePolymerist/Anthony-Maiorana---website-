import assert from 'node:assert/strict';
import test from 'node:test';
import { draftThread } from '../scripts/blygger-draft.mjs';

const api = 'https://blyg.anthonymaiorana.com/api';
const md = '# Example\n\nA **private** test.\n';
const capabilities = { scopes: ['owner:draft'], operations: ['createItem', 'preview'], endpoints: { api } };

test('Checks the grant before disclosing text and only previews and creates a new thread', async () => {
  const calls = [];
  const link = await draftThread(md, 'fixture', async (url, opts) => {
    calls.push([url, opts.method]);
    assert.equal(opts.redirect, 'error');
    assert.equal(opts.credentials, 'omit');
    assert.equal(opts.headers.Authorization, 'Bearer fixture');
    if (calls.length === 1) {
      assert.equal(opts.body, undefined);
      return Response.json(capabilities);
    }
    assert.deepEqual(JSON.parse(opts.body), { kind: 'thread', contentMd: md });
    return Response.json(calls.length === 2 ? { html: '<h1>Example</h1>' } :
      { id: 'abc', kind: 'thread', status: 'draft', contentMd: md }, { status: calls.length === 2 ? 200 : 201 });
  });
  assert.equal(link, 'https://blyg.anthonymaiorana.com/studio/edit/abc');
  assert.deepEqual(calls, [[api + '/capabilities', 'GET'], [api + '/preview', 'POST'], [api + '/items', 'POST']]);
});

test('Rejects extra permissions, an unexpected server and missing credentials before writing', async () => {
  for (const change of [{ scopes: ['owner:draft', 'owner:publish'] }, { scopes: ['owner:read'] },
    { scopes: ['owner:draft', 'owner:read'] }, { endpoints: { api: 'https://example.org/api' } },
    { operations: [...capabilities.operations, 'publishItem'] }]) {
    let count = 0;
    await assert.rejects(draftThread(md, 'fixture', async () => {
      count++;
      return Response.json({ ...capabilities, ...change });
    }), /owner:draft/);
    assert.equal(count, 1);
  }
  await assert.rejects(draftThread(md, ''), /BLYGGER_DRAFT_TOKEN/);
  await assert.rejects(draftThread('  ', 'fixture'), /Empty/);
});

test('Never retries an ambiguous creation or includes a server error body in the output', async () => {
  let calls = 0;
  await assert.rejects(draftThread(md, 'fixture', async () => {
    calls++;
    return [null, Response.json(capabilities), Response.json({html: '<p>ok</p>'}), new Response(md, {status: 503})][calls];
  }), { message: 'items returned HTTP 503 Check Studio before retrying to avoid duplicates.' });
  assert.equal(calls, 3);
});
