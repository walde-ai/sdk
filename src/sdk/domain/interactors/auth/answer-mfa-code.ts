import { type Result, err } from '@/std';
import type { WaldeError } from '@/sdk/domain/errors';
import type { SiteOriginSource } from '@/sdk/domain/ports/out/site-origin-source';
import type { IUserPoolIdentityProvider } from '@/sdk/domain/ports/out/user-pool-identity-provider';
import type { IUserPoolSessionRegistry } from '@/sdk/domain/ports/out/user-pool-session';
import { validateRequiredCarrier } from './auth-input-validation';
import {
  type MfaCodeChallengeState,
  type SignInStepResult,
  completeAuthStep,
} from './challenge-continuation';

export interface AnswerMfaCodeInput {
  readonly challenge: MfaCodeChallengeState;
  readonly code: unknown;
}

export class AnswerMfaCode {
  constructor(
    private readonly identityProvider: IUserPoolIdentityProvider,
    private readonly sessionRegistry: IUserPoolSessionRegistry,
    private readonly siteOrigin: SiteOriginSource,
  ) {}

  async execute<P extends string>(
    input: AnswerMfaCodeInput,
  ): Promise<Result<SignInStepResult<P>, WaldeError>> {
    const codeResult = validateRequiredCarrier(input.code, 'code', 'confirm');
    if (codeResult.isErr()) {
      return err(codeResult.error);
    }

    const { challenge } = input;
    const response = await this.identityProvider.respondToMfaChallenge({
      pool: challenge.pool,
      session: challenge.session,
      username: challenge.userIdForSrp,
      code: codeResult.value,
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
