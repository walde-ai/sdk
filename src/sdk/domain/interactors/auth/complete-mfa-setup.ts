import { type Result, err } from '@/std';
import type { WaldeError } from '@/sdk/domain/errors';
import type { SiteOriginSource } from '@/sdk/domain/ports/out/site-origin-source';
import type { IUserPoolIdentityProvider } from '@/sdk/domain/ports/out/user-pool-identity-provider';
import type { IUserPoolSessionRegistry } from '@/sdk/domain/ports/out/user-pool-session';
import { validateRequiredCarrier } from './auth-input-validation';
import {
  type MfaSetupChallengeState,
  type SignInStepResult,
  completeAuthStep,
} from './challenge-continuation';

export interface CompleteMfaSetupInput {
  readonly challenge: MfaSetupChallengeState;
  readonly code: unknown;
}

export class CompleteMfaSetup {
  constructor(
    private readonly identityProvider: IUserPoolIdentityProvider,
    private readonly sessionRegistry: IUserPoolSessionRegistry,
    private readonly siteOrigin: SiteOriginSource,
  ) {}

  async execute<P extends string>(
    input: CompleteMfaSetupInput,
  ): Promise<Result<SignInStepResult<P>, WaldeError>> {
    const codeResult = validateRequiredCarrier(input.code, 'code', 'verify');
    if (codeResult.isErr()) {
      return err(codeResult.error);
    }

    const { challenge } = input;
    const verified = await this.identityProvider.verifySoftwareToken({
      pool: challenge.pool,
      userCode: codeResult.value,
      auth: { kind: 'session', session: challenge.session },
    });
    if (verified.isErr()) {
      return err(verified.error);
    }

    const nextSession = verified.value.session ?? challenge.session;
    const response = await this.identityProvider.respondToMfaSetup({
      pool: challenge.pool,
      session: nextSession,
      username: challenge.userIdForSrp,
    });
    if (response.isErr()) {
      return err(response.error);
    }

    const session = this.sessionRegistry.sessionFor(challenge.poolSelector);
    return await completeAuthStep<P>({
      poolSelector: challenge.poolSelector,
      pool: challenge.pool,
      userIdForSrp: challenge.userIdForSrp,
      step: response.value,
      session,
      identityProvider: this.identityProvider,
      siteOrigin: this.siteOrigin,
    });
  }
}
