import { describe, expect, it } from 'vitest';

import {
  WaldeAuthFlowError,
  WaldeNetworkError,
  WaldeUnexpectedError,
} from '@/sdk/domain/errors';
import type { UserPoolConfig } from '@/sdk/domain/entities/auth/user-pool-config';
import {
  type CognitoOperationErrorContext,
  FetchUserPoolIdentityProvider,
  mapCognitoError,
} from '../fetch-user-pool-identity-provider';

const POOL: UserPoolConfig = {
  name: 'users',
  default: true,
  userPoolId: 'local_Users',
  clientId: 'abc123def456ghi789jkl01234',
  region: 'local',
  endpoint: 'http://localhost:3001/_walde/auth/users',
  attributes: [],
};

describe('mapCognitoError table', () => {
  const CASES: ReadonlyArray<{
    readonly label: string;
    readonly context: CognitoOperationErrorContext;
    readonly providerError: string;
    readonly providerMessage: string;
    readonly expectedReason: string;
    readonly expectedMessage?: string;
  }> = [
    {
      label: 'sign-in NotAuthorizedException',
      context: 'sign-in',
      providerError: 'NotAuthorizedException',
      providerMessage: 'Incorrect username or password.',
      expectedReason: 'invalid-credentials',
      expectedMessage: 'Incorrect email or password.',
    },
    {
      label: 'sign-in disabled user',
      context: 'sign-in',
      providerError: 'NotAuthorizedException',
      providerMessage: 'User is disabled.',
      expectedReason: 'invalid-credentials',
      expectedMessage: 'Incorrect email or password.',
    },
    {
      label: 'sign-in UserNotFoundException',
      context: 'sign-in',
      providerError: 'com.amazonaws.cognitoidentityprovider#UserNotFoundException',
      providerMessage: 'User does not exist.',
      expectedReason: 'invalid-credentials',
      expectedMessage: 'Incorrect email or password.',
    },
    {
      label: 'change-password wrong previous password',
      context: 'change-password',
      providerError: 'NotAuthorizedException',
      providerMessage: 'Incorrect username or password.',
      expectedReason: 'invalid-credentials',
      expectedMessage: 'Incorrect email or password.',
    },
    {
      label: 'change-password expired access token',
      context: 'change-password',
      providerError: 'NotAuthorizedException',
      providerMessage: 'Access Token has expired',
      expectedReason: 'session-expired',
    },
    {
      label: 'UserNotConfirmedException',
      context: 'sign-in',
      providerError: 'UserNotConfirmedException',
      providerMessage: 'User is not confirmed.',
      expectedReason: 'user-not-confirmed',
    },
    {
      label: 'PasswordResetRequiredException',
      context: 'sign-in',
      providerError: 'PasswordResetRequiredException',
      providerMessage: 'Password reset required',
      expectedReason: 'password-reset-required',
    },
    {
      label: 'CodeMismatchException',
      context: 'public',
      providerError: 'CodeMismatchException',
      providerMessage: 'Invalid code',
      expectedReason: 'code-mismatch',
    },
    {
      label: 'EnableSoftwareTokenMFAException',
      context: 'access-token',
      providerError: 'EnableSoftwareTokenMFAException',
      providerMessage: 'Code mismatch',
      expectedReason: 'code-mismatch',
    },
    {
      label: 'ExpiredCodeException',
      context: 'public',
      providerError: 'ExpiredCodeException',
      providerMessage: 'Expired code',
      expectedReason: 'code-expired',
    },
    {
      label: 'UsernameExistsException',
      context: 'sign-up',
      providerError: 'UsernameExistsException',
      providerMessage: 'User exists',
      expectedReason: 'user-exists',
    },
    {
      label: 'InvalidPasswordException preserves provider policy message',
      context: 'sign-up',
      providerError: 'InvalidPasswordException',
      providerMessage: 'Password did not conform with policy: Password must have uppercase characters',
      expectedReason: 'invalid-password',
      expectedMessage: 'Password did not conform with policy: Password must have uppercase characters',
    },
    {
      label: 'PasswordHistoryPolicyViolationException preserves provider message',
      context: 'change-password',
      providerError: 'PasswordHistoryPolicyViolationException',
      providerMessage: 'Password has previously been used.',
      expectedReason: 'invalid-password',
      expectedMessage: 'Password has previously been used.',
    },
    {
      label: 'SignUp NotAuthorizedException -> sign-up-disabled',
      context: 'sign-up',
      providerError: 'NotAuthorizedException',
      providerMessage: 'SignUp is not permitted for this user pool',
      expectedReason: 'sign-up-disabled',
    },
    {
      label: 'Challenge NotAuthorizedException -> challenge-expired',
      context: 'challenge',
      providerError: 'NotAuthorizedException',
      providerMessage: 'Invalid session for the user, session is expired.',
      expectedReason: 'challenge-expired',
    },
    {
      label: 'Refresh NotAuthorizedException -> session-expired',
      context: 'refresh',
      providerError: 'NotAuthorizedException',
      providerMessage: 'Invalid Refresh Token',
      expectedReason: 'session-expired',
    },
    {
      label: 'Access token operation NotAuthorizedException -> session-expired',
      context: 'access-token',
      providerError: 'NotAuthorizedException',
      providerMessage: 'Invalid Access Token',
      expectedReason: 'session-expired',
    },
    {
      label: 'SoftwareTokenMFANotFoundException -> mfa-not-enabled',
      context: 'access-token',
      providerError: 'SoftwareTokenMFANotFoundException',
      providerMessage: 'MFA off',
      expectedReason: 'mfa-not-enabled',
    },
    {
      label: 'TooManyRequestsException -> too-many-requests',
      context: 'sign-in',
      providerError: 'TooManyRequestsException',
      providerMessage: 'Rate exceeded',
      expectedReason: 'too-many-requests',
    },
    {
      label: 'LimitExceededException -> too-many-requests',
      context: 'public',
      providerError: 'LimitExceededException',
      providerMessage: 'Attempt limit exceeded',
      expectedReason: 'too-many-requests',
    },
    {
      label: 'TooManyFailedAttemptsException -> too-many-requests',
      context: 'public',
      providerError: 'TooManyFailedAttemptsException',
      providerMessage: 'Too many failed attempts',
      expectedReason: 'too-many-requests',
    },
    {
      label: 'CodeDeliveryFailureException -> code-delivery-failed',
      context: 'public',
      providerError: 'CodeDeliveryFailureException',
      providerMessage: 'Delivery failed',
      expectedReason: 'code-delivery-failed',
    },
    {
      label: 'InvalidParameterException -> invalid-parameter',
      context: 'access-token',
      providerError: 'InvalidParameterException',
      providerMessage: 'Cannot disable required MFA',
      expectedReason: 'invalid-parameter',
      expectedMessage: 'Cannot disable required MFA',
    },
  ];

  for (const testCase of CASES) {
    it(`maps ${testCase.label}`, () => {
      const mapped = mapCognitoError({
        context: testCase.context,
        statusCode: 400,
        providerError: testCase.providerError,
        providerMessage: testCase.providerMessage,
      });
      expect(mapped).toBeInstanceOf(WaldeAuthFlowError);
      const flowErr = mapped as WaldeAuthFlowError;
      expect(flowErr.reason).toBe(testCase.expectedReason);
      if (testCase.expectedMessage !== undefined) {
        expect(flowErr.message).toBe(testCase.expectedMessage);
      }
      expect(flowErr.details?.providerMessage).toBe(testCase.providerMessage);
    });
  }

  it('maps AliasExistsException and unknown 400 exceptions to WaldeUnexpectedError carrying provider details', () => {
    const aliasErr = mapCognitoError({
      context: 'sign-up',
      statusCode: 400,
      providerError: 'AliasExistsException',
      providerMessage: 'An account with the given email already exists.',
    });
    expect(aliasErr).toBeInstanceOf(WaldeUnexpectedError);
    expect(aliasErr.details).toEqual({
      providerError: 'AliasExistsException',
      providerMessage: 'An account with the given email already exists.',
    });
  });

  it('maps HTTP 5xx, fetch rejection, and non-JSON responses to WaldeNetworkError without leaking secrets', async () => {
    const serverErrProvider = new FetchUserPoolIdentityProvider(async () => new Response('Internal Error', { status: 503 }));
    const r503 = await serverErrProvider.signUp({
      pool: POOL,
      username: 'ada@example.com',
      password: 'TopSecretPassword1!',
      email: 'ada@example.com',
      name: 'Ada',
    });
    expect(r503.isErr()).toBe(true);
    expect(r503.unwrapErr()).toBeInstanceOf(WaldeNetworkError);
    expect(JSON.stringify(r503.unwrapErr())).not.toContain('TopSecretPassword1!');

    const rejectProvider = new FetchUserPoolIdentityProvider(async () => {
      throw new TypeError('Failed to fetch');
    });
    const rReject = await rejectProvider.changePassword({
      pool: POOL,
      accessToken: 'secret-access-token',
      previousPassword: 'OldSecretPassword1!',
      proposedPassword: 'NewSecretPassword2!',
    });
    expect(rReject.isErr()).toBe(true);
    expect(rReject.unwrapErr()).toBeInstanceOf(WaldeNetworkError);
    const serialized = `${rReject.unwrapErr().message} ${JSON.stringify(rReject.unwrapErr().details)}`;
    expect(serialized).not.toContain('secret-access-token');
    expect(serialized).not.toContain('OldSecretPassword1!');
    expect(serialized).not.toContain('NewSecretPassword2!');

    const nonJsonProvider = new FetchUserPoolIdentityProvider(
      async () => new Response('<html>gateway</html>', { status: 400 }),
    );
    const rNonJson = await nonJsonProvider.confirmSignUp({
      pool: POOL,
      username: 'ada@example.com',
      code: '998877',
    });
    expect(rNonJson.isErr()).toBe(true);
    expect(rNonJson.unwrapErr()).toBeInstanceOf(WaldeNetworkError);
    expect(JSON.stringify(rNonJson.unwrapErr())).not.toContain('998877');
  });

  it('sends JSON 1.1 headers and X-Amz-Target without AWS signature', async () => {
    let capturedUrl = '';
    let capturedInit: RequestInit | undefined;

    const provider = new FetchUserPoolIdentityProvider(async (url, init) => {
      capturedUrl = String(url);
      capturedInit = init;
      return new Response(JSON.stringify({ UserSub: 'sub-1', UserConfirmed: false }), {
        status: 200,
        headers: { 'Content-Type': 'application/x-amz-json-1.1' },
      });
    });

    const result = await provider.signUp({
      pool: POOL,
      username: 'ada@example.com',
      password: 'Password1!',
      email: 'ada@example.com',
      name: 'Ada Lovelace',
    });

    expect(result.isOk()).toBe(true);
    expect(result.unwrap()).toEqual({ userId: 'sub-1', confirmed: false });
    expect(capturedUrl).toBe(POOL.endpoint);
    expect(capturedInit?.method).toBe('POST');
    const headers = capturedInit?.headers as Record<string, string>;
    expect(headers['Content-Type']).toBe('application/x-amz-json-1.1');
    expect(headers['X-Amz-Target']).toBe('AWSCognitoIdentityProviderService.SignUp');
    expect(headers['Authorization']).toBeUndefined();
    expect(JSON.parse(String(capturedInit?.body))).toEqual({
      ClientId: POOL.clientId,
      Username: 'ada@example.com',
      Password: 'Password1!',
      UserAttributes: [
        { Name: 'email', Value: 'ada@example.com' },
        { Name: 'name', Value: 'Ada Lovelace' },
      ],
    });
  });
});
