import { type Result, err, ok } from '@/std';
import type { WaldeError } from '@/sdk/domain/errors';
import { buildTotpProvisioningUri } from '@/sdk/domain/entities/auth/sign-in-outcome';
import type { UserPoolConfig } from '@/sdk/domain/entities/auth/user-pool-config';
import type { WaldeUser } from '@/sdk/domain/entities/auth/walde-user';
import type { SiteOriginSource } from '@/sdk/domain/ports/out/site-origin-source';
import type {
  AuthStepResponse,
  IUserPoolIdentityProvider,
} from '@/sdk/domain/ports/out/user-pool-identity-provider';
import type { IUserPoolSession } from '@/sdk/domain/ports/out/user-pool-session';

export interface NewPasswordChallengeState {
  readonly poolSelector: string | undefined;
  readonly pool: UserPoolConfig;
  readonly session: string;
  readonly userIdForSrp: string;
  readonly requiredAttributes: readonly string[];
}

export interface MfaCodeChallengeState {
  readonly poolSelector: string | undefined;
  readonly pool: UserPoolConfig;
  readonly session: string;
  readonly userIdForSrp: string;
}

export interface MfaSetupChallengeState {
  readonly poolSelector: string | undefined;
  readonly pool: UserPoolConfig;
  readonly session: string;
  readonly userIdForSrp: string;
}

/**
 * Plain domain outcome returned by `SignInUser`, `AnswerNewPassword`,
 * `AnswerMfaCode`, and `CompleteMfaSetup`. The future layer turns this into a
 * `WaldeSignInOutcome` with bound carrier functions while keeping challenge
 * session strings private.
 */
export type SignInStepResult<P extends string> =
  | { readonly status: 'signed-in'; readonly user: WaldeUser<P> }
  | { readonly status: 'new-password-required'; readonly challenge: NewPasswordChallengeState }
  | { readonly status: 'mfa-required'; readonly challenge: MfaCodeChallengeState }
  | {
      readonly status: 'mfa-setup-required';
      readonly secret: string;
      readonly uri: string;
      readonly challenge: MfaSetupChallengeState;
    };

/**
 * Single continuation shared by `SignInUser` and every challenge answer
 * interactor: either persists tokens + notifies listeners + builds `WaldeUser`,
 * or advances into the next challenge (calling `associateSoftwareToken` when
 * `mfa-setup-required` arrives).
 */
export async function completeAuthStep<P extends string>(params: {
  readonly poolSelector: string | undefined;
  readonly pool: UserPoolConfig;
  readonly userIdForSrp: string;
  readonly step: AuthStepResponse;
  readonly session: IUserPoolSession;
  readonly identityProvider: IUserPoolIdentityProvider;
  readonly siteOrigin: SiteOriginSource;
}): Promise<Result<SignInStepResult<P>, WaldeError>> {
  const { poolSelector, pool, userIdForSrp, step, session, identityProvider, siteOrigin } = params;

  switch (step.kind) {
    case 'authenticated': {
      const saved = session.saveAuthenticatedTokens<P>({
        pool,
        tokens: step.tokens,
      });
      if (saved.isErr()) {
        return err(saved.error);
      }
      return ok({
        status: 'signed-in',
        user: saved.value,
      });
    }
    case 'new-password-required':
      return ok({
        status: 'new-password-required',
        challenge: {
          poolSelector,
          pool,
          session: step.session,
          userIdForSrp,
          requiredAttributes: step.requiredAttributes,
        },
      });
    case 'mfa-required':
      return ok({
        status: 'mfa-required',
        challenge: {
          poolSelector,
          pool,
          session: step.session,
          userIdForSrp,
        },
      });
    case 'mfa-setup-required': {
      const associated = await identityProvider.associateSoftwareToken({
        pool,
        auth: { kind: 'session', session: step.session },
      });
      if (associated.isErr()) {
        return err(associated.error);
      }
      const originResult = await siteOrigin.origin();
      if (originResult.isErr()) {
        return err(originResult.error);
      }
      const secret = associated.value.secretCode;
      const uri = buildTotpProvisioningUri({
        siteOrigin: originResult.value,
        identifier: userIdForSrp,
        secret,
      });
      return ok({
        status: 'mfa-setup-required',
        secret,
        uri,
        challenge: {
          poolSelector,
          pool,
          session: associated.value.session ?? step.session,
          userIdForSrp,
        },
      });
    }
    default: {
      const exhaustive: never = step;
      throw new Error(`Unhandled auth step: ${String(exhaustive)}`);
    }
  }
}
