import { type Result, err } from '@/std';
import { type WaldeError, toWaldeError } from '@/sdk/domain/errors';
import { CognitoSrpClient } from '@/sdk/domain/entities/auth/srp-client';
import { CognitoSrpGroup } from '@/sdk/domain/entities/auth/srp-group';
import type { IClock } from '@/sdk/domain/ports/out/clock';
import type { SiteOriginSource } from '@/sdk/domain/ports/out/site-origin-source';
import type { IUserPoolIdentityProvider } from '@/sdk/domain/ports/out/user-pool-identity-provider';
import type { IUserPoolSessionRegistry } from '@/sdk/domain/ports/out/user-pool-session';
import {
  validateRequiredCarrier,
  validateUserEmailIdentity,
} from './auth-input-validation';
import { type SignInStepResult, completeAuthStep } from './challenge-continuation';

export interface SignInUserInput {
  readonly poolSelector: string | undefined;
  readonly identity: unknown;
  readonly password: unknown;
}

export class SignInUser {
  constructor(
    private readonly identityProvider: IUserPoolIdentityProvider,
    private readonly srpClient: CognitoSrpClient,
    private readonly sessionRegistry: IUserPoolSessionRegistry,
    private readonly siteOrigin: SiteOriginSource,
    private readonly clock: IClock,
  ) {}

  async execute<P extends string>(
    input: SignInUserInput,
  ): Promise<Result<SignInStepResult<P>, WaldeError>> {
    const emailResult = validateUserEmailIdentity(input.identity);
    if (emailResult.isErr()) {
      return err(emailResult.error);
    }
    const passwordResult = validateRequiredCarrier(input.password, 'password', 'signIn');
    if (passwordResult.isErr()) {
      return err(passwordResult.error);
    }

    const session = this.sessionRegistry.sessionFor(input.poolSelector);
    const poolResult = await session.resolvePoolConfig();
    if (poolResult.isErr()) {
      return err(poolResult.error);
    }
    const pool = poolResult.value;

    let ephemeral;
    try {
      ephemeral = this.srpClient.startSession();
    } catch (error) {
      return err(toWaldeError(error));
    }

    const challengeResult = await this.identityProvider.initiateSrpAuth({
      pool,
      username: emailResult.value,
      srpA: ephemeral.srpAHex,
    });
    if (challengeResult.isErr()) {
      return err(challengeResult.error);
    }
    const challenge = challengeResult.value;

    let claim;
    try {
      const timestamp = CognitoSrpGroup.formatTimestamp(new Date(this.clock.nowMs()));
      claim = await this.srpClient.computePasswordClaim({
        userPoolId: pool.userPoolId,
        userIdForSrp: challenge.userIdForSrp,
        password: passwordResult.value,
        ephemeral,
        srpBHex: challenge.srpBHex,
        saltHex: challenge.saltHex,
        secretBlockBase64: challenge.secretBlockBase64,
        timestamp,
      });
    } catch (error) {
      return err(toWaldeError(error));
    }

    const verifyResult = await this.identityProvider.respondToPasswordVerifier({
      pool,
      username: challenge.userIdForSrp,
      secretBlock: challenge.secretBlockBase64,
      signature: claim.signature,
      timestamp: claim.timestamp,
    });
    if (verifyResult.isErr()) {
      return err(verifyResult.error);
    }

    return await completeAuthStep<P>({
      poolSelector: input.poolSelector,
      pool,
      userIdForSrp: challenge.userIdForSrp,
      step: verifyResult.value,
      session,
      identityProvider: this.identityProvider,
      siteOrigin: this.siteOrigin,
    });
  }
}
