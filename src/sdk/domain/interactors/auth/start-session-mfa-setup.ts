import { type Result, err, ok } from '@/std';
import { type WaldeError, toWaldeError } from '@/sdk/domain/errors';
import { buildTotpProvisioningUri } from '@/sdk/domain/entities/auth/sign-in-outcome';
import { IdTokenUserMapper } from '@/sdk/domain/entities/auth/walde-user';
import type { SiteOriginSource } from '@/sdk/domain/ports/out/site-origin-source';
import type { IUserPoolIdentityProvider } from '@/sdk/domain/ports/out/user-pool-identity-provider';
import type { IUserPoolSessionRegistry } from '@/sdk/domain/ports/out/user-pool-session';

export interface StartSessionMfaSetupInput {
  readonly poolSelector: string | undefined;
}

export interface SessionMfaSetupResult {
  readonly secret: string;
  readonly uri: string;
}

export class StartSessionMfaSetup {
  constructor(
    private readonly sessionRegistry: IUserPoolSessionRegistry,
    private readonly identityProvider: IUserPoolIdentityProvider,
    private readonly siteOrigin: SiteOriginSource,
    private readonly userMapper: IdTokenUserMapper,
  ) {}

  async execute(
    input: StartSessionMfaSetupInput,
  ): Promise<Result<SessionMfaSetupResult, WaldeError>> {
    const session = this.sessionRegistry.sessionFor(input.poolSelector);
    const active = await session.requireAuthenticatedSession();
    if (active.isErr()) {
      return err(active.error);
    }

    const associated = await this.identityProvider.associateSoftwareToken({
      pool: active.value.pool,
      auth: { kind: 'access-token', accessToken: active.value.session.accessToken },
    });
    if (associated.isErr()) {
      return err(associated.error);
    }

    let email: string;
    try {
      const user = this.userMapper.fromIdToken({
        idToken: active.value.session.idToken,
        pool: active.value.pool,
      });
      email = user.email;
    } catch (error) {
      return err(toWaldeError(error));
    }

    const originResult = await this.siteOrigin.origin();
    if (originResult.isErr()) {
      return err(originResult.error);
    }

    const secret = associated.value.secretCode;
    const uri = buildTotpProvisioningUri({
      siteOrigin: originResult.value,
      identifier: email,
      secret,
    });
    return ok({ secret, uri });
  }
}
