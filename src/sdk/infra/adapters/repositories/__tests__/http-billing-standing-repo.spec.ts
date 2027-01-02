import { describe, expect, it, vi } from 'vitest';

import { HttpBillingStandingRepository } from '@/sdk/infra/adapters/repositories/http-billing-standing-repo';
import { ApiClient } from '@/sdk/infra/adapters/api-client';
import type { AdminHttpClient } from '@/sdk/infra/adapters/admin-http-client';
import { WaldeBillingError, WaldeValidationError } from '@/sdk/domain/errors';

/**
 * The HTTP billing standing repository (spec
 * issues/2026-12-19-stripe-billing, spec-04): the standing, the settlement,
 * and agent availability, the stamp dropped, the spec-04 refusals mapped
 * to `WaldeBillingError` (`due-changed` with the new due).
 */

const STANDING = {
  stage: 'paused',
  clockStartedAt: '2027-01-26T09:00:00.000Z',
  payBy: '2027-02-02T09:00:00.000Z',
  keepAccountBy: '2027-02-16T09:00:00.000Z',
  items: [{ kind: 'renewal', invoiceId: 'in_1', productName: 'Pro', periodStart: '2027-01-19T09:00:00.000Z', amountEurcent: 18450 }],
  totalEurcent: 20787,
  withdrawnUsageEurcent: 0,
};

function makeRepo(reply: unknown): { repo: HttpBillingStandingRepository; http: Record<'get' | 'post', ReturnType<typeof vi.fn>> } {
  const answer = (): ReturnType<typeof vi.fn> => vi.fn().mockResolvedValue({ payload: reply, metadata: {} });
  const http = { get: answer(), put: answer(), post: answer(), delete: answer() };
  return { repo: new HttpBillingStandingRepository(new ApiClient(http as unknown as AdminHttpClient)), http };
}

function refusing(statusCode: number, metadata: Record<string, unknown>): HttpBillingStandingRepository {
  const error = new WaldeValidationError('refused', { statusCode, response: { payload: {}, metadata } });
  const reject = vi.fn().mockRejectedValue(error);
  return new HttpBillingStandingRepository(new ApiClient({ get: reject, put: reject, post: reject, delete: reject } as unknown as AdminHttpClient));
}

describe('HttpBillingStandingRepository', () => {
  it('reads GET /v1/billing/standing without the stamp', async () => {
    const { repo, http } = makeRepo({ apiVersion: '2026-12-19', ...STANDING });
    expect(await repo.standing()).toEqual(STANDING);
    expect(http.get.mock.calls[0]?.[0]).toBe('/v1/billing/standing');
  });

  it('posts the preview and the pay ops on /v1/billing/settle', async () => {
    const { repo, http } = makeRepo({ apiVersion: '2026-12-19', outcome: 'paid', clientSecret: '', declineCode: '' });
    await repo.settlePreview();
    expect(await repo.settlePay({ dueEurcent: 20787 })).toEqual({ outcome: 'paid', clientSecret: '', declineCode: '' });
    expect(http.post.mock.calls.map((call) => call.slice(0, 2))).toEqual([
      ['/v1/billing/settle', { op: 'preview' }],
      ['/v1/billing/settle', { op: 'pay', dueEurcent: 20787 }],
    ]);
  });

  it('reads GET /v1/agents/availability', async () => {
    const { repo, http } = makeRepo({ apiVersion: '2026-12-19', availability: 'paused' });
    expect(await repo.agentAvailability()).toEqual({ availability: 'paused' });
    const { repo: withCalls } = makeRepo({ apiVersion: '2026-12-19', availability: 'available', voiceCalls: true });
    expect(await withCalls.agentAvailability()).toEqual({ availability: 'available', voiceCalls: true });
    expect(http.get.mock.calls[0]?.[0]).toBe('/v1/agents/availability');
  });

  it('maps due-changed with the new due', async () => {
    const error = await refusing(409, { error: 'billing/due-changed: The amount due changed. Check the new amount.', dueEurcent: 21000 })
      .settlePay({ dueEurcent: 20787 })
      .catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(WaldeBillingError);
    expect((error as WaldeBillingError).reason).toBe('due-changed');
    expect((error as WaldeBillingError).details).toMatchObject({ dueEurcent: 21000 });
  });

  it.each(['nothing-overdue', 'settle-in-progress', 'account-closing', 'card-required'])('maps %s', async (reason) => {
    const error = await refusing(409, { error: `billing/${reason}: refused` }).settlePreview().catch((caught: unknown) => caught);
    expect((error as WaldeBillingError).reason).toBe(reason);
  });
});
