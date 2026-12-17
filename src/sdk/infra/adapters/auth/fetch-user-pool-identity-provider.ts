import { type Result, err, ok } from '@/std';
import {
  WaldeAuthFlowError,
  type WaldeAuthFlowErrorReason,
  type WaldeError,
  WaldeNetworkError,
  WaldeUnexpectedError,
} from '@/sdk/domain/errors';
import type { UserPoolConfig } from '@/sdk/domain/entities/auth/user-pool-config';
import type {
  AssociateSoftwareTokenResponse,
  AuthStepResponse,
  IUserPoolIdentityProvider,
  RefreshedTokensResponse,
  SignUpResponse,
  SoftwareTokenAuth,
  SrpChallengeResponse,
  VerifySoftwareTokenResponse,
} from '@/sdk/domain/ports/out/user-pool-identity-provider';
import { type FetchImplementation, globalFetch } from '../http-request-handler';

const COGNITO_CONTENT_TYPE = 'application/x-amz-json-1.1';
const COGNITO_TARGET_PREFIX = 'AWSCognitoIdentityProviderService.';
const USER_ATTRIBUTES_PREFIX = 'userAttributes.';

export type CognitoOperationErrorContext =
  | 'sign-in'
  | 'sign-up'
  | 'challenge'
  | 'refresh'
  | 'access-token'
  | 'change-password'
  | 'public';

export interface MapCognitoErrorInput {
  readonly context: CognitoOperationErrorContext;
  readonly statusCode: number;
  readonly providerError: string;
  readonly providerMessage: string;
}

function normalizeProviderErrorType(rawType: string): string {
  const afterHash = rawType.includes('#') ? rawType.slice(rawType.lastIndexOf('#') + 1) : rawType;
  const beforeColon = afterHash.includes(':') ? afterHash.slice(0, afterHash.indexOf(':')) : afterHash;
  return beforeColon.trim();
}

function isAccessTokenNotAuthorizedMessage(message: string): boolean {
  return /access token|revoked|expired/i.test(message);
}

/**
 * Pure mapping from a Cognito JSON 1.1 error response to the closed
 * `WaldeAuthFlowErrorReason` table, `WaldeUnexpectedError` (other 4xx), or
 * `WaldeNetworkError` (5xx). Never includes secrets or request payloads.
 */
