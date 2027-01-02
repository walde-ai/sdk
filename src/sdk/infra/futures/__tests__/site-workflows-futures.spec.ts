import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { MockCredentialsProvider } from '@/sdk/dev/mock-credentials-provider';
import { WaldeUsageError, WaldeWorkflowError } from '@/sdk/domain/errors';
import { WaldeAdminFactory } from '@/sdk/infra/factories/walde-admin-factory';
import type { WaldeAdminFactoryConfig } from '@/sdk/infra/factories/walde-admin-factory';
import { MakeWaldeAdmin } from '@/sdk/make-walde-admin-browser';

const CONFIG = { credentialsProvider: new MockCredentialsProvider(), endpoint: 'https://api.example', wsEndpoint: 'wss://ws.example', clientId: 'client', region: 'eu-central-1' };

/** The two entries of the package, which have to offer the same chains. */
const ENTRIES = {
  node: () => WaldeAdminFactory.createAdmin(CONFIG as unknown as WaldeAdminFactoryConfig).site({ id: 'site 1' }),
  browser: () => MakeWaldeAdmin(CONFIG as unknown as Parameters<typeof MakeWaldeAdmin>[0]).site({ id: 'site 1' }),
};

describe.each(Object.entries(ENTRIES))('the workflow chains of the %s entry', (_name, site) => {
  let requests: { readonly url: string; readonly body: unknown }[];
  let answer: { readonly status: number; readonly body: unknown };

  const workflow = () => site().workflow({ name: 'handle-request' });

  beforeEach(() => {
    requests = [];
    answer = { status: 200, body: { payload: { items: [], nextCursor: '' }, metadata: {} } };
    vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
      requests.push({ url: String(input), body: JSON.parse(String(init?.body)) });
      return new Response(JSON.stringify(answer.body), { status: answer.status, headers: { 'content-type': 'application/json' } });
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it.each([
    ['list', () => site().workflows().list(), { op: 'list' }],
    ['a page of list', () => site().workflows().list({ limit: 5, cursor: 'c1' }), { op: 'list', limit: 5, cursor: 'c1' }],
    ['run', () => site().workflows().run({ executionId: 'e1' }), { op: 'run', execution: 'e1' }],
    ['get', () => workflow().get(), { op: 'get', workflow: 'handle-request' }],
    ['versions', () => workflow().versions({ limit: 4 }), { op: 'versions', workflow: 'handle-request', limit: 4 }],
    ['definition', () => workflow().definition({ version: 5 }), { op: 'definition', workflow: 'handle-request', version: 5 }],
    ['runs', () => workflow().runs({ group: 'escalated', search: '#1044' }), { op: 'runs', workflow: 'handle-request', group: 'escalated', search: '#1044' }],
  ])('send %s, and resolve to the answer', async (_operation, chain, body) => {
    expect((await chain().resolve()).unwrap()).toEqual({ items: [], nextCursor: '' });
    expect(requests).toEqual([{ url: 'https://api.example/v1/sites/site%201/workflows/operations', body }]);
  });

  it('resolve stepFigures to the list of the steps', async () => {
    answer = { status: 200, body: { payload: { steps: [{ step: 'classify', runs: 12, timeP50Ms: 900 }] }, metadata: {} } };
    expect((await workflow().stepFigures({ version: 5 }).resolve()).unwrap()).toEqual([{ step: 'classify', runs: 12, timeP50Ms: 900 }]);
    expect(requests.map(({ body }) => body)).toEqual([{ op: 'step-figures', workflow: 'handle-request', version: 5 }]);
  });

  it.each([
    [404, 'not-found', 'This site has no workflow "handle-request".'],
    [404, 'execution-not-found', 'This site has no run "e1".'],
    [400, 'invalid-request', '"limit" must be a whole number from 1 to 20.'],
  ])('resolve a refusal with %i to a WaldeWorkflowError with the reason %s', async (status, reason, sentence) => {
    answer = { status, body: { payload: null, metadata: { error: `workflow/${reason}: ${sentence}` } } };
    const refused = (await workflow().get().resolve()).unwrapErr();
    expect(refused).toBeInstanceOf(WaldeWorkflowError);
    expect(refused).toMatchObject({ reason, message: sentence });
  });

  it('are no operations themselves', async () => {
    await expect(site().workflows().resolve()).rejects.toThrow(WaldeUsageError);
    await expect(workflow().resolve()).rejects.toThrow(WaldeUsageError);
  });
});
