import { describe, expect, it, vi } from 'vitest';

import type { Member } from '@/sdk/domain/entities/member';
import { WaldeConfigurationError, WaldeMemberError, WaldeValidationError } from '@/sdk/domain/errors';
import type { AdminHttpClient } from '@/sdk/infra/adapters/admin-http-client';
import { ApiClient } from '@/sdk/infra/adapters/api-client';
import { HttpMembersRepository, MEMBERS_UNSUPPORTED_MESSAGE } from '@/sdk/infra/adapters/repositories/http-members-repo';
import { WaldeAdminBrowser, type WaldeAdminBrowserConfig } from '@/sdk/infra/futures/walde-admin-browser';
import { WaldeAdmin } from '@/sdk/infra/futures/walde-admin-future';

/** The people of the account on both admin roots, down to the requests. */

const TOM: Member = {
  email: 'tom@bakery.studio', firstName: 'Tom', lastName: 'Baker', state: 'active', owner: false, revision: 4,
  access: {
    everyProject: { role: 'viewer', permissions: ['post:read', 'brief:read', 'case:read'] },
    projects: {
      'p-1': { role: 'custom', permissions: ['post:read', 'post:update', 'newer:read'] },
      'p-2': { role: 'editor', permissions: ['post:read', 'post:update', 'post:delete'] },
    },
    account: ['member:read', 'member:invite', 'usage:read'],
  },
};
const MARTA: Member = { ...TOM, email: 'marta@bakery.studio', firstName: 'Marta', owner: true, revision: 1 };
/** Tom's access as a request states it: a role by its name, a list by its permissions. */
const AS_IT_IS = {
  everyProject: { role: 'viewer' },
  projects: { 'p-1': { permissions: ['post:read', 'post:update', 'newer:read'] }, 'p-2': { role: 'editor' } },
  account: ['member:read', 'member:invite', 'usage:read'],
};
const OPERATIONS = '/v1/people/members/operations';

function rootsOver(request: ReturnType<typeof vi.fn>) {
  const http = Object.fromEntries((['get', 'post'] as const).map((method) => [method, (...args: unknown[]) => request(method, ...args)]));
  const config = { membersRepo: new HttpMembersRepository(new ApiClient(http as unknown as AdminHttpClient)) };
  return [new WaldeAdmin(config as unknown as ConstructorParameters<typeof WaldeAdmin>[0]), new WaldeAdminBrowser(config as unknown as WaldeAdminBrowserConfig)] as const;
}

/** A platform with Marta and Tom, which answers each change with a member of its own. */
function platform({ answer = { member: { ...TOM, revision: 5 } } }: { readonly answer?: unknown } = {}) {
  const posted: unknown[] = [];
  const request = vi.fn(async (method: string, path: string, body?: unknown) => {
    if (method === 'get') return { payload: { apiVersion: '2026-12-23', members: [MARTA, TOM] }, metadata: {} };
    expect(path).toBe(OPERATIONS);
    posted.push(body);
    return { payload: { apiVersion: '2026-12-23', ...(answer as object) }, metadata: {} };
  });
  const [admin, browser] = rootsOver(request);
  return { admin, browser, request, posted };
}

const failing = (details: object) => vi.fn(async () => { throw Object.assign(new Error('refused'), { details }); });
const refusing = (statusCode: number, error: string) => failing({ statusCode, response: { payload: {}, metadata: { error } } });

describe('admin.members()', () => {
  it.each(['admin', 'browser'] as const)('lists everybody of the account on the %s root', async (root) => {
    const world = platform();

    expect((await world[root].members().list().resolve()).unwrap()).toEqual([MARTA, TOM]);
    expect(world.request.mock.calls.map((call) => call.slice(0, 2))).toEqual([['get', '/v1/people/members']]);
  });

  it.each([true, false])('invites with the access as it was stated, and answers whether the person was invited before: %s', async (alreadyInvited) => {
    const world = platform({ answer: { member: TOM, alreadyInvited } });
    const access = { projects: { 'p-1': { role: 'viewer' as const } } };

    expect((await world.admin.members().invite({ email: TOM.email, access }).resolve()).unwrap()).toEqual({ ...TOM, alreadyInvited });
    expect(world.posted).toEqual([{ op: 'invite', data: { email: TOM.email, access } }]);
  });

  it('cannot be resolved itself', async () => {
    await expect(platform().admin.members().resolve()).rejects.toThrow('Call .list()');
  });
});