export function mapCognitoError(input: MapCognitoErrorInput): WaldeError {
  const { context, statusCode, providerMessage } = input;
  if (statusCode >= 500) {
    return new WaldeNetworkError(
      `Identity provider responded with HTTP ${statusCode}.`,
      new Error(`HTTP ${statusCode}`),
      { statusCode },
    );
  }

  const providerError = normalizeProviderErrorType(input.providerError);
  const details: Record<string, unknown> = {
    providerError,
    providerMessage,
  };

  const flowError = (reason: WaldeAuthFlowErrorReason, message: string): WaldeAuthFlowError =>
    new WaldeAuthFlowError(reason, message, details);

  switch (providerError) {
    case 'NotAuthorizedException': {
      switch (context) {
        case 'sign-in':
          return flowError('invalid-credentials', 'Incorrect email or password.');
        case 'change-password':
          if (isAccessTokenNotAuthorizedMessage(providerMessage)) {
            return flowError('session-expired', 'Your session has expired. Please sign in again.');
          }
          return flowError('invalid-credentials', 'Incorrect email or password.');
        case 'sign-up':
          return flowError('sign-up-disabled', 'Sign-up is not enabled for this user pool.');
        case 'challenge':
          return flowError('challenge-expired', 'The sign-in session has expired. Please sign in again.');
        case 'refresh':
        case 'access-token':
          return flowError('session-expired', 'Your session has expired. Please sign in again.');
        case 'public':
          return new WaldeUnexpectedError(
            `Identity provider rejected the request with ${providerError}.`,
            new Error(providerError),
            details,
          );
        default: {
          const exhaustive: never = context;
          throw new Error(`Unhandled error context: ${String(exhaustive)}`);
        }
      }
    }
    case 'UserNotFoundException': {
      if (context === 'sign-in' || context === 'change-password') {
        return flowError('invalid-credentials', 'Incorrect email or password.');
      }
      return new WaldeUnexpectedError(
        `Identity provider rejected the request with ${providerError}.`,
        new Error(providerError),
        details,
      );
    }
    case 'UserNotConfirmedException':
      return flowError('user-not-confirmed', 'Your account has not been confirmed yet.');
    case 'PasswordResetRequiredException':
      return flowError('password-reset-required', 'A password reset is required before you can sign in.');
    case 'CodeMismatchException':
      return flowError('code-mismatch', 'The verification code is invalid.');
    case 'EnableSoftwareTokenMFAException':
      return flowError('code-mismatch', 'The verification code is invalid.');
    case 'ExpiredCodeException':
      return flowError('code-expired', 'The verification code has expired.');
    case 'UsernameExistsException':
      return flowError('user-exists', 'An account with this email already exists.');
    case 'InvalidPasswordException':
    case 'PasswordHistoryPolicyViolationException':
      return flowError(
        'invalid-password',
        providerMessage.length > 0 ? providerMessage : 'Password does not conform to the password policy.',
      );
    case 'SoftwareTokenMFANotFoundException':
      return flowError('mfa-not-enabled', 'Multi-factor authentication is not enabled for this user pool.');
    case 'TooManyRequestsException':
    case 'LimitExceededException':
    case 'TooManyFailedAttemptsException':
      return flowError('too-many-requests', 'Too many attempts. Please wait and try again.');
    case 'CodeDeliveryFailureException':
      return flowError('code-delivery-failed', 'Could not deliver the verification code.');
    case 'InvalidParameterException':
      return flowError(
        'invalid-parameter',
        providerMessage.length > 0 ? providerMessage : 'Invalid authentication parameter.',
      );
    default:
      return new WaldeUnexpectedError(
        `Unexpected identity provider error: ${providerError || `HTTP ${statusCode}`}.`,
        new Error(providerError || `HTTP ${statusCode}`),
        details,
      );
  }
}

function parseRequiredAttributes(raw: unknown): readonly string[] {
  if (typeof raw !== 'string' || raw.trim().length === 0) {
    return [];
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) {
    return [];
  }
  return parsed
    .filter((entry): entry is string => typeof entry === 'string' && entry.length > 0)
    .map((entry) =>
      entry.startsWith(USER_ATTRIBUTES_PREFIX) ? entry.slice(USER_ATTRIBUTES_PREFIX.length) : entry,
    );
}

