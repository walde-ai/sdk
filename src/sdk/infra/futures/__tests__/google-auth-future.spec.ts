import { describe, expect, it } from 'vitest';

import { ok } from '@/std';
import { WaldeUsageError } from '@/sdk/domain/errors';
import type { AuthDependencies } from '../auth-dependencies';
import { AuthFuture } from '../auth-future';

function fakeDeps(calls: unknown[]): AuthDependencies {
  return {
    startGoogleSignIn: {
      execute: async (input: unknown) => {
        calls.push(['start', input]);
        return ok(undefined);
      },
    },
    completeGoogleSignIn: {
      execute: async (input: unknown) => {
        calls.push(['complete', input]);
        return ok({ user: { id: 'u-1' }, redirect: '/account' });
      },
    },
  } as unknown as AuthDependencies;
}

describe('GoogleAuthFuture', () => {
  it('is reached from auth().google() and starts nothing before resolve()', async () => {
    const calls: unknown[] = [];
    const google = new AuthFuture<'members'>(fakeDeps(calls), 'members').google();

    const signIn = google.signIn({ redirect: '/account' });
    const complete = google.completeSignIn();
    expect(calls).toEqual([]);

    expect((await signIn.resolve()).isOk()).toBe(true);
    const completed = await complete.resolve();
    expect(completed.isOk() && completed.value.redirect).toBe('/account');
    expect(calls).toEqual([
      ['start', { poolSelector: 'members', redirect: '/account' }],
      ['complete', { poolSelector: 'members' }],
    ]);
  });

  it('passes the default pool selector and no redirect', async () => {
    const calls: unknown[] = [];
    await new AuthFuture(fakeDeps(calls), undefined).google().signIn().resolve();
    expect(calls).toEqual([['start', { poolSelector: undefined, redirect: undefined }]]);
  });

  it('refuses to resolve the navigation future itself', async () => {
    const result = await new AuthFuture(fakeDeps([]), 'members').google().resolve();
    expect(result.isErr() && result.error).toBeInstanceOf(WaldeUsageError);
  });
});

describe('GoogleAuthFuture.available', () => {
  it('answers whether the pool manifest entry carries a Google federation entry', async () => {
    const pools = {
      members: { name: 'members', federation: [{ provider: 'google' }] },
      staff: { name: 'staff', federation: [] },
      legacy: { name: 'legacy' },
    } as Record<string, unknown>;
    const deps = {
      manifestReader: {
        resolvePool: async (name: string) => ok(pools[name]),
      },
    } as unknown as AuthDependencies;
    const answer = async (pool: string) => {
      const result = await new AuthFuture(deps, pool).google().available().resolve();
      return result.isOk() ? result.value : null;
    };
    expect(await answer('members')).toBe(true);
    expect(await answer('staff')).toBe(false);
    expect(await answer('legacy')).toBe(false);
  });
});
