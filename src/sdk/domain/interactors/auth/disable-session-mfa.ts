import { type Result, err } from '@/std';
import type { WaldeError } from '@/sdk/domain/errors';
import type { IUserPoolIdentityProvider } from '@/sdk/domain/ports/out/user-pool-identity-provider';
import type { IUserPoolSessionRegistry } from '@/sdk/domain/ports/out/user-pool-session';

export interface DisableSessionMfaInput {
  readonly poolSelector: string | undefined;
}

export class DisableSessionMfa {
  constructor(
    private readonly sessionRegistry: IUserPoolSessionRegistry,
    private readonly identityProvider: IUserPoolIdentityProvider,
  ) {}

  async execute(input: DisableSessionMfaInput): Promise<Result<undefined, WaldeError>> {
    const session = this.sessionRegistry.sessionFor(input.poolSelector);
    const active = await session.requireAuthenticatedSession();
    if (active.isErr()) {
      return err(active.error);
    }

    return await this.identityProvider.setUserMfaPreference({
      pool: active.value.pool,
      accessToken: active.value.session.accessToken,
      enabled: false,
      preferred: false,
    });
  }
}
