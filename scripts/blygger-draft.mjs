// Send one new Markdown Thread to Studio. This command has no publishing path.
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';

const origin = 'https://blyg.anthonymaiorana.com';

export async function draftThread(contentMd, token, request = fetch) {
  if (!token || /\s/.test(token)) throw new Error('Set BLYGGER_DRAFT_TOKEN to a draft-only REST token.');
  if (!contentMd.trim()) throw new Error('Empty Markdown file.');
  async function api(path, data) {
    const response = await request(origin + '/api/' + path, {
      redirect: 'error',
      credentials: 'omit',
      signal: AbortSignal.timeout(30_000),
      headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
      method: data ? 'POST' : 'GET',
      body: data && JSON.stringify(data),
    });
    if (!response.ok) throw new Error(path + ' returned HTTP ' + response.status);
    return response.json();
  }
  const { scopes, operations, endpoints } = await api('capabilities');
  if (scopes?.length !== 1 || scopes[0] !== 'owner:draft' ||
      endpoints?.api !== origin + '/api' || !operations?.includes('createItem') ||
      !operations.includes('preview') || operations.some(op => /publish/i.test(op))) {
    throw new Error('Expected owner:draft only on the AnthonyMaiorana.com Studio REST API.');
  }
  const thread = { kind: 'thread', contentMd };
  const preview = await api('preview', thread);
  if (!preview.html?.trim()) throw new Error('Empty preview. No draft sent.');
  try {
    const draft = await api('items', thread);
    if (draft.kind !== 'thread' || draft.status !== 'draft' || !draft.id || draft.contentMd !== contentMd) {
      throw new Error('Unexpected Studio response.');
    }
    return origin + '/studio/edit/' + encodeURIComponent(draft.id);
  } catch (err) {
    throw new Error(err.message + ' Check Studio before retrying to avoid duplicates.');
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    if (process.argv.length !== 3) throw new Error('Usage: node scripts/blygger-draft.mjs article.md');
    const markdown = await readFile(process.argv[2], 'utf8');
    console.log(await draftThread(markdown, process.env.BLYGGER_DRAFT_TOKEN));
  } catch (err) {
    console.error(err.message);
    process.exitCode = 1;
  }
}
