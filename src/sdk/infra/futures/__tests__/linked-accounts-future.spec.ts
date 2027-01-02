import { describe, expect, it, vi } from 'vitest';

import { WaldeConfigurationError, WaldeLinkedAccountError, WaldeUsageError, WaldeValidationError } from '@/sdk/domain/errors';
import type { AdminHttpClient } from '@/sdk/infra/adapters/admin-http-client';
import { ApiClient } from '@/sdk/infra/adapters/api-client';
import { HttpLinkedAccountsRepository, LINKED_ACCOUNTS_UNSUPPORTED_MESSAGE } from '@/sdk/infra/adapters/repositories/http-linked-accounts-repo';
import { WaldeAdminBrowser, type WaldeAdminBrowserConfig } from '@/sdk/infra/futures/walde-admin-browser';
import { WaldeAdmin } from '@/sdk/infra/futures/walde-admin-future';

/** The linked accounts on both admin roots, down to the request. */

const COUNTER = {
  channel: 'whatsapp', accountId: 'IT.1', label: '393331234567', email: 'counter@shop.example',
  routing: { kind: 'agent', projectId: 'p-shop', projectName: 'Shop', profile: 'orders-chat', agentName: 'Orders', policy: 'exclusive', state: 'available' },
};
const NORA = { channel: 'telegram', accountId: '7120045511', label: '', email: 'nora@shop.example', routing: { kind: 'walde' } };
const AGENT = { projectId: 'p-shop', profile: 'orders-chat', policy: 'exclusive' } as const;

function rootsOver(request: ReturnType<typeof vi.fn>) {
  const http = Object.fromEntries((['get', 'post'] as const).map((method) => [method, (...args: unknown[]) => request(method, ...args)]));
  const config = { linkedAccountsRepo: new HttpLinkedAccountsRepository(new ApiClient(http as unknown as AdminHttpClient)) };
  return [new WaldeAdmin(config as unknown as ConstructorParameters<typeof WaldeAdmin>[0]), new WaldeAdminBrowser(config as unknown as WaldeAdminBrowserConfig)] as const;
}

const answering = (payload: object) => vi.fn(async () => ({ payload: { apiVersion: '2026-12-30', ...payload }, metadata: {} }));
const failing = (details: object) => vi.fn(async () => { throw Object.assign(new Error('refused'), { details }); });

describe.each([['WaldeAdmin', 0], ['WaldeAdminBrowser', 1]] as const)('the linked accounts of %s', (_, root) => {
  it('lists the accounts', async () => {
    const request = answering({ linkedAccounts: [COUNTER, NORA] });

    expect((await rootsOver(request)[root].linkedAccounts().list().resolve()).unwrap()).toEqual([COUNTER, NORA]);
    expect(request.mock.calls.map((call: unknown[]) => call.slice(0, 2))).toEqual([['get', '/v1/people/linked-accounts']]);
  });

  it('sets a default agent and removes it, and answers the account each time', async () => {
    const request = answering({ linkedAccount: COUNTER });
    const account = rootsOver(request)[root].linkedAccount({ channel: 'whatsapp', accountId: 'IT.1' });

    expect((await account.setDefaultAgent(AGENT).resolve()).unwrap()).toEqual(COUNTER);
    expect((await account.removeDefaultAgent().resolve()).unwrap()).toEqual(COUNTER);
    expect(request.mock.calls.map((call: unknown[]) => call.slice(0, 3))).toEqual([
      ['post', '/v1/people/linked-account-operations', { op: 'setDefaultAgent', data: { channel: 'whatsapp', accountId: 'IT.1', ...AGENT } }],
      ['post', '/v1/people/linked-account-operations', { op: 'removeDefaultAgent', data: { channel: 'whatsapp', accountId: 'IT.1' } }],
    ]);
  });
});

describe('a failed request on the linked accounts', () => {
  const failureOf = async (request: ReturnType<typeof vi.fn>) => {
    const result = await rootsOver(request)[0].linkedAccount({ channel: 'whatsapp', accountId: 'IT.1' }).setDefaultAgent(AGENT).resolve();
    return result.isErr() ? result.error : null;
  };

  it.each([
    [400, 'invalid-policy'], [400, 'project-not-found'], [400, 'agent-not-reachable'], [403, 'exceeds-own-access'], [404, 'not-found'], [409, 'changed'],
  ])('resolves the refusal %i %s to its reason and sentence', async (statusCode, reason) => {
    const error = await failureOf(failing({ statusCode, response: { payload: {}, metadata: { error: `linked-account/${reason}: A sentence: with a colon.` } } }));

    expect(error).toBeInstanceOf(WaldeLinkedAccountError);
    expect(error).toMatchObject({ reason, message: 'A sentence: with a colon.', details: { statusCode, code: `linked-account/${reason}` } });
  });

  it('keeps a reason that a later platform adds as the failure it was', async () => {
    const text = 'linked-account/of-tomorrow: Later.';
    const error = await failureOf(vi.fn(async () => { throw new WaldeValidationError(text, { statusCode: 400, response: { payload: {}, metadata: { error: text } } }); }));

    expect(error).toBeInstanceOf(WaldeValidationError);
  });

  it('says when the platform has no such route', async () => {
    const error = await failureOf(failing({ statusCode: 403, response: { message: 'Missing Authentication Token' } }));

    expect(error).toBeInstanceOf(WaldeConfigurationError);
    expect(error).toMatchObject({ message: LINKED_ACCOUNTS_UNSUPPORTED_MESSAGE });
  });

  it('refuses to resolve a chain that asks for nothing', async () => {
    const [admin] = rootsOver(vi.fn());

    await expect(admin.linkedAccounts().resolve()).rejects.toThrow(WaldeUsageError);
    await expect(admin.linkedAccount({ channel: 'telegram', accountId: '1' }).resolve()).rejects.toThrow(WaldeUsageError);
  });
});
