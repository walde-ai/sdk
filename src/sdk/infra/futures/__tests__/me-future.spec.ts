import { describe, expect, it, vi } from 'vitest';

import { WaldeConfigurationError, WaldeMeError, WaldeValidationError } from '@/sdk/domain/errors';
import type { AdminHttpClient } from '@/sdk/infra/adapters/admin-http-client';
import { ApiClient } from '@/sdk/infra/adapters/api-client';
import { HttpMeRepository, ME_UNSUPPORTED_MESSAGE } from '@/sdk/infra/adapters/repositories/http-me-repo';
import { WaldeAdminBrowser, type WaldeAdminBrowserConfig } from '@/sdk/infra/futures/walde-admin-browser';
import { WaldeAdmin } from '@/sdk/infra/futures/walde-admin-future';

/** The person's own record on both admin roots, down to the request. */

const ME = { email: 'marta@example.com', firstName: 'Marta', lastName: 'Rossi' };

function rootsOver(request: ReturnType<typeof vi.fn>) {
  const http = Object.fromEntries((['get', 'post'] as const).map((method) => [method, (...args: unknown[]) => request(method, ...args)]));
  const config = { meRepo: new HttpMeRepository(new ApiClient(http as unknown as AdminHttpClient)) };
  return [new WaldeAdmin(config as unknown as ConstructorParameters<typeof WaldeAdmin>[0]), new WaldeAdminBrowser(config as unknown as WaldeAdminBrowserConfig)] as const;
}

const answering = (payload: unknown) => vi.fn(async () => ({ payload, metadata: {} }));
const failing = (details: object) => vi.fn(async () => { throw Object.assign(new Error('refused'), { details }); });

describe('admin.me()', () => {
  it.each([0, 1])('reads the record and changes the name with one request each, and answers the record without its version', async (root) => {
    const request = answering({ apiVersion: '2026-12-23', ...ME });
    const admin = rootsOver(request)[root]!;

    expect((await admin.me().resolve()).unwrap()).toEqual(ME);
    expect((await admin.me().setName({ firstName: 'Marta', lastName: '' }).resolve()).unwrap()).toEqual(ME);
    expect(request.mock.calls.map((call: unknown[]) => call.slice(0, 3))).toEqual([
      expect.arrayContaining(['get', '/v1/people/me']),
      ['post', '/v1/people/me/operations', { op: 'setName', data: { firstName: 'Marta', lastName: '' } }],
    ]);
  });

  it.each([0, 1])('answers what the person may do, by the line of a project before the one for every project', async (root) => {
    const access = {
      everyProject: { role: 'viewer', permissions: ['post:read', 'brief:read'] },
      projects: { 'p-1': { role: 'custom', permissions: ['post:read', 'post:update', 'newer:read'] }, 'p-2': { role: 'none', permissions: [] } },
      account: ['usage:read'],
    };
    const request = answering({ apiVersion: '2026-12-23', owner: false, access });

    const mine = (await rootsOver(request)[root]!.me().access().resolve()).unwrap();

    expect(request.mock.calls.map((call: unknown[]) => call.slice(0, 2))).toEqual([['get', '/v1/people/me/access']]);
    expect(mine).toMatchObject({ owner: false, access });
    expect(mine.project('p-1').can('post:update')).toBe(true);
    expect(mine.project('p-1').can('brief:read')).toBe(false);
    expect(mine.project('p-2').can('post:read')).toBe(false);
    expect(mine.project('p-3').can('brief:read')).toBe(true);
    expect(mine.project('toString').can('brief:read')).toBe(true);
    expect([mine.can('usage:read'), mine.can('invoice:read')]).toEqual([true, false]);
  });

  it.each([
    { says: { allPermissionsApply: true }, allPermissionsApply: true },
    { says: { allPermissionsApply: false }, allPermissionsApply: false },
    { says: {}, allPermissionsApply: false },
  ])('tells whether all permissions of the members apply, and that they do not when the platform says $says', async ({ says, allPermissionsApply }) => {
    const nothing = { everyProject: { role: 'none', permissions: [] }, projects: {}, account: [] };
    const [admin] = rootsOver(answering({ apiVersion: '2026-12-23', owner: true, access: nothing, ...says }));

    expect((await admin.me().access().resolve()).unwrap().allPermissionsApply).toBe(allPermissionsApply);
  });

  it('lets the owner do everything', async () => {
    const nothing = { everyProject: { role: 'none', permissions: [] }, projects: {}, account: [] };
    const [admin] = rootsOver(answering({ apiVersion: '2026-12-23', owner: true, access: nothing }));

    const mine = (await admin.me().access().resolve()).unwrap();

    expect([mine.can('invoice:pay'), mine.project('p-1').can('site:delete')]).toEqual([true, true]);
  });

  it.each([
    [400, 'me/invalid-name', 'Enter a first or a last name of at most 100 characters.'],
    [403, 'me/not-a-user', 'Only a signed-in person has personal settings.'],
    [404, 'me/not-registered', 'You are not registered in this account.'],
  ])('resolves the refusal %i %s to a WaldeMeError with its code and sentence', async (statusCode, code, sentence) => {
    const [admin] = rootsOver(failing({ statusCode, response: { payload: {}, metadata: { error: `${code}: ${sentence}` } } }));

    for (const result of [await admin.me().resolve(), await admin.me().setName({ firstName: '', lastName: '' }).resolve()]) {
      const error = result.isErr() ? result.error : null;
      expect(error).toBeInstanceOf(WaldeMeError);
      expect(error).toMatchObject({ code, message: sentence });
    }
  });

  it('keeps a failure it does not know, and says when the platform has no such route', async () => {
    const [newer] = rootsOver(vi.fn(async () => { throw new WaldeValidationError('me/of-tomorrow: Later.', { statusCode: 400, response: { payload: {}, metadata: { error: 'me/of-tomorrow: Later.' } } }); }));
    const unknown = await newer.me().resolve();
    expect(unknown.isErr() && unknown.error).toBeInstanceOf(WaldeValidationError);

    const [older] = rootsOver(failing({ statusCode: 403, response: { message: 'Missing Authentication Token' } }));
    const missing = await older.me().resolve();
    expect(missing.isErr() && missing.error).toBeInstanceOf(WaldeConfigurationError);
    expect(missing.isErr() && missing.error).toMatchObject({ message: ME_UNSUPPORTED_MESSAGE });
  });
});
