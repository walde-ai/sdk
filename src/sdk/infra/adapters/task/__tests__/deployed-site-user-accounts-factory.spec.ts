import { describe, expect, it, vi } from 'vitest';

import { WaldeConfigurationError, WaldeSiteUserAccountError, WaldeSystemError, WaldeUsageError } from '@/sdk/domain/errors';
import type { WaldeError } from '@/sdk/domain/errors';
import type { ISiteUserAccounts } from '@/sdk/domain/ports/out/site-user-accounts';

import { DeployedSiteUserAccountsFactory } from '../deployed-site-user-accounts-factory';
import { DeployedTaskAccess } from '../deployed-task-access';
import { ENDPOINT, json, network, type Reply, text, unreachable } from './task-call-fixtures';

const ANNA = { by: 'id', value: '6f1c0f0e-5b0e-4c57-9d0f-3f9f5a1c2b7d' } as const;
const ADDRESS = { task: 'connect-whats-app', pool: 'members', user: ANNA };
const CODE = { channel: 'whatsapp', code: 'LINK-K7M4Q-2XH9P', url: 'https://wa.me/391234567890?text=LINK-K7M4Q-2XH9P', expiresAt: '2027-01-07T09:30:00.000Z' };
const ACCOUNT = { id: '01KDR6M8Q4T0V6X2Y9ZABCDEFG', channel: 'whatsapp', linkedAt: '2026-12-31T09:41:12.000Z', lastMessageAt: '2027-01-02T17:05:40.000Z' };

const answering = (members: object): Reply => json(200, { payload: { apiVersion: '2026-12-31', ...members } });
const TOKEN = json(200, { payload: { token: 'secret-token', expiresAt: '2026-12-24T10:10:00.000Z' } });
const refused = (status: number, reason: string, retryAfterSeconds = 0): Reply => json(status, {
  message: `site-user-account/${reason}: No.`, error: { reason, message: 'No.', retryAfterSeconds },
});

function deployed(replies: readonly Reply[], environment: Readonly<Record<string, string>> = { AWS_LAMBDA_FUNCTION_NAME: 'f', WALDE_API_ENDPOINT: ENDPOINT }) {
  const net = network([TOKEN, ...replies]);
  const signer = { sign: vi.fn(async () => ({ authorization: 'signed', date: '20261224T100000Z', securityToken: 'session' })) };
  const factory = new DeployedSiteUserAccountsFactory(new DeployedTaskAccess({ ...net.dependencies, readEnvironment: (name) => environment[name], signer }));
  return { factory, calls: () => net.sent.filter(({ url }) => !url.endsWith('/v1/task/token')) };
}

async function failureOf(work: Promise<unknown>): Promise<WaldeError> {
  try {
    await work;
  } catch (error) {
    return error as WaldeError;
  }
  throw new Error('it did not fail');
}