describe('admin.member({ email })', () => {
  it.each(['admin', 'browser'] as const)('reads the member on the %s root, whatever the capital letters of the address are', async (root) => {
    expect((await platform()[root].member({ email: ' Tom@Bakery.studio ' }).resolve()).unwrap()).toEqual(TOM);
  });

  it('says that nobody has an address, and writes nothing', async () => {
    const world = platform();
    const nobody = world.admin.member({ email: 'ann@bakery.studio' });

    for (const result of [await nobody.resolve(), await nobody.everyProject().setRole('viewer').resolve()]) {
      expect(result.isErr() && result.error).toBeInstanceOf(WaldeMemberError);
      expect(result.isErr() && result.error).toMatchObject({ reason: 'not-found', message: 'Nobody in this account has the email ann@bakery.studio.' });
    }
    expect(world.posted).toEqual([]);
  });

  const tomOf = (world: ReturnType<typeof platform>) => world.admin.member({ email: TOM.email });

  it.each([
    ['project().setRole()', (w) => tomOf(w).project({ id: 'p-1' }).setRole('admin'), { projects: { ...AS_IT_IS.projects, 'p-1': { role: 'admin' } } }],
    ['project().setRole() on a project without a line', (w) => tomOf(w).project({ id: 'p-3' }).setRole('none'), { projects: { ...AS_IT_IS.projects, 'p-3': { role: 'none' } } }],
    ['project().setPermissions()', (w) => tomOf(w).project({ id: 'p-2' }).setPermissions(['store:read']), { projects: { ...AS_IT_IS.projects, 'p-2': { permissions: ['store:read'] } } }],
    ['project().allow() on a list', (w) => tomOf(w).project({ id: 'p-1' }).allow(['file:read']), { projects: { ...AS_IT_IS.projects, 'p-1': { permissions: ['post:read', 'post:update', 'newer:read', 'file:read'] } } }],
    ['project().allow() on a role', (w) => tomOf(w).project({ id: 'p-2' }).allow(['file:read']), { projects: { ...AS_IT_IS.projects, 'p-2': { permissions: ['post:read', 'post:update', 'post:delete', 'file:read'] } } }],
    ['project().allow() on a project without a line', (w) => tomOf(w).project({ id: 'p-3' }).allow(['file:read']), { projects: { ...AS_IT_IS.projects, 'p-3': { permissions: ['post:read', 'brief:read', 'case:read', 'file:read'] } } }],
    ['project().deny() of what others need', (w) => tomOf(w).project({ id: 'p-1' }).deny(['post:read']), { projects: { ...AS_IT_IS.projects, 'p-1': { permissions: ['newer:read'] } } }],
    ['project().deny() on a project without a line', (w) => tomOf(w).project({ id: 'p-3' }).deny(['brief:read']), { projects: { ...AS_IT_IS.projects, 'p-3': { permissions: ['post:read', 'case:read'] } } }],
    ['project().unset()', (w) => tomOf(w).project({ id: 'p-1' }).unset(), { projects: { 'p-2': { role: 'editor' } } }],
    ['everyProject().setRole()', (w) => tomOf(w).everyProject().setRole('none'), { everyProject: { role: 'none' } }],
    ['everyProject().allow()', (w) => tomOf(w).everyProject().allow(['change:read']), { everyProject: { permissions: ['post:read', 'brief:read', 'case:read', 'change:read'] } }],
    ['everyProject().deny()', (w) => tomOf(w).everyProject().deny(['brief:read']), { everyProject: { permissions: ['post:read', 'case:read'] } }],
    ['account().allow()', (w) => tomOf(w).account().allow(['invoice:read']), { account: ['member:read', 'member:invite', 'usage:read', 'invoice:read'] }],
    ['account().deny() of what others need', (w) => tomOf(w).account().deny(['member:read']), { account: ['usage:read'] }],
    ['account().setPermissions()', (w) => tomOf(w).account().setPermissions([]), { account: [] }],
  ] as readonly (readonly [string, (world: ReturnType<typeof platform>) => { resolve(): Promise<unknown> }, object])[])('%s writes this change, leaves the rest, and answers the member', async (_name, operation, change) => {
    const world = platform();

    const result = await operation(world).resolve() as Awaited<ReturnType<ReturnType<typeof tomOf>['resolve']>>;

    expect(result.unwrap()).toEqual({ ...TOM, revision: 5 });
    expect(world.posted).toEqual([{ op: 'setAccess', data: { email: TOM.email, access: { ...AS_IT_IS, ...change }, revision: 4 } }]);
  });

  it('replaces the whole access with one request, on the revision that a form shows', async () => {
    const world = platform();
    const access = { everyProject: { role: 'none' as const }, projects: { 'p-1': { permissions: ['post:read'] } }, account: [] };

    expect((await tomOf(world).setAccess({ access, revision: 3 }).resolve()).unwrap()).toEqual({ ...TOM, revision: 5 });
    expect(world.request).toHaveBeenCalledTimes(1);
    expect(world.posted).toEqual([{ op: 'setAccess', data: { email: TOM.email, access, revision: 3 } }]);
  });

  it('sends the invitation again and removes the member with one request each', async () => {
    const world = platform();

    expect((await tomOf(world).resendInvite().resolve()).unwrap()).toEqual({ ...TOM, revision: 5 });
    expect((await tomOf(world).remove().resolve()).unwrap()).toBeUndefined();
    expect(world.posted).toEqual([{ op: 'resendInvite', data: { email: TOM.email } }, { op: 'remove', data: { email: TOM.email } }]);
  });

  it.each([
    [400, 'email-taken', 'This email already belongs to a Walde account.'],
    [403, 'exceeds-own-access', 'You cannot give domain:add on Bakery Demo, because you do not have it.'],
    [409, 'changed', "Somebody changed this member's access. Read it again."],
    [500, 'invite-not-sent', 'tom@bakery.studio is invited, but the email could not be sent. Send the invite again.'],
  ])('resolves the refusal %i member/%s to a WaldeMemberError with its reason and sentence', async (statusCode, reason, message) => {
    const [admin] = rootsOver(refusing(statusCode, `member/${reason}: ${message}`));

    const result = await admin.members().invite({ email: TOM.email, access: {} }).resolve();

    expect(result.isErr() && result.error).toBeInstanceOf(WaldeMemberError);
    expect(result.isErr() && result.error).toMatchObject({ reason, message });
  });

  it('keeps a failure it does not know, and says when the platform has no such route', async () => {
    const [newer] = rootsOver(vi.fn(async () => { throw new WaldeValidationError('member/of-tomorrow: Later.', { statusCode: 400, response: { payload: {}, metadata: { error: 'member/of-tomorrow: Later.' } } }); }));
    const unknown = await newer.members().list().resolve();
    expect(unknown.isErr() && unknown.error).toBeInstanceOf(WaldeValidationError);

    const [older] = rootsOver(failing({ statusCode: 403, response: { message: 'Missing Authentication Token' } }));
    const missing = await older.members().list().resolve();
    expect(missing.isErr() && missing.error).toBeInstanceOf(WaldeConfigurationError);
    expect(missing.isErr() && missing.error).toMatchObject({ message: MEMBERS_UNSUPPORTED_MESSAGE });
  });
});