function parseAuthStepResponse(body: Record<string, unknown>): Result<AuthStepResponse, WaldeError> {
  const authResult = body['AuthenticationResult'];
  if (authResult !== undefined && authResult !== null && typeof authResult === 'object') {
    const tokens = authResult as Record<string, unknown>;
    if (
      typeof tokens['IdToken'] !== 'string' ||
      typeof tokens['AccessToken'] !== 'string' ||
      typeof tokens['RefreshToken'] !== 'string' ||
      typeof tokens['ExpiresIn'] !== 'number'
    ) {
      return err(
        new WaldeUnexpectedError(
          'Identity provider returned an incomplete AuthenticationResult.',
          new Error('Incomplete AuthenticationResult'),
        ),
      );
    }
    return ok({
      kind: 'authenticated',
      tokens: {
        idToken: tokens['IdToken'],
        accessToken: tokens['AccessToken'],
        refreshToken: tokens['RefreshToken'],
        expiresIn: tokens['ExpiresIn'],
      },
    });
  }

  const challengeName = body['ChallengeName'];
  const session = body['Session'];
  const challengeParameters =
    body['ChallengeParameters'] !== undefined &&
    body['ChallengeParameters'] !== null &&
    typeof body['ChallengeParameters'] === 'object'
      ? (body['ChallengeParameters'] as Record<string, unknown>)
      : {};

  if (challengeName === 'NEW_PASSWORD_REQUIRED') {
    if (typeof session !== 'string' || session.length === 0) {
      return err(
        new WaldeUnexpectedError(
          'Identity provider omitted Session for NEW_PASSWORD_REQUIRED challenge.',
          new Error('Missing Session'),
        ),
      );
    }
    return ok({
      kind: 'new-password-required',
      session,
      requiredAttributes: parseRequiredAttributes(challengeParameters['requiredAttributes']),
    });
  }

  if (challengeName === 'SOFTWARE_TOKEN_MFA') {
    if (typeof session !== 'string' || session.length === 0) {
      return err(
        new WaldeUnexpectedError(
          'Identity provider omitted Session for SOFTWARE_TOKEN_MFA challenge.',
          new Error('Missing Session'),
        ),
      );
    }
    return ok({
      kind: 'mfa-required',
      session,
    });
  }

  if (challengeName === 'MFA_SETUP') {
    if (typeof session !== 'string' || session.length === 0) {
      return err(
        new WaldeUnexpectedError(
          'Identity provider omitted Session for MFA_SETUP challenge.',
          new Error('Missing Session'),
        ),
      );
    }
    return ok({
      kind: 'mfa-setup-required',
      session,
    });
  }

  return err(
    new WaldeUnexpectedError(
      `Unsupported authentication challenge: ${String(challengeName ?? 'none')}.`,
      new Error('Unsupported challenge'),
      { challengeName: typeof challengeName === 'string' ? challengeName : null },
    ),
  );
}

/**
 * JSON 1.1 over `fetch` implementation of `IUserPoolIdentityProvider`.
 * Speaks the identical wire contract to both AWS Cognito and `LocalAuthServer`.
 */
export class FetchUserPoolIdentityProvider implements IUserPoolIdentityProvider {
  private readonly fetchImpl: FetchImplementation;

  constructor(fetchImpl?: FetchImplementation) {
    this.fetchImpl = fetchImpl ?? globalFetch;
  }

  async initiateSrpAuth(params: {
    readonly pool: UserPoolConfig;
    readonly username: string;
    readonly srpA: string;
  }): Promise<Result<SrpChallengeResponse, WaldeError>> {
    const response = await this.invoke({
      endpoint: params.pool.endpoint,
      operation: 'InitiateAuth',
      context: 'sign-in',
      body: {
        AuthFlow: 'USER_SRP_AUTH',
        ClientId: params.pool.clientId,
        AuthParameters: {
          USERNAME: params.username,
          SRP_A: params.srpA,
        },
      },
    });
    if (response.isErr()) {
      return err(response.error);
    }

    const body = response.value;
    if (body['ChallengeName'] !== 'PASSWORD_VERIFIER') {
      return err(
        new WaldeUnexpectedError(
          `Expected PASSWORD_VERIFIER challenge, received ${String(body['ChallengeName'] ?? 'none')}.`,
          new Error('Unexpected challenge'),
        ),
      );
    }
    const challengeParams = body['ChallengeParameters'];
    if (challengeParams === null || typeof challengeParams !== 'object') {
      return err(
        new WaldeUnexpectedError(
          'Identity provider omitted ChallengeParameters in PASSWORD_VERIFIER response.',
          new Error('Missing ChallengeParameters'),
        ),
      );
    }
    const cp = challengeParams as Record<string, unknown>;
    if (
      typeof cp['SALT'] !== 'string' ||
      typeof cp['SRP_B'] !== 'string' ||
      typeof cp['SECRET_BLOCK'] !== 'string' ||
      typeof cp['USER_ID_FOR_SRP'] !== 'string'
    ) {
      return err(
        new WaldeUnexpectedError(
          'Identity provider returned incomplete PASSWORD_VERIFIER parameters.',
          new Error('Incomplete ChallengeParameters'),
        ),
      );
    }
    return ok({
      saltHex: cp['SALT'],
      srpBHex: cp['SRP_B'],
      secretBlockBase64: cp['SECRET_BLOCK'],
      userIdForSrp: cp['USER_ID_FOR_SRP'],
    });
  }

