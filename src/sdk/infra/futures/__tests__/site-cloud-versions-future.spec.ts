import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { MockCredentialsProvider } from '@/sdk/dev/mock-credentials-provider';
import { WaldeAuthenticationError, WaldeUsageError, WaldeWorkflowError } from '@/sdk/domain/errors';
import { WaldeAdminFactory } from '@/sdk/infra/factories/walde-admin-factory';
import type { WaldeAdminFactoryConfig } from '@/sdk/infra/factories/walde-admin-factory';
import type { SiteCloudVersionsFuture } from '../site-cloud-versions-future';

const ORDERS = { kind: 'task', name: 'create-order', version: 7 } as const;
const VERSION = { ...ORDERS, state: 'kept', publishedAt: '2026-12-22T08:14:10.002Z', block: null };

describe('site({ id }).cloud().versions()', () => {
  let requests: { readonly url: string; readonly body: unknown }[];
  let answer: { readonly status: number; readonly body: unknown };

  const versions = (): SiteCloudVersionsFuture => {
    const config = { credentialsProvider: new MockCredentialsProvider(), endpoint: 'https://api.example', wsEndpoint: 'wss://ws.example', clientId: 'client', region: 'eu-central-1' };
    return WaldeAdminFactory.createAdmin(config as unknown as WaldeAdminFactoryConfig).site({ id: 'site 1' }).cloud().versions();
  };
  const refuse = (status: number, error: string): void => {
    answer = { status, body: { payload: null, metadata: { error } } };
  };

  beforeEach(() => {
    requests = [];
    answer = { status: 200, body: { payload: VERSION, metadata: {} } };
    vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
      requests.push({ url: String(input), body: JSON.parse(String(init?.body)) });
      return new Response(JSON.stringify(answer.body), { status: answer.status, headers: { 'content-type': 'application/json' } });
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it.each([
    ['list', () => versions().list(), { op: 'list' }],
    ['list with every filter', () => versions().list({ name: 'create-order', blocked: true, limit: 5, cursor: 'c1' }), { op: 'list', name: 'create-order', blocked: true, limit: 5, cursor: 'c1' }],
    ['block', () => versions().block({ ...ORDERS, reason: 'Creates each order twice' }), { op: 'block', ...ORDERS, reason: 'Creates each order twice' }],
    // What `list` answered can be handed back as it is.
    ['unblock', () => versions().unblock(VERSION as typeof ORDERS), { op: 'unblock', ...ORDERS }],
  ])('sends %s, and resolves to the answer', async (_name, chain, body) => {
    expect((await chain().resolve()).unwrap()).toEqual(VERSION);
    expect(requests).toEqual([{ url: 'https://api.example/v1/sites/site%201/versions/operations', body }]);
  });

  it('resolves a refusal to a WaldeWorkflowError', async () => {
    refuse(409, 'workflow/version-already-blocked: create-order@7 is already blocked by Anna Rossi: Creates each order twice');
    const refused = (await versions().block({ ...ORDERS, reason: 'Again' }).resolve()).unwrapErr();
    expect(refused).toBeInstanceOf(WaldeWorkflowError);
    expect(refused).toMatchObject({ reason: 'version-already-blocked', message: 'create-order@7 is already blocked by Anna Rossi: Creates each order twice' });
  });

  it('resolves a missing permission to a WaldeAuthenticationError', async () => {
    refuse(403, 'You do not have permission to perform dev.version.block');
    expect((await versions().block({ ...ORDERS, reason: 'Wrong' }).resolve()).unwrapErr()).toBeInstanceOf(WaldeAuthenticationError);
  });

  it('is no operation itself', async () => {
    await expect(versions().resolve()).rejects.toThrow(WaldeUsageError);
  });
});
