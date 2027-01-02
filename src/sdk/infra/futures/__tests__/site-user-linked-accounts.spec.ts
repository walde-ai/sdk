import { describe, expect, it, vi } from 'vitest';

import { WaldeConfigurationError, WaldeSiteUserAccountError, WaldeValidationError } from '@/sdk/domain/errors';
import type { AdminHttpClient } from '@/sdk/infra/adapters/admin-http-client';
import { ApiClient } from '@/sdk/infra/adapters/api-client';
import { HttpSiteUserPoolRepo } from '@/sdk/infra/adapters/repositories/http-site-user-pool-repo';
import { SiteUserPoolFuture } from '@/sdk/infra/futures/site-user-pool-future';

/** `admin.site({ id }).userPool({ name }).user(...).linkedAccounts()`, down to the request. */

const CODE = { channel: 'telegram', code: 'LINK-K7M4Q-2XH9P', url: 'https://t.me/walde_bot?start=LINK-K7M4Q-2XH9P', expiresAt: '2027-01-07T09:30:00.000Z' };
const ACCOUNT = { id: '01KDR6M8Q4T0V6X2Y9ZABCDEFG', channel: 'whatsapp', linkedAt: '2026-12-31T09:41:12.000Z', lastMessageAt: '2027-01-02T17:05:40.000Z' };

const accountsOver = (post: ReturnType<typeof vi.fn>) => {
  const repo = new HttpSiteUserPoolRepo(new ApiClient({ post } as unknown as AdminHttpClient));
  return new SiteUserPoolFuture({ repo, siteId: 's-4f2a', poolName: 'members' }).user({ email: 'anna@example.com' }).linkedAccounts();
};
const failing = (statusCode: number, response: object) => vi.fn(async () => { throw Object.assign(new Error('refused'), { details: { statusCode, response } }); });
const refusedWith = (statusCode: number, error: string) => failing(statusCode, { payload: {}, metadata: { error } });

describe('the linked accounts of a pool user in the admin SDK', () => {
  it('makes a code, lists the accounts and ends a link', async () => {
    const answers = [{ code: CODE }, { accounts: [ACCOUNT] }, { accounts: [] }];
    const post = vi.fn(async () => ({ payload: { apiVersion: '2026-12-31', ...answers.shift() }, metadata: {} }));
    const accounts = accountsOver(post);

    expect((await accounts.createCode({ channel: 'telegram' }).resolve()).unwrap()).toEqual(CODE);
    expect((await accounts.list().resolve()).unwrap()).toEqual([ACCOUNT]);
    expect((await accounts.unlink({ id: ACCOUNT.id }).resolve()).unwrap()).toEqual([]);
    const common = { apiVersion: '2026-12-31', siteId: 's-4f2a', pool: 'members', user: { by: 'email', value: 'anna@example.com' } };
    expect(post.mock.calls.map((call: unknown[]) => call.slice(0, 2))).toEqual([
      ['/v1/people/site-user-accounts', { ...common, op: 'create-code', channel: 'telegram' }],
      ['/v1/people/site-user-accounts', { ...common, op: 'list-accounts' }],
      ['/v1/people/site-user-accounts', { ...common, op: 'unlink-account', accountId: ACCOUNT.id }],
    ]);
  });

  it.each([
    [404, 'user-not-found'], [400, 'user-not-usable'], [400, 'no-agent'], [400, 'channel-not-available'], [404, 'account-not-found'],
  ])('answers the refusal %i %s with its reason and sentence', async (statusCode, reason) => {
    const error = (await accountsOver(refusedWith(statusCode, `site-user-account/${reason}: A sentence: with a colon.`)).list().resolve()).unwrapErr();
    expect(error).toBeInstanceOf(WaldeSiteUserAccountError);
    expect(error).toMatchObject({ reason, message: 'A sentence: with a colon.' });
  });

  it('keeps every other refusal as it is, such as that of a permission', async () => {
    const error = (await accountsOver(refusedWith(403, 'permission/denied: You may not link accounts.')).list().resolve()).unwrapErr();
    expect(error).not.toBeInstanceOf(WaldeSiteUserAccountError);
    expect(error.message).toBe('refused');
  });

  it('names a platform without the route', async () => {
    const error = (await accountsOver(failing(404, { message: 'Not Found' })).list().resolve()).unwrapErr();
    expect(error).toBeInstanceOf(WaldeConfigurationError);
    expect(error.message).toBe('This platform version cannot link accounts to the users of a site.');
  });

  it('refuses a channel that nobody has before any request', async () => {
    const post = vi.fn();
    expect((await accountsOver(post).createCode({ channel: 'sms' as never }).resolve()).unwrapErr()).toBeInstanceOf(WaldeValidationError);
    expect(post).not.toHaveBeenCalled();
  });
});
