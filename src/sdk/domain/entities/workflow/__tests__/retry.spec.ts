import { describe, expect, it, vi } from 'vitest';

import { RETRY_BRAND, Retry, isRetry } from '../retry';

describe('Retry', () => {
  it('holds what it was given, frozen, for the push to check', () => {
    expect(Retry.none().policy).toEqual({ kind: 'none' });
    expect(Retry.exponential(3, '5s').policy).toEqual({ kind: 'exponential', retries: 3, firstDelay: '5s' });
    expect(Retry.exponential('three' as never, 5 as never).policy).toEqual({ kind: 'exponential', retries: 'three', firstDelay: 5 });
    for (const retry of [Retry.none(), Retry.exponential(3, '5s')]) {
      expect([Object.isFrozen(retry), Object.isFrozen(retry.policy), retry[RETRY_BRAND]]).toEqual([true, true, true]);
    }
  });

  it('is recognized when another copy of the SDK built it, and nothing else is', async () => {
    vi.resetModules();
    const other = await import('../retry');
    expect(other.Retry).not.toBe(Retry);
    expect(isRetry(other.Retry.exponential(1, '1s'))).toBe(true);
    for (const value of [undefined, null, 3, '5s', Retry, { policy: { kind: 'none' } }]) {
      expect(isRetry(value)).toBe(false);
    }
  });
});
