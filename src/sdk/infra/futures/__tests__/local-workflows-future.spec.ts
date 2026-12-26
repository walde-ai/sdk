import { beforeEach, describe, expect, it } from 'vitest';

import { WaldeCaseError, WaldeConfigurationError, WaldeUnexpectedError, WaldeWorkflowError } from '@/sdk/domain/errors';
import { LocalWorkflowsHttpClient } from '@/sdk/infra/adapters/local-workflows-http-client';

import { LocalWorkflowsFuture } from '../local-workflows-future';

interface Sent {
  readonly method: string;
  readonly path: string;
  readonly headers: Readonly<Record<string, string>>;
  readonly body: unknown;
}

const json = (status: number, body: unknown): Response => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

describe('LocalWorkflowsFuture', () => {
  let sent: Sent[];
  let answer: () => Response;
  let local: LocalWorkflowsFuture;

  beforeEach(() => {
    sent = [];
    answer = (): Response => json(200, { payload: { done: true }, metadata: {} });
    local = new LocalWorkflowsFuture(new LocalWorkflowsHttpClient({
      baseUrl: 'http://127.0.0.1:3001',
      port: 3001,
      fetchImpl: async (input, init) => {
        sent.push({
          method: init?.method ?? 'GET', path: String(input).replace('http://127.0.0.1:3001', ''),
          headers: init?.headers as Record<string, string>, body: init?.body === undefined ? null : JSON.parse(String(init.body)),
        });
        return answer();
      },
    }));
  });

  it('sends the operations on cases to the dev server, as a local command and without credentials', async () => {
    await local.cases().list({ status: 'pending' }).resolve();
    await local.case({ reference: 8 }).get().resolve();

    expect(sent).toEqual([
      { method: 'POST', path: '/_walde/dev/cases/operations', headers: { 'Content-Type': 'application/json', 'x-walde-dev': '1' }, body: { op: 'list', status: 'pending' } },
      { method: 'POST', path: '/_walde/dev/cases/8/operations', headers: { 'Content-Type': 'application/json', 'x-walde-dev': '1' }, body: { op: 'get' } },
    ]);
  });

  it('skips, answers and starts through the routes that exist only locally', async () => {
    const result = await local.skip({ case: { reference: 8 }, timeout: true }).resolve();
    await local.answer({ case: { reference: 8 }, text: 'Approve', files: [{ name: 'a.txt', contentType: 'text/plain', contents: Buffer.from('Hi') }] }).resolve();
    await local.startFromTrigger({ workflow: 'triage', triggerId: 'nightly', data: null }).resolve();

    expect(result.unwrap()).toEqual({ done: true });
    expect(sent.map(({ path, body }) => [path, body])).toEqual([
      ['/_walde/dev/cases/8/skip', { apiVersion: '2026-12-23', timeout: true }],
      ['/_walde/dev/cases/8/answer', { apiVersion: '2026-12-23', text: 'Approve', files: [{ name: 'a.txt', contentType: 'text/plain', base64: 'SGk=' }] }],
      ['/_walde/dev/workflows/triage/triggers/nightly', { apiVersion: '2026-12-23', data: null }],
    ]);
  });

  it('answers the refusals of the case API as a deployed site does', async () => {
    answer = (): Response => json(404, { payload: {}, metadata: { error: 'case/not-found: No such case.' } });
    expect((await local.case({ reference: 8 }).get().resolve()).unwrapErr()).toBeInstanceOf(WaldeCaseError);

    answer = (): Response => json(400, { payload: {}, metadata: { error: 'workflow/invalid-state: The state does not fit.', issues: [{ path: 'message', message: 'Required' }] } });
    const refused = (await local.cases().startExecution({ workflow: 'triage', state: {} }).resolve()).unwrapErr();
    expect(refused).toBeInstanceOf(WaldeWorkflowError);
    expect(refused).toMatchObject({ issues: [{ path: 'message', message: 'Required' }] });
  });

  it('says that no server answers', async () => {
    answer = (): Response => { throw new TypeError('fetch failed'); };
    const error = (await local.project().resolve()).unwrapErr();
    expect(error).toBeInstanceOf(WaldeConfigurationError);
    expect(error.message).toBe('walde dev is not running on port 3001. Start it in this project, or pass --port.');
  });

  it('tells the project of a server, an older server and another program apart', async () => {
    const project = { root: '/shop', sdkVersion: '0.11.0', workflows: true };
    answer = (): Response => json(200, { apiVersion: '2026-12-23', ...project });
    expect((await local.project().resolve()).unwrap()).toEqual({ kind: 'project', ...project });
    answer = (): Response => json(404, { error: 'Not found' });
    expect((await local.project().resolve()).unwrap()).toEqual({ kind: 'older' });
    answer = (): Response => new Response('<html></html>', { headers: { 'Content-Type': 'text/html' } });
    expect((await local.project().resolve()).unwrapErr()).toBeInstanceOf(WaldeUnexpectedError);
  });
});
