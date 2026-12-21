import { Future, Result } from '@/std';

import type { AutoTopUp, AutoTopUpSettingsInput } from '@/sdk/domain/entities/auto-top-up';
import { WaldeUsageError, WaldeValidationError } from '@/sdk/domain/errors';
import type { AutoTopUpRepository } from '@/sdk/domain/ports/out/auto-top-up-repository';

import { BillingOperationFuture } from './billing-operation-future';

export interface AutoTopUpFutureParams {
  readonly autoTopUpRepo: AutoTopUpRepository;
}

function requireInteger(value: unknown, name: string): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) {
    throw new WaldeValidationError(`${name} must be an integer of zero or more.`, { [name]: value });
  }
  return value;
}

/** `autoTopUp().get()`: the settings, the minimum threshold, and the state (`GET /v1/billing/auto-top-up`). */
export class AutoTopUpGetFuture extends BillingOperationFuture<AutoTopUp> {
  constructor(params: AutoTopUpFutureParams) {
    super(() => params.autoTopUpRepo.get());
  }
}

/** `autoTopUp().set(input)`: saves the settings and answers the read after the write (`PUT /v1/billing/auto-top-up`). */
export class AutoTopUpSetFuture extends BillingOperationFuture<AutoTopUp> {
  constructor(params: AutoTopUpFutureParams & { input: AutoTopUpSettingsInput }) {
    if (typeof params.input?.enabled !== 'boolean') {
      throw new WaldeValidationError('enabled must be a boolean.', { enabled: params.input?.enabled });
    }
    const body: AutoTopUpSettingsInput = {
      enabled: params.input.enabled,
      thresholdMicroCredits: requireInteger(params.input.thresholdMicroCredits, 'thresholdMicroCredits'),
      amountCredits: requireInteger(params.input.amountCredits, 'amountCredits'),
      monthlyLimitEurcent: requireInteger(params.input.monthlyLimitEurcent, 'monthlyLimitEurcent'),
    };
    super(() => params.autoTopUpRepo.set(body));
  }
}

/**
 * `admin.billing().autoTopUp()` (spec issues/2026-12-19-stripe-billing,
 * spec-03): navigation to the auto top-up reads and writes. Never mediated,
 * because the state is live.
 */
export class AutoTopUpFuture extends Future<never, never> {
  constructor(private readonly params: AutoTopUpFutureParams) {
    super({ parent: undefined as never });
  }

  get(): AutoTopUpGetFuture {
    return new AutoTopUpGetFuture(this.params);
  }

  set(input: AutoTopUpSettingsInput): AutoTopUpSetFuture {
    return new AutoTopUpSetFuture({ ...this.params, input });
  }

  async resolve(): Promise<Result<never, string>> {
    throw new WaldeUsageError('AutoTopUpFuture is a navigation future and cannot be resolved directly. Call .get() or .set(input).');
  }
}
