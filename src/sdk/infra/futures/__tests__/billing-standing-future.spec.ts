import { describe, expect, it, vi } from 'vitest';

import type { BillingStandingRepository } from '@/sdk/domain/ports/out/billing-standing-repository';
import { WaldeBillingError, WaldeUsageError, WaldeValidationError } from '@/sdk/domain/errors';
import { BillingFuture } from '@/sdk/infra/futures/billing-future';
import { WaldeAdmin } from '@/sdk/infra/futures/walde-admin-future';
import { WaldeAdminBrowser, type WaldeAdminBrowserConfig } from '@/sdk/infra/futures/walde-admin-browser';

/**
 * `admin.billing().standing()`, `admin.billing().settle()`, and
 * `admin.agentAvailability()` (spec issues/2026-12-19-stripe-billing,
 * spec-04) on both admin roots.
 */

const STANDING = { stage: 'current', clockStartedAt: '', payBy: '', keepAccountBy: '', items: [], totalEurcent: 0, withdrawnUsageEurcent: 0 } as const;
const PREVIEW = {
  kind: 'restart',
  productName: 'Pro',
  periodStart: '2027-02-02T10:14:00.000Z',
  periodEnd: '2027-03-02T10:14:00.000Z',
  lines: [{ kind: 'plan', netEurcent: 15000 }, { kind: 'usage', netEurcent: 1900 }],
  tax: { treatment: 'standard', ratePercent: '23', eurcent: 3887 },
  dueEurcent: 20787,
} as const;

function makeRepo(overrides: Partial<BillingStandingRepository> = {}): BillingStandingRepository {
  return {
    standing: vi.fn(async () => STANDING),
    settlePreview: vi.fn(async () => PREVIEW),
    settlePay: vi.fn(async () => ({ outcome: 'paid' as const, clientSecret: '', declineCode: '' })),
    agentAvailability: vi.fn(async () => ({ availability: 'paused' as const })),
    ...overrides,
  };
}

function roots(repo: BillingStandingRepository) {
  return [
    new WaldeAdmin({ billingStandingRepo: repo } as unknown as ConstructorParameters<typeof WaldeAdmin>[0]),
    new WaldeAdminBrowser({ billingStandingRepo: repo } as unknown as WaldeAdminBrowserConfig),
  ];
}

describe('admin.billing().standing() and settle(), admin.agentAvailability()', () => {
  it('reads and settles through the repository on every root', async () => {
    const repo = makeRepo();
    for (const root of roots(repo)) {
      expect((await root.billing().standing().resolve()).unwrap()).toEqual(STANDING);
      expect((await root.billing().settle().preview().resolve()).unwrap()).toEqual(PREVIEW);
      expect((await root.billing().settle().pay({ dueEurcent: 20787 }).resolve()).unwrap().outcome).toBe('paid');
      expect((await root.agentAvailability().resolve()).unwrap()).toEqual({ availability: 'paused' });
    }
    expect(repo.settlePay).toHaveBeenCalledWith({ dueEurcent: 20787 });
  });

  it('resolves a refusal to err(WaldeBillingError)', async () => {
    const refused = new WaldeBillingError('nothing-overdue', 'Nothing is overdue.');
    const [root] = roots(makeRepo({ settlePreview: vi.fn(async () => { throw refused; }) }));
    const result = await root!.billing().settle().preview().resolve();
    expect(result.unwrapErr()).toBe(refused);
  });

  it('settle() refuses direct resolution; pay checks the due when built', async () => {
    const billing = new BillingFuture({ billingRepo: {} as never, autoTopUpRepo: {} as never, billingStandingRepo: makeRepo() });
    await expect(billing.settle().resolve()).rejects.toBeInstanceOf(WaldeUsageError);
    expect(() => billing.settle().pay({ dueEurcent: 0 })).toThrow(WaldeValidationError);
    expect(() => billing.settle().pay({ dueEurcent: 1.5 })).toThrow(WaldeValidationError);
  });
});