  async respondToPasswordVerifier(params: {
    readonly pool: UserPoolConfig;
    readonly username: string;
    readonly secretBlock: string;
    readonly signature: string;
    readonly timestamp: string;
  }): Promise<Result<AuthStepResponse, WaldeError>> {
    const response = await this.invoke({
      endpoint: params.pool.endpoint,
      operation: 'RespondToAuthChallenge',
      context: 'sign-in',
      body: {
        ClientId: params.pool.clientId,
        ChallengeName: 'PASSWORD_VERIFIER',
        ChallengeResponses: {
          USERNAME: params.username,
          PASSWORD_CLAIM_SECRET_BLOCK: params.secretBlock,
          PASSWORD_CLAIM_SIGNATURE: params.signature,
          TIMESTAMP: params.timestamp,
        },
      },
    });
    if (response.isErr()) {
      return err(response.error);
    }
    return parseAuthStepResponse(response.value);
  }

  async respondToNewPassword(params: {
    readonly pool: UserPoolConfig;
    readonly session: string;
    readonly username: string;
    readonly newPassword: string;
  }): Promise<Result<AuthStepResponse, WaldeError>> {
    const response = await this.invoke({
      endpoint: params.pool.endpoint,
      operation: 'RespondToAuthChallenge',
      context: 'challenge',
      body: {
        ClientId: params.pool.clientId,
        ChallengeName: 'NEW_PASSWORD_REQUIRED',
        Session: params.session,
        ChallengeResponses: {
          USERNAME: params.username,
          NEW_PASSWORD: params.newPassword,
        },
      },
    });
    if (response.isErr()) {
      return err(response.error);
    }
    return parseAuthStepResponse(response.value);
  }

  async respondToMfaChallenge(params: {
    readonly pool: UserPoolConfig;
    readonly session: string;
    readonly username: string;
    readonly code: string;
  }): Promise<Result<AuthStepResponse, WaldeError>> {
    const response = await this.invoke({
      endpoint: params.pool.endpoint,
      operation: 'RespondToAuthChallenge',
      context: 'challenge',
      body: {
        ClientId: params.pool.clientId,
        ChallengeName: 'SOFTWARE_TOKEN_MFA',
        Session: params.session,
        ChallengeResponses: {
          USERNAME: params.username,
          SOFTWARE_TOKEN_MFA_CODE: params.code,
        },
      },
    });
    if (response.isErr()) {
      return err(response.error);
    }
    return parseAuthStepResponse(response.value);
  }

  async respondToMfaSetup(params: {
    readonly pool: UserPoolConfig;
    readonly session: string;
    readonly username: string;
  }): Promise<Result<AuthStepResponse, WaldeError>> {
    const response = await this.invoke({
      endpoint: params.pool.endpoint,
      operation: 'RespondToAuthChallenge',
      context: 'challenge',
      body: {
        ClientId: params.pool.clientId,
        ChallengeName: 'MFA_SETUP',
        Session: params.session,
        ChallengeResponses: {
          USERNAME: params.username,
        },
      },
    });
    if (response.isErr()) {
      return err(response.error);
    }
    return parseAuthStepResponse(response.value);
  }

