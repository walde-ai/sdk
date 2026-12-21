import { describe, expect, it, vi } from 'vitest';

import { HttpAutoTopUpRepository } from '@/sdk/infra/adapters/repositories/http-auto-top-up-repo';
import { ApiClient } from '@/sdk/infra/adapters/api-client';
import type { AdminHttpClient } from '@/sdk/infra/adapters/admin-http-client';
import { WaldeBillingError, WaldeValidationError } from '@/sdk/domain/errors';

/**
 * The HTTP auto top-up repository (spec issues/2026-12-19-stripe-billing,
 * spec-03): `GET` and `PUT /v1/billing/auto-top-up`, the stamp dropped,
 * the four `auto-top-up-*` refusals and `card-required` mapped to
 * `WaldeBillingError` with the bounds the refusal carries.
 */

const READ = {
  settings: { thresholdMicroCredits: 1000000, amountCredits: 5, monthlyLimitEurcent: 61500 },
  minimumThresholdMicroCredits: 1000000,
  state: { status: 'capped', pausedUntil: '2027-02-01T00:00:00.000Z' },
};

function makeRepo(reply: unknown): { repo: HttpAutoTopUpRepository; http: Record<'get' | 'put', ReturnType<typeof vi.fn>> } {
  const answer = (): ReturnType<typeof vi.fn> => vi.fn().mockResolvedValue({ payload: reply, metadata: {} });
  const http = { get: answer(), put: answer(), post: answer(), delete: answer() };
  return { repo: new HttpAutoTopUpRepository(new ApiClient(http as unknown as AdminHttpClient)), http };
}

function refusing(statusCode: number, metadata: Record<string, unknown>): HttpAutoTopUpRepository {
  const error = new WaldeValidationError('refused', { statusCode, response: { payload: {}, metadata } });
  const reject = vi.fn().mockRejectedValue(error);
  return new HttpAutoTopUpRepository(new ApiClient({ get: reject, put: reject, post: reject, delete: reject } as unknown as AdminHttpClient));
}

describe('HttpAutoTopUpRepository', () => {
  it('reads GET /v1/billing/auto-top-up without the stamp', async () => {
    const { repo, http } = makeRepo({ apiVersion: '2026-12-19', ...READ });
    expect(await repo.get()).toEqual(READ);
    expect(http.get.mock.calls[0]?.[0]).toBe('/v1/billing/auto-top-up');
  });

  it('writes PUT /v1/billing/auto-top-up with the four fields and answers the read', async () => {
    const { repo, http } = makeRepo({ apiVersion: '2026-12-19', ...READ });
    const input = { enabled: true, thresholdMicroCredits: 2000000, amountCredits: 5, monthlyLimitEurcent: 123000 };
    expect(await repo.set(input)).toEqual(READ);
    expect(http.put.mock.calls[0]?.slice(0, 2)).toEqual(['/v1/billing/auto-top-up', input]);
  });

  it('maps the limit refusal with its bounds', async () => {
    const error = await refusing(400, {
      error: 'billing/auto-top-up-limit: the monthly limit must cover one top-up of 30750 eurcent',
      minimumEurcent: 30750,
      maximumEurcent: 1000000,
    }).set({ enabled: true, thresholdMicroCredits: 1000000, amountCredits: 5, monthlyLimitEurcent: 100 }).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(WaldeBillingError);
    const billing = error as WaldeBillingError;
    expect(billing.reason).toBe('auto-top-up-limit');
    expect(billing.message).toBe('the monthly limit must cover one top-up of 30750 eurcent');
    expect(billing.details).toMatchObject({ minimumEurcent: 30750, maximumEurcent: 1000000 });
  });

  it.each([
    ['billing/auto-top-up-invalid: amountCredits must be an integer', 'auto-top-up-invalid'],
    ['billing/auto-top-up-threshold: the threshold must be at least 1000000 micro-credits', 'auto-top-up-threshold'],
    ['billing/auto-top-up-amount: buy 1 to 100 credits', 'auto-top-up-amount'],
    ['billing/card-required: Add a card first.', 'card-required'],
  ])('maps %s', async (text, reason) => {
    const error = await refusing(text.startsWith('billing/card') ? 409 : 400, { error: text, minimumThresholdMicroCredits: 1000000 }).get().catch((caught: unknown) => caught);
    expect((error as WaldeBillingError).reason).toBe(reason);
  });
});
