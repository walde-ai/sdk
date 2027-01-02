import { Future, Result, err, ok } from '@/std';
import { toWaldeError } from '@/sdk/domain/errors';
import type { WaldeError } from '@/sdk/domain/errors';

/** The end of a chain on WhatsApp: one operation, which runs each time it is resolved. Never mediated. */
export class CloudWhatsAppOperationFuture<T> extends Future<T, undefined> {
  constructor(private readonly run: () => Promise<T>) {
    super({ parent: undefined });
  }

  async resolve(): Promise<Result<T, WaldeError>> {
    try {
      return ok(await this.run());
    } catch (error) {
      return err(toWaldeError(error));
    }
  }
}