  async refreshTokens(params: {
    readonly pool: UserPoolConfig;
    readonly refreshToken: string;
  }): Promise<Result<RefreshedTokensResponse, WaldeError>> {
    // A Google sign-in's refresh token, issued by /oauth2/token, refreshes here too.
    // Unproven live behaviour 6 (spec, Mocks and live behaviour): InitiateAuth
    // REFRESH_TOKEN_AUTH accepts a refresh token issued by the token endpoint.
    const response = await this.invoke({
      endpoint: params.pool.endpoint,
      operation: 'InitiateAuth',
      context: 'refresh',
      body: {
        AuthFlow: 'REFRESH_TOKEN_AUTH',
        ClientId: params.pool.clientId,
        AuthParameters: {
          REFRESH_TOKEN: params.refreshToken,
        },
      },
    });
    if (response.isErr()) {
      return err(response.error);
    }
    const authResult = response.value['AuthenticationResult'];
    if (authResult === null || typeof authResult !== 'object') {
      return err(
        new WaldeUnexpectedError(
          'Identity provider omitted AuthenticationResult in refresh response.',
          new Error('Missing AuthenticationResult'),
        ),
      );
    }
    const tokens = authResult as Record<string, unknown>;
    if (
      typeof tokens['IdToken'] !== 'string' ||
      typeof tokens['AccessToken'] !== 'string' ||
      typeof tokens['ExpiresIn'] !== 'number'
    ) {
      return err(
        new WaldeUnexpectedError(
          'Identity provider returned incomplete refreshed tokens.',
          new Error('Incomplete AuthenticationResult'),
        ),
      );
    }
    return ok({
      idToken: tokens['IdToken'],
      accessToken: tokens['AccessToken'],
      expiresIn: tokens['ExpiresIn'],
    });
  }

  async signUp(params: {
    readonly pool: UserPoolConfig;
    readonly username: string;
    readonly password: string;
    readonly email: string;
    readonly name: string | undefined;
  }): Promise<Result<SignUpResponse, WaldeError>> {
    const userAttributes: Array<{ Name: string; Value: string }> = [
      { Name: 'email', Value: params.email },
    ];
    if (params.name !== undefined) {
      userAttributes.push({ Name: 'name', Value: params.name });
    }
    const response = await this.invoke({
      endpoint: params.pool.endpoint,
      operation: 'SignUp',
      context: 'sign-up',
      body: {
        ClientId: params.pool.clientId,
        Username: params.username,
        Password: params.password,
        UserAttributes: userAttributes,
      },
    });
    if (response.isErr()) {
      return err(response.error);
    }
    const userSub = response.value['UserSub'];
    const userConfirmed = response.value['UserConfirmed'];
    if (typeof userSub !== 'string' || typeof userConfirmed !== 'boolean') {
      return err(
        new WaldeUnexpectedError(
          'Identity provider returned an incomplete SignUp response.',
          new Error('Incomplete SignUp response'),
        ),
      );
    }
    return ok({
      userId: userSub,
      confirmed: userConfirmed,
    });
  }

  async confirmSignUp(params: {
    readonly pool: UserPoolConfig;
    readonly username: string;
    readonly code: string;
  }): Promise<Result<undefined, WaldeError>> {
    const response = await this.invoke({
      endpoint: params.pool.endpoint,
      operation: 'ConfirmSignUp',
      context: 'public',
      body: {
        ClientId: params.pool.clientId,
        Username: params.username,
        ConfirmationCode: params.code,
      },
    });
    return response.isErr() ? err(response.error) : ok(undefined);
  }

  async resendConfirmationCode(params: {
    readonly pool: UserPoolConfig;
    readonly username: string;
  }): Promise<Result<undefined, WaldeError>> {
    const response = await this.invoke({
      endpoint: params.pool.endpoint,
      operation: 'ResendConfirmationCode',
      context: 'public',
      body: {
        ClientId: params.pool.clientId,
        Username: params.username,
      },
    });
    return response.isErr() ? err(response.error) : ok(undefined);
  }

