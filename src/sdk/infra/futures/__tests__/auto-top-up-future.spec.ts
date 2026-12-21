import { describe, expect, it, vi } from 'vitest';

import type { AutoTopUp } from '@/sdk/domain/entities/auto-top-up';
import type { AutoTopUpRepository } from '@/sdk/domain/ports/out/auto-top-up-repository';
import { WaldeBillingError, WaldeUsageError, WaldeValidationError } from '@/sdk/domain/errors';
import { BillingFuture } from '@/sdk/infra/futures/billing-future';
import { WaldeAdmin } from '@/sdk/infra/futures/walde-admin-future';
import { WaldeAdminBrowser, type WaldeAdminBrowserConfig } from '@/sdk/infra/futures/walde-admin-browser';

/**
 * `admin.billing().autoTopUp()` (spec issues/2026-12-19-stripe-billing,
 * spec-03): navigation refuses `resolve()`, `get()` and `set(input)` call
 * the repository and answer `Result`, `set` checks its input when built,
 * and both admin roots expose the chain.
 */

const READ: AutoTopUp = {
  settings: { thresholdMicroCredits: 1000000, amountCredits: 5, monthlyLimitEurcent: 61500 },
  minimumThresholdMicroCredits: 1000000,
  state: { status: 'on' },
};

function makeRepo(overrides: Partial<AutoTopUpRepository> = {}): AutoTopUpRepository {
  return { get: vi.fn(async () => READ), set: vi.fn(async () => READ), ...overrides };
}

function autoTopUps(repo: AutoTopUpRepository) {
  return [
    new BillingFuture({ billingRepo: {} as never, autoTopUpRepo: repo, billingStandingRepo: {} as never }).autoTopUp(),
    new WaldeAdmin({ autoTopUpRepo: repo } as unknown as ConstructorParameters<typeof WaldeAdmin>[0]).billing().autoTopUp(),
    new WaldeAdminBrowser({ autoTopUpRepo: repo } as unknown as WaldeAdminBrowserConfig).billing().autoTopUp(),
  ];
}

describe('admin.billing().autoTopUp()', () => {
  it('refuses direct resolution', async () => {
    await expect(autoTopUps(makeRepo())[0]!.resolve()).rejects.toBeInstanceOf(WaldeUsageError);
  });

  it('reads and writes through the repository on every root', async () => {
    for (const future of autoTopUps(makeRepo())) {
      expect((await future.get().resolve()).unwrap()).toEqual(READ);
      const input = { enabled: true, thresholdMicroCredits: 2000000, amountCredits: 5, monthlyLimitEurcent: 123000 };
      expect((await future.set(input).resolve()).unwrap()).toEqual(READ);
    }
  });

  it('resolves a refusal to err(WaldeBillingError)', async () => {
    const refused = new WaldeBillingError('auto-top-up-threshold', 'the threshold must be at least 1000000 micro-credits');
    const [future] = autoTopUps(makeRepo({ set: vi.fn(async () => { throw refused; }) }));
    const result = await future!.set({ enabled: true, thresholdMicroCredits: 1, amountCredits: 5, monthlyLimitEurcent: 61500 }).resolve();
    expect(result.isErr()).toBe(true);
    expect(result.unwrapErr()).toBe(refused);
  });

  it('checks the input when the chain is built', () => {
    const [future] = autoTopUps(makeRepo());
    expect(() => future!.set({ enabled: 'yes', thresholdMicroCredits: 1, amountCredits: 5, monthlyLimitEurcent: 0 } as never)).toThrow(WaldeValidationError);
    expect(() => future!.set({ enabled: true, thresholdMicroCredits: 1.5, amountCredits: 5, monthlyLimitEurcent: 0 })).toThrow(WaldeValidationError);
  });
});
