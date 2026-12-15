import { type Result, err } from '@/std';
import type { WaldeError } from '@/sdk/domain/errors';
import type { IUserPoolIdentityProvider } from '@/sdk/domain/ports/out/user-pool-identity-provider';
import type { IUserPoolSessionRegistry } from '@/sdk/domain/ports/out/user-pool-session';
import { validateRequiredCarrier } from './auth-input-validation';

export interface EnableSessionMfaInput {
  readonly poolSelector: string | undefined;
  readonly code: unknown;
}

export class EnableSessionMfa {
  constructor(
    private readonly sessionRegistry: IUserPoolSessionRegistry,
    private readonly identityProvider: IUserPoolIdentityProvider,
  ) {}

  async execute(input: EnableSessionMfaInput): Promise<Result<undefined, WaldeError>> {
    const codeResult = validateRequiredCarrier(input.code, 'code', 'enable');
    if (codeResult.isErr()) {
      return err(codeResult.error);
    }

    const session = this.sessionRegistry.sessionFor(input.poolSelector);
    const active = await session.requireAuthenticatedSession();
    if (active.isErr()) {
      return err(active.error);
    }

    const verified = await this.identityProvider.verifySoftwareToken({
      pool: active.value.pool,
      userCode: codeResult.value,
      auth: { kind: 'access-token', accessToken: active.value.session.accessToken },
    });
    if (verified.isErr()) {
      return err(verified.error);
    }

    return await this.identityProvider.setUserMfaPreference({
      pool: active.value.pool,
      accessToken: active.value.session.accessToken,
      enabled: true,
      preferred: true,
    });
  }
}