  async forgotPassword(params: {
    readonly pool: UserPoolConfig;
    readonly username: string;
  }): Promise<Result<undefined, WaldeError>> {
    const response = await this.invoke({
      endpoint: params.pool.endpoint,
      operation: 'ForgotPassword',
      context: 'public',
      body: {
        ClientId: params.pool.clientId,
        Username: params.username,
      },
    });
    return response.isErr() ? err(response.error) : ok(undefined);
  }

  async confirmForgotPassword(params: {
    readonly pool: UserPoolConfig;
    readonly username: string;
    readonly code: string;
    readonly password: string;
  }): Promise<Result<undefined, WaldeError>> {
    const response = await this.invoke({
      endpoint: params.pool.endpoint,
      operation: 'ConfirmForgotPassword',
      context: 'public',
      body: {
        ClientId: params.pool.clientId,
        Username: params.username,
        ConfirmationCode: params.code,
        Password: params.password,
      },
    });
    return response.isErr() ? err(response.error) : ok(undefined);
  }

  async changePassword(params: {
    readonly pool: UserPoolConfig;
    readonly accessToken: string;
    readonly previousPassword: string;
    readonly proposedPassword: string;
  }): Promise<Result<undefined, WaldeError>> {
    const response = await this.invoke({
      endpoint: params.pool.endpoint,
      operation: 'ChangePassword',
      context: 'change-password',
      body: {
        AccessToken: params.accessToken,
        PreviousPassword: params.previousPassword,
        ProposedPassword: params.proposedPassword,
      },
    });
    return response.isErr() ? err(response.error) : ok(undefined);
  }

  async revokeToken(params: {
    readonly pool: UserPoolConfig;
    readonly refreshToken: string;
  }): Promise<Result<undefined, WaldeError>> {
    const response = await this.invoke({
      endpoint: params.pool.endpoint,
      operation: 'RevokeToken',
      context: 'public',
      body: {
        ClientId: params.pool.clientId,
        Token: params.refreshToken,
      },
    });
    return response.isErr() ? err(response.error) : ok(undefined);
  }

  async associateSoftwareToken(params: {
    readonly pool: UserPoolConfig;
    readonly auth: SoftwareTokenAuth;
  }): Promise<Result<AssociateSoftwareTokenResponse, WaldeError>> {
    const body =
      params.auth.kind === 'session'
        ? { Session: params.auth.session }
        : { AccessToken: params.auth.accessToken };
    const context: CognitoOperationErrorContext =
      params.auth.kind === 'session' ? 'challenge' : 'access-token';

    const response = await this.invoke({
      endpoint: params.pool.endpoint,
      operation: 'AssociateSoftwareToken',
      context,
      body,
    });
    if (response.isErr()) {
      return err(response.error);
    }
    const secretCode = response.value['SecretCode'];
    if (typeof secretCode !== 'string' || secretCode.length === 0) {
      return err(
        new WaldeUnexpectedError(
          'Identity provider omitted SecretCode in AssociateSoftwareToken response.',
          new Error('Missing SecretCode'),
        ),
      );
    }
    const session = typeof response.value['Session'] === 'string' ? response.value['Session'] : undefined;
    return ok({ secretCode, session });
  }

  async verifySoftwareToken(params: {
    readonly pool: UserPoolConfig;
    readonly userCode: string;
    readonly auth: SoftwareTokenAuth;
  }): Promise<Result<VerifySoftwareTokenResponse, WaldeError>> {
    const body =
      params.auth.kind === 'session'
        ? { Session: params.auth.session, UserCode: params.userCode }
        : { AccessToken: params.auth.accessToken, UserCode: params.userCode };
    const context: CognitoOperationErrorContext =
      params.auth.kind === 'session' ? 'challenge' : 'access-token';

    const response = await this.invoke({
      endpoint: params.pool.endpoint,
      operation: 'VerifySoftwareToken',
      context,
      body,
    });
    if (response.isErr()) {
      return err(response.error);
    }
    const status = response.value['Status'];
    if (status !== 'SUCCESS') {
      return err(
        new WaldeAuthFlowError('code-mismatch', 'The verification code is invalid.', {
          providerError: 'VerifySoftwareTokenFailed',
          providerMessage: String(status ?? ''),
        }),
      );
    }
    const session = typeof response.value['Session'] === 'string' ? response.value['Session'] : undefined;
    return ok({ session });
  }