describe('DeployedSiteUserAccountsFactory', () => {
  it('sends each operation with the task and its token, and never a site', async () => {
    const { calls, factory } = deployed([answering({ code: CODE }), answering({ accounts: [ACCOUNT] }), answering({ accounts: [] })]);
    const accounts = factory.create(ADDRESS);

    expect(await accounts.createCode('whatsapp')).toEqual(CODE);
    expect(await accounts.list()).toEqual([ACCOUNT]);
    expect(await accounts.unlink(ACCOUNT.id)).toEqual([]);
    const common = { apiVersion: '2026-12-31', pool: 'members', user: ANNA };
    expect(calls().map(({ body }) => body)).toEqual([
      { ...common, op: 'create-code', channel: 'whatsapp' },
      { ...common, op: 'list-accounts' },
      { ...common, op: 'unlink-account', accountId: ACCOUNT.id },
    ]);
    for (const { headers, url } of calls()) {
      expect(url).toBe(`${ENDPOINT}/v1/task/site-users/accounts`);
      expect(headers).toEqual({ 'Content-Type': 'application/json', 'Authorization': 'Bearer secret-token', 'Walde-Task': 'connect-whats-app' });
    }
  });

  it('keeps what a later platform adds out of the answer', async () => {
    const { factory } = deployed([answering({ accounts: [{ ...ACCOUNT, label: 'later' }] })]);
    expect(await factory.create(ADDRESS).list()).toEqual([ACCOUNT]);
  });

  it.each([
    ['a code, because the last one replaces the ones before', (accounts: ISiteUserAccounts) => accounts.createCode('whatsapp'), answering({ code: CODE }), 2],
    ['the list', (accounts: ISiteUserAccounts) => accounts.list(), answering({ accounts: [ACCOUNT] }), 2],
  ])('asks again for %s when nobody answers', async (_, call, answer, requests) => {
    const { calls, factory } = deployed([unreachable, answer]);
    await call(factory.create(ADDRESS));
    expect(calls()).toHaveLength(requests);
  });

  it('ends a link once, because the second time would say that there is none', async () => {
    const { calls, factory } = deployed([unreachable]);
    const error = await failureOf(factory.create(ADDRESS).unlink(ACCOUNT.id));
    expect(error).toBeInstanceOf(WaldeSystemError);
    expect(error.message).toBe('Walde did not confirm the call on the linked accounts: it could not be reached (ECONNRESET). Whether it was done is unknown.');
    expect(JSON.stringify([error.message, error.details])).not.toContain('secret-token');
    expect(calls()).toHaveLength(1);
  });

  it.each([
    [404, 'user-not-found', 0],
    [400, 'user-not-usable', 0],
    [400, 'no-agent', 0],
    [400, 'channel-not-available', 0],
    [404, 'account-not-found', 0],
    [429, 'rate-limited', 60],
  ] as const)('answers the refusal %i %s at once', async (status, reason, retryAfterSeconds) => {
    const { calls, factory } = deployed([refused(status, reason, retryAfterSeconds)]);
    const error = await failureOf(factory.create(ADDRESS).createCode('whatsapp'));
    expect(error).toBeInstanceOf(WaldeSiteUserAccountError);
    expect(error).toMatchObject({ reason, message: 'No.', retryAfterSeconds });
    expect(calls()).toHaveLength(1);
  });

  it.each([
    ['a limit of the gateway of AWS', json(429, { message: 'Too Many Requests' }), WaldeSiteUserAccountError, 'Walde has too many calls on linked accounts at the moment.'],
    ['a push that the platform has not read yet', json(403, { message: 'site-user-account/grant-missing: The task "connect-whats-app" needs MembersUserPool.grant().linkAccounts().' }), WaldeConfigurationError, 'The task "connect-whats-app" needs MembersUserPool.grant().linkAccounts().'],
    ['a reason that this SDK does not know', refused(400, 'invalid-request'), WaldeSystemError, 'No.'],
    ['a platform without the route', json(404, { message: 'Not Found' }), WaldeSystemError, 'Walde answered 404 to the call on the linked accounts.'],
    ['a platform that is broken', text(500, 'oops'), WaldeSystemError, 'Walde did not confirm the call on the linked accounts: it answered 500. Whether it was done is unknown.'],
    ['an answer without the code', answering({}), WaldeSystemError, 'Walde answered the call on the linked accounts in a form that this version of the SDK cannot read.'],
  ] as const)('explains %s', async (_, reply, type, message) => {
    const error = await failureOf(deployed([reply, reply, reply]).factory.create(ADDRESS).createCode('whatsapp'));
    expect(error).toBeInstanceOf(type);
    expect(error.message).toBe(message);
  });

  it('asks for a push when the platform refuses the token twice', async () => {
    const old = json(401, { message: 'task/token-invalid: No.' });
    expect(await failureOf(deployed([old, TOKEN, old]).factory.create(ADDRESS).list())).toBeInstanceOf(WaldeConfigurationError);
  });

  it('refuses on the machine of a developer, and asks for a push without an address', () => {
    expect(() => deployed([], { AWS_PROFILE: 'work' }).factory.create(ADDRESS)).toThrow(WaldeUsageError);
    expect(() => deployed([], { WALDE_ACCESS_ID: 'a' }).factory.create(ADDRESS)).toThrow('so this task cannot reach the linked accounts of a pool user. Push the site again.');
  });
});
