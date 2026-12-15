import { type Result, err } from '@/std';
import { WaldeAuthFlowError, type WaldeError } from '@/sdk/domain/errors';
import type { SiteOriginSource } from '@/sdk/domain/ports/out/site-origin-source';
import type { IUserPoolIdentityProvider } from '@/sdk/domain/ports/out/user-pool-identity-provider';
import type { IUserPoolSessionRegistry } from '@/sdk/domain/ports/out/user-pool-session';
import { validateRequiredCarrier } from './auth-input-validation';
import {
  type NewPasswordChallengeState,
  type SignInStepResult,
  completeAuthStep,
} from './challenge-continuation';

export interface AnswerNewPasswordInput {
  readonly challenge: NewPasswordChallengeState;
  readonly newPassword: unknown;
}

export class AnswerNewPassword {
  constructor(
    private readonly identityProvider: IUserPoolIdentityProvider,
    private readonly sessionRegistry: IUserPoolSessionRegistry,
    private readonly siteOrigin: SiteOriginSource,
  ) {}

  async execute<P extends string>(
    input: AnswerNewPasswordInput,
  ): Promise<Result<SignInStepResult<P>, WaldeError>> {
    const passwordResult = validateRequiredCarrier(input.newPassword, 'password', 'set');
    if (passwordResult.isErr()) {
      return err(passwordResult.error);
    }

    const { challenge } = input;
    if (challenge.requiredAttributes.length > 0) {
      return err(
        new WaldeAuthFlowError(
          'invalid-parameter',
          `Sign-in requires additional attributes that cannot be provided from the browser: ${challenge.requiredAttributes.join(', ')}.`,
          { requiredAttributes: [...challenge.requiredAttributes] },
        ),
      );
    }

    const response = await this.identityProvider.respondToNewPassword({
      pool: challenge.pool,
      session: challenge.session,
      username: challenge.userIdForSrp,
      newPassword: passwordResult.value,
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
