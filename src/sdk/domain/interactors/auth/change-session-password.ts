import { type Result, err } from '@/std';
import { type WaldeError, WaldeUsageError } from '@/sdk/domain/errors';
import type { IUserPoolIdentityProvider } from '@/sdk/domain/ports/out/user-pool-identity-provider';
import type { IUserPoolSessionRegistry } from '@/sdk/domain/ports/out/user-pool-session';

export interface ChangeSessionPasswordInput {
  readonly poolSelector: string | undefined;
  readonly current: unknown;
  readonly next: unknown;
}

export class ChangeSessionPassword {
  constructor(
    private readonly sessionRegistry: IUserPoolSessionRegistry,
    private readonly identityProvider: IUserPoolIdentityProvider,
  ) {}

  async execute(input: ChangeSessionPasswordInput): Promise<Result<undefined, WaldeError>> {
    if (typeof input.current !== 'string' || input.current.length === 0) {
      return err(new WaldeUsageError('change() requires a non-empty current password.'));
    }
    if (typeof input.next !== 'string' || input.next.length === 0) {
      return err(new WaldeUsageError('change() requires a non-empty next password.'));
    }

    const session = this.sessionRegistry.sessionFor(input.poolSelector);
    const active = await session.requireAuthenticatedSession();
    if (active.isErr()) {
      return err(active.error);
    }

    return await this.identityProvider.changePassword({
      pool: active.value.pool,
      accessToken: active.value.session.accessToken,
      previousPassword: input.current,
      proposedPassword: input.next,
    });
  }
}