  async setUserMfaPreference(params: {
    readonly pool: UserPoolConfig;
    readonly accessToken: string;
    readonly enabled: boolean;
    readonly preferred: boolean;
  }): Promise<Result<undefined, WaldeError>> {
    const response = await this.invoke({
      endpoint: params.pool.endpoint,
      operation: 'SetUserMFAPreference',
      context: 'access-token',
      body: {
        AccessToken: params.accessToken,
        SoftwareTokenMfaSettings: {
          Enabled: params.enabled,
          PreferredMfa: params.preferred,
        },
      },
    });
    return response.isErr() ? err(response.error) : ok(undefined);
  }

  private async invoke(params: {
    readonly endpoint: string;
    readonly operation: string;
    readonly context: CognitoOperationErrorContext;
    readonly body: Record<string, unknown>;
  }): Promise<Result<Record<string, unknown>, WaldeError>> {
    let response: Response;
    try {
      response = await this.fetchImpl(params.endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': COGNITO_CONTENT_TYPE,
          'X-Amz-Target': `${COGNITO_TARGET_PREFIX}${params.operation}`,
        },
        body: JSON.stringify(params.body),
      });
    } catch (error) {
      return err(
        new WaldeNetworkError(
          `Network error while calling identity provider operation ${params.operation}.`,
          error instanceof Error ? error : new Error(String(error)),
          { operation: params.operation },
        ),
      );
    }

    let rawText: string;
    try {
      rawText = await response.text();
    } catch (error) {
      return err(
        new WaldeNetworkError(
          `Failed to read response body for ${params.operation}.`,
          error instanceof Error ? error : new Error(String(error)),
          { operation: params.operation, statusCode: response.status },
        ),
      );
    }

    if (response.status >= 500) {
      return err(
        mapCognitoError({
          context: params.context,
          statusCode: response.status,
          providerError: '',
          providerMessage: '',
        }),
      );
    }

    let parsed: unknown;
    if (rawText.trim().length === 0) {
      if (response.ok) {
        return ok({});
      }
      return err(
        new WaldeNetworkError(
          `Identity provider returned an empty non-JSON error body (HTTP ${response.status}).`,
          new Error(`HTTP ${response.status}`),
          { statusCode: response.status, operation: params.operation },
        ),
      );
    }

    try {
      parsed = JSON.parse(rawText);
    } catch (error) {
      return err(
        new WaldeNetworkError(
          `Identity provider returned a non-JSON response (HTTP ${response.status}).`,
          error instanceof Error ? error : new Error(String(error)),
          { statusCode: response.status, operation: params.operation },
        ),
      );
    }

    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return err(
        new WaldeNetworkError(
          `Identity provider returned an unexpected JSON response shape (HTTP ${response.status}).`,
          new Error('Invalid JSON object'),
          { statusCode: response.status, operation: params.operation },
        ),
      );
    }

    const record = parsed as Record<string, unknown>;
    if (!response.ok) {
      const headerError = response.headers.get('x-amzn-errortype') ?? '';
      const rawType =
        typeof record['__type'] === 'string'
          ? record['__type']
          : typeof record['code'] === 'string'
            ? record['code']
            : headerError;
      const rawMessage =
        typeof record['message'] === 'string'
          ? record['message']
          : typeof record['Message'] === 'string'
            ? record['Message']
            : '';

      return err(
        mapCognitoError({
          context: params.context,
          statusCode: response.status,
          providerError: rawType,
          providerMessage: rawMessage,
        }),
      );
    }

    return ok(record);
  }
}
