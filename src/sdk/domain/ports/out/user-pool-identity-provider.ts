import type { Result } from '@/std';
import type { WaldeError } from '@/sdk/domain/errors';
import type { UserPoolConfig } from '@/sdk/domain/entities/auth/user-pool-config';

export interface SrpChallengeResponse {
  readonly saltHex: string;
  readonly srpBHex: string;
  readonly secretBlockBase64: string;
  readonly userIdForSrp: string;
}

export interface AuthTokensResponse {
  readonly idToken: string;
  readonly accessToken: string;
  readonly refreshToken: string;
  readonly expiresIn: number;
}

export interface RefreshedTokensResponse {
  readonly idToken: string;
  readonly accessToken: string;
  readonly expiresIn: number;
}

export type AuthStepResponse =
  | { readonly kind: 'authenticated'; readonly tokens: AuthTokensResponse }
  | {
      readonly kind: 'new-password-required';
      readonly session: string;
      readonly requiredAttributes: readonly string[];
    }
  | {
      readonly kind: 'mfa-required';
      readonly session: string;
    }
  | {
      readonly kind: 'mfa-setup-required';
      readonly session: string;
    };

export interface SignUpResponse {
  readonly userId: string;
  readonly confirmed: boolean;
}

export interface AssociateSoftwareTokenResponse {
  readonly secretCode: string;
  readonly session: string | undefined;
}

export interface VerifySoftwareTokenResponse {
  readonly session: string | undefined;
}

export type SoftwareTokenAuth =
  | { readonly kind: 'session'; readonly session: string }
  | { readonly kind: 'access-token'; readonly accessToken: string };

/**
 * Identity-provider port abstracting the twelve Cognito operations spoken by
 * both AWS Cognito and `LocalAuthServer`. No Cognito operation name appears
 * on this contract.
 */
export interface IUserPoolIdentityProvider {
  initiateSrpAuth(params: {
    readonly pool: UserPoolConfig;
    readonly username: string;
    readonly srpA: string;
  }): Promise<Result<SrpChallengeResponse, WaldeError>>;

  respondToPasswordVerifier(params: {
    readonly pool: UserPoolConfig;
    readonly username: string;
    readonly secretBlock: string;
    readonly signature: string;
    readonly timestamp: string;
  }): Promise<Result<AuthStepResponse, WaldeError>>;

  respondToNewPassword(params: {
    readonly pool: UserPoolConfig;
    readonly session: string;
    readonly username: string;
    readonly newPassword: string;
  }): Promise<Result<AuthStepResponse, WaldeError>>;

  respondToMfaChallenge(params: {
    readonly pool: UserPoolConfig;
    readonly session: string;
    readonly username: string;
    readonly code: string;
  }): Promise<Result<AuthStepResponse, WaldeError>>;

  respondToMfaSetup(params: {
    readonly pool: UserPoolConfig;
    readonly session: string;
    readonly username: string;
  }): Promise<Result<AuthStepResponse, WaldeError>>;

  refreshTokens(params: {
    readonly pool: UserPoolConfig;
    readonly refreshToken: string;
  }): Promise<Result<RefreshedTokensResponse, WaldeError>>;

  signUp(params: {
    readonly pool: UserPoolConfig;
    readonly username: string;
    readonly password: string;
    readonly email: string;
    readonly name: string | undefined;
  }): Promise<Result<SignUpResponse, WaldeError>>;

  confirmSignUp(params: {
    readonly pool: UserPoolConfig;
    readonly username: string;
    readonly code: string;
  }): Promise<Result<undefined, WaldeError>>;

  resendConfirmationCode(params: {
    readonly pool: UserPoolConfig;
    readonly username: string;
  }): Promise<Result<undefined, WaldeError>>;

  forgotPassword(params: {
    readonly pool: UserPoolConfig;
    readonly username: string;
  }): Promise<Result<undefined, WaldeError>>;

  confirmForgotPassword(params: {
    readonly pool: UserPoolConfig;
    readonly username: string;
    readonly code: string;
    readonly password: string;
  }): Promise<Result<undefined, WaldeError>>;

  changePassword(params: {
    readonly pool: UserPoolConfig;
    readonly accessToken: string;
    readonly previousPassword: string;
    readonly proposedPassword: string;
  }): Promise<Result<undefined, WaldeError>>;

  revokeToken(params: {
    readonly pool: UserPoolConfig;
    readonly refreshToken: string;
  }): Promise<Result<undefined, WaldeError>>;

  associateSoftwareToken(params: {
    readonly pool: UserPoolConfig;
    readonly auth: SoftwareTokenAuth;
  }): Promise<Result<AssociateSoftwareTokenResponse, WaldeError>>;

  verifySoftwareToken(params: {
    readonly pool: UserPoolConfig;
    readonly userCode: string;
    readonly auth: SoftwareTokenAuth;
  }): Promise<Result<VerifySoftwareTokenResponse, WaldeError>>;

  setUserMfaPreference(params: {
    readonly pool: UserPoolConfig;
    readonly accessToken: string;
    readonly enabled: boolean;
    readonly preferred: boolean;
  }): Promise<Result<undefined, WaldeError>>;
}
