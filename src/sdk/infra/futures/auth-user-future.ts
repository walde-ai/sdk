import { err, ok } from '@/std';
import type {
  AuthResolvableFuture,
  WaldeSignInOutcome,
} from '@/sdk/domain/entities/auth/sign-in-outcome';
import type { DefaultUserPoolName } from '@/sdk/domain/entities/user-pool-auth-types';
import type { SignUpResponse } from '@/sdk/domain/ports/out/user-pool-identity-provider';
import type { AuthDependencies } from './auth-dependencies';
import { AuthTerminalFuture, bindSignInOutcome } from './auth-terminal-future';

export type AuthUserCarrier = 'password' | 'code' | 'profile';

/**
 * Self sign-up profile accepted by `auth.user({ email }).profile(...)`.
 * Carries `name` and nothing else; custom attributes are admin-only.
 */
export interface AuthUserProfileInput {
  readonly name: string;
}

export type AuthUserSignUpResult = SignUpResponse;

/**
 * Immutable fluent user-flow future returned by `walde.auth().user({ email })`.
 * A verb exists on the type only once its required value carriers (`password`,
 * `code`) have been supplied in the chain.
 */
export type AuthUserFuture<
  P extends string = DefaultUserPoolName,
  TCarried extends AuthUserCarrier = never,
> = {
  password(value: string): AuthUserFuture<P, TCarried | 'password'>;
  code(value: string): AuthUserFuture<P, TCarried | 'code'>;
  profile(value: AuthUserProfileInput): AuthUserFuture<P, TCarried | 'profile'>;
  resendCode(): AuthResolvableFuture<undefined>;
  forgotPassword(): AuthResolvableFuture<undefined>;
} & (
  'password' extends TCarried
    ? {
        signUp(): AuthResolvableFuture<AuthUserSignUpResult>;
        signIn(): AuthResolvableFuture<WaldeSignInOutcome<P>>;
      }
    : unknown
) & (
  'code' extends TCarried
    ? {
        confirm(): AuthResolvableFuture<undefined>;
      }
    : unknown
) & (
  'code' extends TCarried
    ? 'password' extends TCarried
      ? {
          resetPassword(): AuthResolvableFuture<undefined>;
        }
      : unknown
    : unknown
);

interface AuthUserState {
  readonly poolSelector: string | undefined;
  readonly identity: unknown;
  readonly passwordValue: unknown;
  readonly codeValue: unknown;
  readonly profileValue: unknown;
}

class AuthUserFutureRuntime<P extends string> {
  constructor(
    private readonly deps: AuthDependencies,
    private readonly state: AuthUserState,
  ) {}

  password(value: string): AuthUserFuture<P, AuthUserCarrier> {
    return new AuthUserFutureRuntime<P>(this.deps, {
      ...this.state,
      passwordValue: value,
    }) as unknown as AuthUserFuture<P, AuthUserCarrier>;
  }

  code(value: string): AuthUserFuture<P, AuthUserCarrier> {
    return new AuthUserFutureRuntime<P>(this.deps, {
      ...this.state,
      codeValue: value,
    }) as unknown as AuthUserFuture<P, AuthUserCarrier>;
  }

  profile(value: AuthUserProfileInput): AuthUserFuture<P, AuthUserCarrier> {
    return new AuthUserFutureRuntime<P>(this.deps, {
      ...this.state,
      profileValue: value,
    }) as unknown as AuthUserFuture<P, AuthUserCarrier>;
  }

  signUp(): AuthTerminalFuture<AuthUserSignUpResult> {
    return new AuthTerminalFuture(async () => {
      return await this.deps.signUpUser.execute({
        poolSelector: this.state.poolSelector,
        identity: this.state.identity,
        password: this.state.passwordValue,
        profile: this.state.profileValue,
      });
    });
  }

  confirm(): AuthTerminalFuture<undefined> {
    return new AuthTerminalFuture(async () => {
      return await this.deps.confirmSignUp.execute({
        poolSelector: this.state.poolSelector,
        identity: this.state.identity,
        code: this.state.codeValue,
      });
    });
  }

  resendCode(): AuthTerminalFuture<undefined> {
    return new AuthTerminalFuture(async () => {
      return await this.deps.resendConfirmationCode.execute({
        poolSelector: this.state.poolSelector,
        identity: this.state.identity,
      });
    });
  }

  signIn(): AuthTerminalFuture<WaldeSignInOutcome<P>> {
    return new AuthTerminalFuture(async () => {
      const result = await this.deps.signInUser.execute<P>({
        poolSelector: this.state.poolSelector,
        identity: this.state.identity,
        password: this.state.passwordValue,
      });
      if (result.isErr()) {
        return err(result.error);
      }
      return ok(bindSignInOutcome(result.value, this.deps));
    });
  }

  forgotPassword(): AuthTerminalFuture<undefined> {
    return new AuthTerminalFuture(async () => {
      return await this.deps.startPasswordReset.execute({
        poolSelector: this.state.poolSelector,
        identity: this.state.identity,
      });
    });
  }

  resetPassword(): AuthTerminalFuture<undefined> {
    return new AuthTerminalFuture(async () => {
      return await this.deps.completePasswordReset.execute({
        poolSelector: this.state.poolSelector,
        identity: this.state.identity,
        code: this.state.codeValue,
        password: this.state.passwordValue,
      });
    });
  }
}

export function createAuthUserFuture<P extends string>(params: {
  readonly deps: AuthDependencies;
  readonly poolSelector: string | undefined;
  readonly identity: unknown;
}): AuthUserFuture<P, never> {
  return new AuthUserFutureRuntime<P>(params.deps, {
    poolSelector: params.poolSelector,
    identity: params.identity,
    passwordValue: undefined,
    codeValue: undefined,
    profileValue: undefined,
  }) as unknown as AuthUserFuture<P, never>;
}
