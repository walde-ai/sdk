import { Future, Result, err, ok } from '@/std';

import { WaldeError } from '@/sdk/domain/errors';
import { toWaldeError } from '@/sdk/domain/errors/to-walde-error';

/**
 * A billing leaf: one repository call, run by `resolve()`. A refusal
 * resolves to `err(WaldeBillingError)`, a platform without the routes to
 * `err(WaldeConfigurationError)`, and anything else to its `WaldeError`.
 */
export class BillingOperationFuture<T> extends Future<T, never> {
  constructor(private readonly run: () => Promise<T>) {
    super({ parent: undefined as never });
  }

  async resolve(): Promise<Result<T, WaldeError>> {
    try {
      return ok(await this.run());
    } catch (error) {
      return err(toWaldeError(error));
    }
  }
}
