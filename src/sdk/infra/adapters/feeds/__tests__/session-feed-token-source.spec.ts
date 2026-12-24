import { describe, expect, it, vi } from 'vitest';

import { err, none, ok, some } from '@/std';
import { IdTokenUserMapper } from '@/sdk/domain/entities/auth/walde-user';
import { WaldeConfigurationError, WaldeNetworkError } from '@/sdk/domain/errors';
import type { ResolveSessionTokens, ResolveSessionTokensInput } from '@/sdk/domain/interactors/auth/resolve-session-tokens';
import type { IUserPoolSessionRegistry } from '@/sdk/domain/ports/out/user-pool-session';
import { SessionFeedTokenSource } from '../session-feed-token-source';

type Answer = Awaited<ReturnType<ResolveSessionTokens['execute']>>;

function idTokenOf(sub: string): string {
  const encode = (value: unknown): string => Buffer.from(JSON.stringify(value)).toString('base64url');
  return `${encode({ alg: 'RS256' })}.${encode({ sub })}.sig`;
}

function signedIn(sub: string): Answer {
  return ok(some({ idToken: idTokenOf(sub), accessToken: 'access' }));
}

function sourceWhere(answers: Readonly<Record<string, Answer>>, mayHoldSession = true) {
  const execute = vi.fn(async ({ poolSelector }: ResolveSessionTokensInput) => answers[poolSelector ?? '']);
  const listeners = new Map<string | undefined, () => void>();
  const sessionRegistry = {
    sessionFor: (pool: string | undefined) => ({
      onChange: (listener: () => void) => {
        listeners.set(pool, listener);
        return () => listeners.delete(pool);
      },
    }),
  } as unknown as IUserPoolSessionRegistry;
  const source = new SessionFeedTokenSource({
    resolveSessionTokens: { execute } as unknown as ResolveSessionTokens,
    sessionRegistry,
    userMapper: new IdTokenUserMapper(),
    mayHoldSession: () => mayHoldSession,
  });
  return { source, execute, listeners };
}

describe('SessionFeedTokenSource', () => {
  const POOLS = ['customers', 'staff'];

  it('answers the user of the first pool with a session, and passes the age on', async () => {
    const { source, execute } = sourceWhere({ customers: ok(none()), staff: signedIn('user-9') });

    expect((await source.callerFor({ pools: POOLS, maxAgeMs: 300_000 })).unwrap()).toEqual({ userId: 'user-9', idToken: idTokenOf('user-9') });
    expect(execute.mock.calls).toEqual([[{ poolSelector: 'customers', maxAgeMs: 300_000 }], [{ poolSelector: 'staff', maxAgeMs: 300_000 }]]);
  });

  it('answers nobody without a session, and when the site publishes no such pool', async () => {
    const unpublished = err(new WaldeConfigurationError('User pool "customers" is not published by this site.'));
    const { source } = sourceWhere({ customers: unpublished, staff: ok(none()) });

    expect((await source.callerFor({ pools: POOLS, maxAgeMs: 0 })).unwrap()).toEqual({ userId: '', idToken: '' });
  });

  it('answers the error of a session it could not read when no other pool has one', async () => {
    const offline = new WaldeNetworkError('offline', new Error('offline'));

    expect((await sourceWhere({ customers: err(offline), staff: ok(none()) }).source.callerFor({ pools: POOLS, maxAgeMs: 0 })).unwrapErr()).toBe(offline);
    expect((await sourceWhere({ customers: err(offline), staff: signedIn('user-9') }).source.callerFor({ pools: POOLS, maxAgeMs: 0 })).unwrap().userId).toBe('user-9');
  });

  it('reads no session when none can exist', async () => {
    const { source, execute } = sourceWhere({ customers: signedIn('user-1') }, false);

    expect((await source.callerFor({ pools: POOLS, maxAgeMs: 0 })).unwrap().userId).toBe('');
    expect(execute).not.toHaveBeenCalled();
  });

  it('follows the session of one pool until it is told to stop', () => {
    const { source, listeners } = sourceWhere({});
    const changed = vi.fn();
    const stop = source.onChange('customers', changed);
    listeners.get('customers')?.();
    stop();

    expect(changed).toHaveBeenCalledTimes(1);
    expect(listeners.size).toBe(0);
  });
});
