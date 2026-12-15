import { Future, type Result, err, ok } from '@/std';
import type { WaldeError } from '@/sdk/domain/errors';
import type {
  AuthResolvableFuture,
  MfaCodeChallengeFuture,
  MfaSetupCodeChallengeFuture,
  NewPasswordChallengeFuture,
  WaldeSignInOutcome,
} from '@/sdk/domain/entities/auth/sign-in-outcome';
import type { SignInStepResult } from '@/sdk/domain/interactors/auth/challenge-continuation';
import type { AuthDependencies } from './auth-dependencies';

/**
 * Lazy terminal future executing an auth interactor only when `.resolve()` is
 * called.
 */
export class AuthTerminalFuture<T> extends Future<T, never> implements AuthResolvableFuture<T> {
  constructor(private readonly run: () => Promise<Result<T, WaldeError>>) {
    super({ parent: undefined as never });
  }

  async resolve(): Promise<Result<T, WaldeError>> {
    return await this.run();
  }
}

/**
 * Binds a plain domain `SignInStepResult` into the public `WaldeSignInOutcome`
 * discriminated union, keeping the Cognito challenge `Session` and
 * `USER_ID_FOR_SRP` strictly inside private closures.
 */
export function bindSignInOutcome<P extends string>(
  step: SignInStepResult<P>,
  deps: AuthDependencies,
): WaldeSignInOutcome<P> {
  switch (step.status) {
    case 'signed-in':
      return Object.freeze({
        status: 'signed-in' as const,
        user: step.user,
      });

    case 'new-password-required': {
      const challenge = step.challenge;
      return Object.freeze({
        status: 'new-password-required' as const,
        password(next: string): NewPasswordChallengeFuture<P> {
          return Object.freeze({
            set(): AuthTerminalFuture<WaldeSignInOutcome<P>> {
              return new AuthTerminalFuture(async () => {
                const answered = await deps.answerNewPassword.execute<P>({
                  challenge,
                  newPassword: next,
                });
                if (answered.isErr()) {
                  return err(answered.error);
                }
                return ok(bindSignInOutcome(answered.value, deps));
              });
            },
          });
        },
      });
    }

    case 'mfa-required': {
      const challenge = step.challenge;
      return Object.freeze({
        status: 'mfa-required' as const,
        code(totp: string): MfaCodeChallengeFuture<P> {
          return Object.freeze({
            confirm(): AuthTerminalFuture<WaldeSignInOutcome<P>> {
              return new AuthTerminalFuture(async () => {
                const answered = await deps.answerMfaCode.execute<P>({
                  challenge,
                  code: totp,
                });
                if (answered.isErr()) {
                  return err(answered.error);
                }
                return ok(bindSignInOutcome(answered.value, deps));
              });
            },
          });
        },
      });
    }

    case 'mfa-setup-required': {
      const challenge = step.challenge;
      return Object.freeze({
        status: 'mfa-setup-required' as const,
        secret: step.secret,
        uri: step.uri,
        code(totp: string): MfaSetupCodeChallengeFuture<P> {
          return Object.freeze({
            verify(): AuthTerminalFuture<WaldeSignInOutcome<P>> {
              return new AuthTerminalFuture(async () => {
                const answered = await deps.completeMfaSetup.execute<P>({
                  challenge,
                  code: totp,
                });
                if (answered.isErr()) {
                  return err(answered.error);
                }
                return ok(bindSignInOutcome(answered.value, deps));
              });
            },
          });
        },
      });
    }

    default: {
      const exhaustive: never = step;
      throw new Error(`Unhandled SignInStepResult status: ${String(exhaustive)}`);
    }
  }
}
