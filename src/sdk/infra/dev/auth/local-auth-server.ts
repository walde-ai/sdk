import { createHash, randomBytes, randomInt, timingSafeEqual } from 'crypto';
import type * as http from 'http';

import { CognitoSrpClient } from '@/sdk/domain/entities/auth/srp-client';
import { CognitoSrpGroup } from '@/sdk/domain/entities/auth/srp-group';
import { CognitoSrpServer } from '@/sdk/domain/entities/auth/srp-server';
import { SrpVerifierFactory } from '@/sdk/domain/entities/auth/srp-verifier-factory';
import {
  type WaldeUserPoolPasswordPolicy,
  userPoolUsername,
} from '@/sdk/domain/entities/user-pool';
import type { UserPoolDefinition } from '@/sdk/domain/entities/user-pool-definition';
import type { IClock } from '@/sdk/domain/ports/out/clock';
import type {
  LocalUserPoolPendingCode,
  LocalUserPoolStore,
  LocalUserPoolUserRecord,
} from '../local-user-pool-store';
import type { LocalAuthConsole } from './local-auth-console';
import type { LocalAuthStateStore } from './local-auth-state-store';
import { LocalOAuthEndpoints } from './local-oauth-endpoints';
import type { LocalSigningKeys } from './local-signing-keys';
import type { LocalTokenIssuer } from './local-token-issuer';
import type { LocalTotp } from './local-totp';
import type { LocalUserPoolIdentity } from './local-user-pool-identity';

const COGNITO_TARGET_PREFIX = 'AWSCognitoIdentityProviderService.';
const COGNITO_CONTENT_TYPE = 'application/x-amz-json-1.1';
const TIMESTAMP_SKEW_TOLERANCE_MS = 5 * 60 * 1000;
const CONFIRMATION_CODE_TTL_MS = 24 * 60 * 60 * 1000;
const PASSWORD_RESET_CODE_TTL_MS = 60 * 60 * 1000;

export interface LocalAuthPoolEntry {
  readonly definition: UserPoolDefinition;
  readonly identity: LocalUserPoolIdentity;
  readonly store: LocalUserPoolStore;
}

export interface LocalAuthServerDeps {
  readonly pools: readonly LocalAuthPoolEntry[];
  readonly signingKeys: LocalSigningKeys;
  readonly tokenIssuer: LocalTokenIssuer;
  readonly stateStore: LocalAuthStateStore;
  readonly totp: LocalTotp;
  readonly srpServer: CognitoSrpServer;
  readonly srpClient: CognitoSrpClient;
  readonly verifierFactory: SrpVerifierFactory;
  readonly authConsole: LocalAuthConsole;
  readonly clock: IClock;
}

interface OperationResponse {
  readonly statusCode: number;
  readonly body: Record<string, unknown>;
  readonly errorType?: string;
}

function cognitoError(type: string, message: string): OperationResponse {
  return {
    statusCode: 400,
    errorType: type,
    body: {
      __type: type,
      message,
    },
  };
}

function cognitoOk(body: Record<string, unknown>): OperationResponse {
  return {
    statusCode: 200,
    body,
  };
}

function sha256Hex(value: string): string {
  return createHash('sha256').update(value, 'utf8').digest('hex');
}

function constantTimeHexEqual(left: string, right: string): boolean {
  const leftBuf = Buffer.from(left, 'utf8');
  const rightBuf = Buffer.from(right, 'utf8');
  if (leftBuf.length !== rightBuf.length) {
    return false;
  }
  return timingSafeEqual(leftBuf, rightBuf);
}

function generateSixDigitCode(): string {
  return String(randomInt(0, 1_000_000)).padStart(6, '0');
}

function maskEmail(email: string): string {
  const atIndex = email.indexOf('@');
  if (atIndex <= 0) {
    return '***@***';
  }
  const local = email.slice(0, atIndex);
  const domain = email.slice(atIndex + 1);
  return `${local[0]}***@${domain[0] ?? '*'}***`;
}

function validatePasswordPolicy(
  password: string,
  policy: WaldeUserPoolPasswordPolicy,
): string | null {
  if (password.length < policy.minimumLength) {
    return 'Password did not conform with policy: Password not long enough';
  }
  if (policy.requireUppercase && !/[A-Z]/.test(password)) {
    return 'Password did not conform with policy: Password must have uppercase characters';
  }
  if (policy.requireLowercase && !/[a-z]/.test(password)) {
    return 'Password did not conform with policy: Password must have lowercase characters';
  }
  if (policy.requireNumbers && !/[0-9]/.test(password)) {
    return 'Password did not conform with policy: Password must have numeric characters';
  }
  if (policy.requireSymbols && !/[^A-Za-z0-9]/.test(password)) {
    return 'Password did not conform with policy: Password must have symbol characters';
  }
  return null;
}

function deriveDeterministicFakeSrpMaterial(userPoolId: string, normalizedUsername: string): {
  readonly salt: string;
  readonly verifier: string;
} {
  const saltBytes = createHash('sha256')
    .update(`walde-fake-salt:${userPoolId}:${normalizedUsername}`, 'utf8')
    .digest()
    .subarray(0, 16);
  const saltBigInt = CognitoSrpGroup.bytesToBigInt(saltBytes);
  const fakeXBytes = createHash('sha256')
    .update(`walde-fake-verifier:${userPoolId}:${normalizedUsername}`, 'utf8')
    .digest();
  const fakeX = CognitoSrpGroup.bytesToBigInt(fakeXBytes);
  const verifier = CognitoSrpGroup.modPow(CognitoSrpGroup.G, fakeX, CognitoSrpGroup.N);
  return {
    salt: CognitoSrpGroup.padHex(saltBigInt),
    verifier: CognitoSrpGroup.padHex(verifier),
  };
}

/**
 * Local Cognito-compatible identity provider served by `WaldeDevServer` under
 * `/_walde/auth/<pool>`. Reads users directly from Part 2's `LocalUserPoolStore`
 * on every request with no in-memory user cache so CLI writes are visible
 * immediately. A pool with an identity provider also gets the OAuth endpoints
 * of `LocalOAuthEndpoints`. Never stores or logs passwords, tokens, or SRP secrets.
 */
export class LocalAuthServer {
  private readonly poolsByName: ReadonlyMap<string, LocalAuthPoolEntry>;
  private readonly oauthEndpoints: LocalOAuthEndpoints;

  constructor(private readonly deps: LocalAuthServerDeps) {
    this.poolsByName = new Map(deps.pools.map((entry) => [entry.definition.name, entry]));
    this.oauthEndpoints = new LocalOAuthEndpoints(deps);
  }

  async initialize(): Promise<void> {
    for (const pool of this.deps.pools) {
      await this.deps.signingKeys.ensurePoolKeys(pool.definition.name);
    }
  }

  async handleRequest(
    request: http.IncomingMessage,
    response: http.ServerResponse,
  ): Promise<boolean> {
    const requestPath = request.url ?? '/';
    const pathname = requestPath.split('?')[0];
    const method = request.method ?? 'GET';

    if (!pathname.startsWith('/_walde/auth/')) {
      return false;
    }

    const jwksMatch = pathname.match(/^\/_walde\/auth\/([a-z0-9-]+)\/\.well-known\/jwks\.json$/);
    if (jwksMatch !== null) {
      if (method !== 'GET') {
        this.writeJson(response, 404, 'application/json', { message: 'Not found' });
        return true;
      }
      const pool = this.poolsByName.get(jwksMatch[1]);
      if (pool === undefined) {
        this.writeJson(response, 404, 'application/json', { message: 'Not found' });
        return true;
      }
      const document = await this.deps.signingKeys.jwks(pool.definition.name);
      this.writeJson(response, 200, 'application/json', document);
      this.deps.authConsole.logRequest({ pathname, operation: 'JWKS', statusCode: 200 });
      return true;
    }

    // The OAuth endpoints exist only for a pool with an identity provider, as Cognito's domain does.
    const oauthMatch = pathname.match(/^\/_walde\/auth\/([a-z0-9-]+)\/oauth2\/(authorize|token)$/);
    if (oauthMatch !== null) {
      const pool = this.poolsByName.get(oauthMatch[1]);
      if (pool === undefined || pool.definition.identityProviders.length === 0) {
        this.writeJson(response, 404, 'application/json', { message: 'Not found' });
        return true;
      }
      await this.oauthEndpoints.handle(pool, oauthMatch[2] as 'authorize' | 'token', request, response);
      return true;
    }

    const endpointMatch = pathname.match(/^\/_walde\/auth\/([a-z0-9-]+)$/);
    if (endpointMatch === null) {
      this.writeJson(response, 404, 'application/json', { message: 'Not found' });
      return true;
    }

    const pool = this.poolsByName.get(endpointMatch[1]);
    if (pool === undefined) {
      this.writeJson(response, 404, 'application/json', { message: 'Not found' });
      return true;
    }

    if (method === 'OPTIONS') {
      response.statusCode = 204;
      this.setCorsHeaders(response);
      response.end();
      return true;
    }

    if (method !== 'POST') {
      this.writeJson(response, 404, 'application/json', { message: 'Not found' });
      return true;
    }

    const rawTarget = request.headers['x-amz-target'];
    const target = Array.isArray(rawTarget) ? rawTarget[0] : rawTarget ?? '';
    if (!target.startsWith(COGNITO_TARGET_PREFIX)) {
      const unsupported = cognitoError(
        'UnsupportedOperationException',
        'Missing or unsupported X-Amz-Target header.',
      );
      this.writeOperationResponse(response, unsupported);
      this.deps.authConsole.logRequest({ pathname, operation: 'Unknown', statusCode: 400 });
      return true;
    }

    const operation = target.slice(COGNITO_TARGET_PREFIX.length);
    let body: Record<string, unknown>;
    try {
      const rawBody = await this.readRawBody(request);
      const parsed: unknown = rawBody.trim().length > 0 ? JSON.parse(rawBody) : {};
      if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
        throw new Error('Request body must be a JSON object');
      }
      body = parsed as Record<string, unknown>;
    } catch {
      const badJson = cognitoError('InvalidParameterException', 'Invalid JSON body.');
      this.writeOperationResponse(response, badJson);
      this.deps.authConsole.logRequest({ pathname, operation, statusCode: 400 });
      return true;
    }

    let result: OperationResponse;
    try {
      result = await this.dispatchOperation(pool, operation, body);
    } catch {
      result = {
        statusCode: 500,
        errorType: 'InternalErrorException',
        body: {
          __type: 'InternalErrorException',
          message: 'Local auth server encountered an internal error.',
        },
      };
    }

    this.writeOperationResponse(response, result);
    this.deps.authConsole.logRequest({
      pathname,
      operation,
      statusCode: result.statusCode,
    });
    return true;
  }

  private async dispatchOperation(
    pool: LocalAuthPoolEntry,
    operation: string,
    body: Record<string, unknown>,
  ): Promise<OperationResponse> {
    switch (operation) {
      case 'InitiateAuth':
        return await this.handleInitiateAuth(pool, body);
      case 'RespondToAuthChallenge':
        return await this.handleRespondToAuthChallenge(pool, body);
      case 'SignUp':
        return await this.handleSignUp(pool, body);
      case 'ConfirmSignUp':
        return await this.handleConfirmSignUp(pool, body);
      case 'ResendConfirmationCode':
        return await this.handleResendConfirmationCode(pool, body);
      case 'ForgotPassword':
        return await this.handleForgotPassword(pool, body);
      case 'ConfirmForgotPassword':
        return await this.handleConfirmForgotPassword(pool, body);
      case 'ChangePassword':
        return await this.handleChangePassword(pool, body);
      case 'RevokeToken':
        return await this.handleRevokeToken(pool, body);
      case 'AssociateSoftwareToken':
        return await this.handleAssociateSoftwareToken(pool, body);
      case 'VerifySoftwareToken':
        return await this.handleVerifySoftwareToken(pool, body);
      case 'SetUserMFAPreference':
        return await this.handleSetUserMfaPreference(pool, body);
      default:
        return cognitoError(
          'UnsupportedOperationException',
          `Unsupported operation: ${operation}`,
        );
    }
  }

  private verifyClientId(pool: LocalAuthPoolEntry, body: Record<string, unknown>): OperationResponse | null {
    const clientId = body['ClientId'];
    if (typeof clientId !== 'string' || clientId !== pool.identity.clientId) {
      return cognitoError(
        'ResourceNotFoundException',
        `User pool client ${String(clientId ?? '')} does not exist.`,
      );
    }
    return null;
  }

  private async handleInitiateAuth(
    pool: LocalAuthPoolEntry,
    body: Record<string, unknown>,
  ): Promise<OperationResponse> {
    const clientErr = this.verifyClientId(pool, body);
    if (clientErr !== null) {
      return clientErr;
    }

    const authFlow = body['AuthFlow'];
    const authParams =
      body['AuthParameters'] !== null && typeof body['AuthParameters'] === 'object'
        ? (body['AuthParameters'] as Record<string, unknown>)
        : {};

    if (authFlow === 'USER_PASSWORD_AUTH') {
      return cognitoError(
        'InvalidParameterException',
        'USER_PASSWORD_AUTH flow not enabled for this client',
      );
    }

    if (authFlow === 'USER_SRP_AUTH') {
      const rawUsername = authParams['USERNAME'];
      const rawSrpA = authParams['SRP_A'];
      if (typeof rawUsername !== 'string' || rawUsername.length === 0 || typeof rawSrpA !== 'string' || rawSrpA.length === 0) {
        return cognitoError('InvalidParameterException', 'Missing USERNAME or SRP_A parameter.');
      }

      try {
        const parsedA = CognitoSrpGroup.hexToBigInt(rawSrpA);
        if (parsedA % CognitoSrpGroup.N === 0n) {
          return cognitoError('InvalidParameterException', 'Invalid SRP_A parameter.');
        }
      } catch {
        return cognitoError('InvalidParameterException', 'Invalid SRP_A parameter.');
      }

      const normalizedUsername = userPoolUsername(rawUsername);
      const userOpt = await pool.store.findByEmail(normalizedUsername);
      const nowMs = this.deps.clock.nowMs();

      let saltHex: string;
      let verifierHex: string;
      let knownUser: boolean;
      let sub: string | null;
      let storedUsername: string;

      if (userOpt.isSome()) {
        const user = userOpt.value;
        knownUser = true;
        sub = user.sub;
        storedUsername = user.username;
        saltHex = user.srp.salt;
        verifierHex = user.srp.verifier;
      } else {
        const fake = deriveDeterministicFakeSrpMaterial(pool.identity.userPoolId, normalizedUsername);
        knownUser = false;
        sub = null;
        storedUsername = normalizedUsername;
        saltHex = fake.salt;
        verifierHex = fake.verifier;
      }

      const srpChallenge = await this.deps.srpServer.createChallenge({ verifierHex });
      const saved = await this.deps.stateStore.saveSrpChallenge({
        authDirectory: pool.store.authDirectory,
        knownUser,
        sub,
        username: storedUsername,
        srpAHex: rawSrpA,
        smallBHex: srpChallenge.smallB.toString(16),
        largeBHex: srpChallenge.largeB.toString(16),
        nowMs,
      });

      return cognitoOk({
        ChallengeName: 'PASSWORD_VERIFIER',
        ChallengeParameters: {
          SALT: saltHex,
          SRP_B: srpChallenge.srpBHex,
          SECRET_BLOCK: saved.secretBlockBase64,
          USERNAME: storedUsername,
          USER_ID_FOR_SRP: storedUsername,
        },
      });
    }

    if (authFlow === 'REFRESH_TOKEN_AUTH') {
      const refreshToken = authParams['REFRESH_TOKEN'];
      if (typeof refreshToken !== 'string' || refreshToken.length === 0) {
        return cognitoError('NotAuthorizedException', 'Invalid Refresh Token');
      }
      const nowMs = this.deps.clock.nowMs();
      const tokenRecord = await this.deps.stateStore.findRefreshToken({
        authDirectory: pool.store.authDirectory,
        refreshToken,
        nowMs,
      });
      if (tokenRecord === null) {
        return cognitoError('NotAuthorizedException', 'Invalid Refresh Token');
      }
      const userOpt = await pool.store.findBySub(tokenRecord.sub);
      if (userOpt.isNone() || !userOpt.value.enabled) {
        return cognitoError('NotAuthorizedException', 'User is disabled.');
      }
      const refreshed = await this.deps.tokenIssuer.issueRefreshedTokens({
        identity: pool.identity,
        user: userOpt.value,
        originJti: tokenRecord.originJti,
        authTime: tokenRecord.authTime,
      });
      return cognitoOk({
        AuthenticationResult: {
          IdToken: refreshed.idToken,
          AccessToken: refreshed.accessToken,
          ExpiresIn: refreshed.expiresIn,
          TokenType: refreshed.tokenType,
        },
      });
    }

    return cognitoError('InvalidParameterException', `Unsupported AuthFlow: ${String(authFlow ?? '')}`);
  }

  private async handleRespondToAuthChallenge(
    pool: LocalAuthPoolEntry,
    body: Record<string, unknown>,
  ): Promise<OperationResponse> {
    const clientErr = this.verifyClientId(pool, body);
    if (clientErr !== null) {
      return clientErr;
    }

    const challengeName = body['ChallengeName'];
    const responses =
      body['ChallengeResponses'] !== null && typeof body['ChallengeResponses'] === 'object'
        ? (body['ChallengeResponses'] as Record<string, unknown>)
        : {};
    const nowMs = this.deps.clock.nowMs();

    if (challengeName === 'PASSWORD_VERIFIER') {
      const username = responses['USERNAME'];
      const secretBlock = responses['PASSWORD_CLAIM_SECRET_BLOCK'];
      const signature = responses['PASSWORD_CLAIM_SIGNATURE'];
      const timestamp = responses['TIMESTAMP'];

      if (
        typeof username !== 'string' ||
        typeof secretBlock !== 'string' ||
        typeof signature !== 'string' ||
        typeof timestamp !== 'string'
      ) {
        return cognitoError('NotAuthorizedException', 'Incorrect username or password.');
      }

      const challenge = await this.deps.stateStore.consumeSrpChallenge({
        authDirectory: pool.store.authDirectory,
        secretBlockBase64: secretBlock,
        nowMs,
      });
      if (challenge === null) {
        return cognitoError('NotAuthorizedException', 'Invalid session for the user.');
      }

      const parsedTimestamp = CognitoSrpGroup.parseTimestamp(timestamp);
      if (
        parsedTimestamp === null ||
        Math.abs(nowMs - parsedTimestamp.getTime()) > TIMESTAMP_SKEW_TOLERANCE_MS
      ) {
        return cognitoError('NotAuthorizedException', 'Incorrect username or password.');
      }

      if (!challenge.knownUser || challenge.sub === null) {
        return cognitoError('NotAuthorizedException', 'Incorrect username or password.');
      }

      const userOpt = await pool.store.findBySub(challenge.sub);
      if (userOpt.isNone()) {
        return cognitoError('NotAuthorizedException', 'Incorrect username or password.');
      }
      const user = userOpt.value;
      if (userPoolUsername(username) !== user.username) {
        return cognitoError('NotAuthorizedException', 'Incorrect username or password.');
      }

      const verified = await this.deps.srpServer.verifyPasswordClaim({
        userPoolId: pool.identity.userPoolId,
        userIdForSrp: user.username,
        verifierHex: user.srp.verifier,
        srpAHex: challenge.srpAHex,
        smallB: CognitoSrpGroup.hexToBigInt(challenge.smallBHex),
        largeB: CognitoSrpGroup.hexToBigInt(challenge.largeBHex),
        secretBlockBase64: secretBlock,
        timestamp,
        providedSignature: signature,
      });
      if (!verified) {
        return cognitoError('NotAuthorizedException', 'Incorrect username or password.');
      }

      // Check user state in exact spec order:
      // 1. disabled, 2. unconfirmed, 3. reset required, 4. force change password, 5. MFA, 6. tokens
      if (!user.enabled) {
        return cognitoError('NotAuthorizedException', 'User is disabled.');
      }
      if (user.status === 'UNCONFIRMED') {
        return cognitoError('UserNotConfirmedException', 'User is not confirmed.');
      }
      if (user.status === 'RESET_REQUIRED') {
        return cognitoError('PasswordResetRequiredException', 'Password reset required for the user');
      }
      if (user.status === 'FORCE_CHANGE_PASSWORD') {
        const nextSession = await this.deps.stateStore.saveSessionChallenge({
          authDirectory: pool.store.authDirectory,
          kind: 'NEW_PASSWORD_REQUIRED',
          sub: user.sub,
          username: user.username,
          nowMs,
        });
        return cognitoOk({
          ChallengeName: 'NEW_PASSWORD_REQUIRED',
          Session: nextSession,
          ChallengeParameters: {
            USER_ID_FOR_SRP: user.username,
            requiredAttributes: '[]',
            userAttributes: JSON.stringify(user.attributes),
          },
        });
      }

      return await this.continueWithMfaOrTokens(pool, user, nowMs);
    }

    if (challengeName === 'NEW_PASSWORD_REQUIRED') {
      const sessionId = body['Session'];
      const newPassword = responses['NEW_PASSWORD'];
      if (typeof sessionId !== 'string') {
        return cognitoError('NotAuthorizedException', 'Invalid session for the user, session is expired.');
      }
      const challenge = await this.deps.stateStore.readSessionChallenge({
        authDirectory: pool.store.authDirectory,
        sessionId,
        expectedKind: 'NEW_PASSWORD_REQUIRED',
        nowMs,
      });
      if (challenge === null) {
        return cognitoError('NotAuthorizedException', 'Invalid session for the user, session is expired.');
      }
      if (typeof newPassword !== 'string') {
        return cognitoError('InvalidParameterException', 'Missing NEW_PASSWORD.');
      }
      const policyError = validatePasswordPolicy(newPassword, pool.definition.passwordPolicy);
      if (policyError !== null) {
        return cognitoError('InvalidPasswordException', policyError);
      }

      const userOpt = await pool.store.findBySub(challenge.sub);
      if (userOpt.isNone()) {
        return cognitoError('NotAuthorizedException', 'Invalid session for the user.');
      }
      const srp = await this.deps.verifierFactory.create({
        userPoolId: pool.identity.userPoolId,
        userIdForSrp: userOpt.value.username,
        password: newPassword,
      });
      const updatedUser = await pool.store.saveUser({
        ...userOpt.value,
        srp,
        status: 'CONFIRMED',
      });
      await this.deps.stateStore.deleteChallenge({
        authDirectory: pool.store.authDirectory,
        sessionId,
      });
      return await this.continueWithMfaOrTokens(pool, updatedUser, nowMs);
    }

    if (challengeName === 'SOFTWARE_TOKEN_MFA') {
      const sessionId = body['Session'];
      const totpCode = responses['SOFTWARE_TOKEN_MFA_CODE'];
      if (typeof sessionId !== 'string') {
        return cognitoError('NotAuthorizedException', 'Invalid session for the user, session is expired.');
      }
      const challenge = await this.deps.stateStore.readSessionChallenge({
        authDirectory: pool.store.authDirectory,
        sessionId,
        expectedKind: 'SOFTWARE_TOKEN_MFA',
        nowMs,
      });
      if (challenge === null) {
        return cognitoError('NotAuthorizedException', 'Invalid session for the user, session is expired.');
      }
      const userOpt = await pool.store.findBySub(challenge.sub);
      if (userOpt.isNone() || userOpt.value.totp.state !== 'active') {
        return cognitoError('NotAuthorizedException', 'Invalid session for the user.');
      }
      if (
        typeof totpCode !== 'string' ||
        !this.deps.totp.verifyCode({
          secret: userOpt.value.totp.secret,
          code: totpCode,
          timestampMs: nowMs,
        })
      ) {
        return cognitoError('CodeMismatchException', 'Invalid code or auth state for the user.');
      }
      await this.deps.stateStore.deleteChallenge({
        authDirectory: pool.store.authDirectory,
        sessionId,
      });
      return await this.issueAuthenticatedResponse(pool, userOpt.value, nowMs);
    }

    if (challengeName === 'MFA_SETUP') {
      const sessionId = body['Session'];
      if (typeof sessionId !== 'string') {
        return cognitoError('NotAuthorizedException', 'Invalid session for the user, session is expired.');
      }
      const challenge = await this.deps.stateStore.readSessionChallenge({
        authDirectory: pool.store.authDirectory,
        sessionId,
        expectedKind: 'MFA_SETUP_VERIFIED',
        nowMs,
      });
      if (challenge === null) {
        return cognitoError('NotAuthorizedException', 'Invalid session for the user, session is expired.');
      }
      const userOpt = await pool.store.findBySub(challenge.sub);
      if (userOpt.isNone() || userOpt.value.totp.state !== 'active') {
        return cognitoError('NotAuthorizedException', 'Invalid session for the user.');
      }
      await this.deps.stateStore.deleteChallenge({
        authDirectory: pool.store.authDirectory,
        sessionId,
      });
      return await this.issueAuthenticatedResponse(pool, userOpt.value, nowMs);
    }

    return cognitoError('InvalidParameterException', `Unsupported ChallengeName: ${String(challengeName ?? '')}`);
  }

  private async continueWithMfaOrTokens(
    pool: LocalAuthPoolEntry,
    user: LocalUserPoolUserRecord,
    nowMs: number,
  ): Promise<OperationResponse> {
    if (pool.definition.mfa === 'required' && user.totp.state !== 'active') {
      const nextSession = await this.deps.stateStore.saveSessionChallenge({
        authDirectory: pool.store.authDirectory,
        kind: 'MFA_SETUP',
        sub: user.sub,
        username: user.username,
        nowMs,
      });
      return cognitoOk({
        ChallengeName: 'MFA_SETUP',
        Session: nextSession,
        ChallengeParameters: {
          USER_ID_FOR_SRP: user.username,
          MFAS_CAN_SETUP: '["SOFTWARE_TOKEN_MFA"]',
        },
      });
    }

    if (
      (pool.definition.mfa === 'optional' || pool.definition.mfa === 'required') &&
      user.totp.state === 'active'
    ) {
      const nextSession = await this.deps.stateStore.saveSessionChallenge({
        authDirectory: pool.store.authDirectory,
        kind: 'SOFTWARE_TOKEN_MFA',
        sub: user.sub,
        username: user.username,
        nowMs,
      });
      return cognitoOk({
        ChallengeName: 'SOFTWARE_TOKEN_MFA',
        Session: nextSession,
        ChallengeParameters: {
          USER_ID_FOR_SRP: user.username,
        },
      });
    }

    return await this.issueAuthenticatedResponse(pool, user, nowMs);
  }

  private async issueAuthenticatedResponse(
    pool: LocalAuthPoolEntry,
    user: LocalUserPoolUserRecord,
    nowMs: number,
  ): Promise<OperationResponse> {
    const issued = await this.deps.tokenIssuer.issueInitialTokens({
      identity: pool.identity,
      user,
    });
    await this.deps.stateStore.saveRefreshToken({
      authDirectory: pool.store.authDirectory,
      refreshToken: issued.refreshToken,
      sub: user.sub,
      originJti: issued.originJti,
      authTime: issued.authTime,
      nowMs,
      expiresAtMs: issued.refreshExpiresAtMs,
    });
    return cognitoOk({
      AuthenticationResult: {
        IdToken: issued.idToken,
        AccessToken: issued.accessToken,
        RefreshToken: issued.refreshToken,
        ExpiresIn: issued.expiresIn,
        TokenType: issued.tokenType,
      },
    });
  }

  private async handleSignUp(
    pool: LocalAuthPoolEntry,
    body: Record<string, unknown>,
  ): Promise<OperationResponse> {
    const clientErr = this.verifyClientId(pool, body);
    if (clientErr !== null) {
      return clientErr;
    }

    if (!pool.definition.selfSignUp) {
      return cognitoError(
        'NotAuthorizedException',
        'SignUp is not permitted for this user pool',
      );
    }

    const rawUsername = body['Username'];
    const rawPassword = body['Password'];
    if (typeof rawUsername !== 'string' || rawUsername.length === 0) {
      return cognitoError('InvalidParameterException', 'Username is required.');
    }
    if (typeof rawPassword !== 'string' || rawPassword.length === 0) {
      return cognitoError('InvalidParameterException', 'Password is required.');
    }

    const rawAttrs = Array.isArray(body['UserAttributes']) ? body['UserAttributes'] : [];
    let emailValue: string | undefined;
    let nameValue: string | undefined;

    for (const entry of rawAttrs) {
      if (entry === null || typeof entry !== 'object') {
        continue;
      }
      const attr = entry as Record<string, unknown>;
      const attrName = attr['Name'];
      const attrValue = attr['Value'];
      if (typeof attrName !== 'string' || typeof attrValue !== 'string') {
        continue;
      }
      if (attrName !== 'email' && attrName !== 'name') {
        return cognitoError(
          'NotAuthorizedException',
          'A client attempted to write unauthorized attribute',
        );
      }
      if (attrName === 'email') {
        emailValue = attrValue;
      } else {
        nameValue = attrValue;
      }
    }

    if (emailValue === undefined || emailValue.length === 0) {
      return cognitoError(
        'InvalidParameterException',
        'Attributes did not conform to the schema: email is required.',
      );
    }

    const policyError = validatePasswordPolicy(rawPassword, pool.definition.passwordPolicy);
    if (policyError !== null) {
      return cognitoError('InvalidPasswordException', policyError);
    }

    const normalizedUsername = userPoolUsername(rawUsername);
    const existing = await pool.store.findByEmail(normalizedUsername);
    if (existing.isSome()) {
      return cognitoError(
        'UsernameExistsException',
        'An account with the given email already exists.',
      );
    }

    const srp = await this.deps.verifierFactory.create({
      userPoolId: pool.identity.userPoolId,
      userIdForSrp: normalizedUsername,
      password: rawPassword,
    });

    const confirmationCode = generateSixDigitCode();
    const nowMs = this.deps.clock.nowMs();
    const pendingCode: LocalUserPoolPendingCode = {
      purpose: 'confirm-sign-up',
      codeSha256: sha256Hex(confirmationCode),
      expiresAt: new Date(nowMs + CONFIRMATION_CODE_TTL_MS).toISOString(),
    };

    const normalizedEmail = userPoolUsername(emailValue);
    const attributes: Record<string, string> = {
      email: normalizedEmail,
      email_verified: 'false',
    };
    if (nameValue !== undefined && nameValue.length > 0) {
      attributes.name = nameValue;
    }

    const created = await pool.store.createUser({
      email: normalizedUsername,
      attributes,
      status: 'UNCONFIRMED',
      enabled: true,
      groups: [],
      srp,
      codes: [pendingCode],
      totp: { state: 'none', secret: '' },
      sessions: [],
    });

    this.deps.authConsole.printVerificationCode({
      pool: pool.definition.name,
      email: normalizedUsername,
      code: confirmationCode,
    });

    return cognitoOk({
      UserSub: created.sub,
      UserConfirmed: false,
      CodeDeliveryDetails: {
        AttributeName: 'email',
        DeliveryMedium: 'EMAIL',
        Destination: maskEmail(normalizedEmail),
      },
    });
  }

  private async handleConfirmSignUp(
    pool: LocalAuthPoolEntry,
    body: Record<string, unknown>,
  ): Promise<OperationResponse> {
    const clientErr = this.verifyClientId(pool, body);
    if (clientErr !== null) {
      return clientErr;
    }

    const rawUsername = body['Username'];
    const code = body['ConfirmationCode'];
    if (typeof rawUsername !== 'string' || typeof code !== 'string') {
      return cognitoError('InvalidParameterException', 'Missing Username or ConfirmationCode.');
    }

    const userOpt = await pool.store.findByEmail(userPoolUsername(rawUsername));
    if (userOpt.isNone()) {
      return cognitoError('CodeMismatchException', 'Invalid verification code provided, please try again.');
    }
    const user = userOpt.value;
    if (user.status === 'CONFIRMED') {
      return cognitoError('NotAuthorizedException', 'User cannot be confirmed. Current status is CONFIRMED');
    }

    const pending = user.codes.find((entry) => entry.purpose === 'confirm-sign-up');
    if (pending === undefined) {
      return cognitoError('ExpiredCodeException', 'Invalid code provided, please request a code again.');
    }
    if (Date.parse(pending.expiresAt) < this.deps.clock.nowMs()) {
      return cognitoError('ExpiredCodeException', 'Invalid code provided, please request a code again.');
    }
    if (!constantTimeHexEqual(sha256Hex(code), pending.codeSha256)) {
      return cognitoError('CodeMismatchException', 'Invalid verification code provided, please try again.');
    }

    await pool.store.saveUser({
      ...user,
      status: 'CONFIRMED',
      attributes: {
        ...user.attributes,
        email_verified: 'true',
      },
      codes: user.codes.filter((entry) => entry.purpose !== 'confirm-sign-up'),
    });

    return cognitoOk({});
  }

  private async handleResendConfirmationCode(
    pool: LocalAuthPoolEntry,
    body: Record<string, unknown>,
  ): Promise<OperationResponse> {
    const clientErr = this.verifyClientId(pool, body);
    if (clientErr !== null) {
      return clientErr;
    }

    const rawUsername = body['Username'];
    if (typeof rawUsername !== 'string' || rawUsername.length === 0) {
      return cognitoError('InvalidParameterException', 'Username is required.');
    }
    const normalizedUsername = userPoolUsername(rawUsername);
    const userOpt = await pool.store.findByEmail(normalizedUsername);
    if (userOpt.isNone()) {
      return cognitoOk({
        CodeDeliveryDetails: {
          AttributeName: 'email',
          DeliveryMedium: 'EMAIL',
          Destination: maskEmail(normalizedUsername),
        },
      });
    }

    const user = userOpt.value;
    if (user.status === 'CONFIRMED') {
      return cognitoError('InvalidParameterException', 'User is already confirmed.');
    }

    const code = generateSixDigitCode();
    const pendingCode: LocalUserPoolPendingCode = {
      purpose: 'confirm-sign-up',
      codeSha256: sha256Hex(code),
      expiresAt: new Date(this.deps.clock.nowMs() + CONFIRMATION_CODE_TTL_MS).toISOString(),
    };
    await pool.store.saveUser({
      ...user,
      codes: [
        ...user.codes.filter((entry) => entry.purpose !== 'confirm-sign-up'),
        pendingCode,
      ],
    });
    this.deps.authConsole.printVerificationCode({
      pool: pool.definition.name,
      email: user.username,
      code,
    });
    return cognitoOk({
      CodeDeliveryDetails: {
        AttributeName: 'email',
        DeliveryMedium: 'EMAIL',
        Destination: maskEmail(user.attributes.email ?? user.username),
      },
    });
  }

  private async handleForgotPassword(
    pool: LocalAuthPoolEntry,
    body: Record<string, unknown>,
  ): Promise<OperationResponse> {
    const clientErr = this.verifyClientId(pool, body);
    if (clientErr !== null) {
      return clientErr;
    }

    const rawUsername = body['Username'];
    if (typeof rawUsername !== 'string' || rawUsername.length === 0) {
      return cognitoError('InvalidParameterException', 'Username is required.');
    }
    const normalizedUsername = userPoolUsername(rawUsername);
    const userOpt = await pool.store.findByEmail(normalizedUsername);

    if (
      userOpt.isSome() &&
      userOpt.value.enabled &&
      (userOpt.value.status === 'CONFIRMED' || userOpt.value.status === 'RESET_REQUIRED')
    ) {
      const user = userOpt.value;
      const code = generateSixDigitCode();
      const pendingCode: LocalUserPoolPendingCode = {
        purpose: 'reset-password',
        codeSha256: sha256Hex(code),
        expiresAt: new Date(this.deps.clock.nowMs() + PASSWORD_RESET_CODE_TTL_MS).toISOString(),
      };
      await pool.store.saveUser({
        ...user,
        codes: [
          ...user.codes.filter((entry) => entry.purpose !== 'reset-password'),
          pendingCode,
        ],
      });
      this.deps.authConsole.printPasswordResetCode({
        pool: pool.definition.name,
        email: user.username,
        code,
      });
    }

    return cognitoOk({
      CodeDeliveryDetails: {
        AttributeName: 'email',
        DeliveryMedium: 'EMAIL',
        Destination: maskEmail(normalizedUsername),
      },
    });
  }

  private async handleConfirmForgotPassword(
    pool: LocalAuthPoolEntry,
    body: Record<string, unknown>,
  ): Promise<OperationResponse> {
    const clientErr = this.verifyClientId(pool, body);
    if (clientErr !== null) {
      return clientErr;
    }

    const rawUsername = body['Username'];
    const code = body['ConfirmationCode'];
    const newPassword = body['Password'];
    if (
      typeof rawUsername !== 'string' ||
      typeof code !== 'string' ||
      typeof newPassword !== 'string'
    ) {
      return cognitoError('InvalidParameterException', 'Missing required password reset parameter.');
    }

    const policyError = validatePasswordPolicy(newPassword, pool.definition.passwordPolicy);
    if (policyError !== null) {
      return cognitoError('InvalidPasswordException', policyError);
    }

    const userOpt = await pool.store.findByEmail(userPoolUsername(rawUsername));
    if (userOpt.isNone()) {
      return cognitoError('CodeMismatchException', 'Invalid verification code provided, please try again.');
    }
    const user = userOpt.value;
    const pending = user.codes.find((entry) => entry.purpose === 'reset-password');
    if (pending === undefined || Date.parse(pending.expiresAt) < this.deps.clock.nowMs()) {
      return cognitoError('ExpiredCodeException', 'Invalid code provided, please request a code again.');
    }
    if (!constantTimeHexEqual(sha256Hex(code), pending.codeSha256)) {
      return cognitoError('CodeMismatchException', 'Invalid verification code provided, please try again.');
    }

    const srp = await this.deps.verifierFactory.create({
      userPoolId: pool.identity.userPoolId,
      userIdForSrp: user.username,
      password: newPassword,
    });
    await pool.store.saveUser({
      ...user,
      srp,
      status: 'CONFIRMED',
      codes: user.codes.filter((entry) => entry.purpose !== 'reset-password'),
    });

    return cognitoOk({});
  }

  private async authenticateAccessToken(
    pool: LocalAuthPoolEntry,
    accessToken: unknown,
  ): Promise<{ readonly user: LocalUserPoolUserRecord } | { readonly error: OperationResponse }> {
    if (typeof accessToken !== 'string' || accessToken.length === 0) {
      return { error: cognitoError('NotAuthorizedException', 'Invalid Access Token') };
    }
    const verified = await this.deps.tokenIssuer.verifyAccessToken({
      identity: pool.identity,
      accessToken,
    });
    if (verified === null) {
      return { error: cognitoError('NotAuthorizedException', 'Invalid Access Token') };
    }
    const live = await this.deps.stateStore.hasLiveOriginJti({
      authDirectory: pool.store.authDirectory,
      originJti: verified.originJti,
      nowMs: this.deps.clock.nowMs(),
    });
    if (!live) {
      return { error: cognitoError('NotAuthorizedException', 'Access Token has been revoked') };
    }
    const userOpt = await pool.store.findBySub(verified.sub);
    if (userOpt.isNone() || !userOpt.value.enabled) {
      return { error: cognitoError('NotAuthorizedException', 'User is disabled.') };
    }
    return { user: userOpt.value };
  }

  private async handleChangePassword(
    pool: LocalAuthPoolEntry,
    body: Record<string, unknown>,
  ): Promise<OperationResponse> {
    const auth = await this.authenticateAccessToken(pool, body['AccessToken']);
    if ('error' in auth) {
      return auth.error;
    }
    const user = auth.user;
    const previousPassword = body['PreviousPassword'];
    const proposedPassword = body['ProposedPassword'];
    if (typeof previousPassword !== 'string' || typeof proposedPassword !== 'string') {
      return cognitoError('InvalidParameterException', 'Missing PreviousPassword or ProposedPassword.');
    }

    // Verify PreviousPassword against stored SRP verifier using a throwaway client ephemeral.
    const ephemeral = this.deps.srpClient.startSession();
    const challenge = await this.deps.srpServer.createChallenge({ verifierHex: user.srp.verifier });
    const secretBlockBase64 = randomBytes(32).toString('base64');
    const timestamp = CognitoSrpGroup.formatTimestamp(new Date(this.deps.clock.nowMs()));
    const claim = await this.deps.srpClient.computePasswordClaim({
      userPoolId: pool.identity.userPoolId,
      userIdForSrp: user.username,
      password: previousPassword,
      ephemeral,
      srpBHex: challenge.srpBHex,
      saltHex: user.srp.salt,
      secretBlockBase64,
      timestamp,
    });
    const matched = await this.deps.srpServer.verifyPasswordClaim({
      userPoolId: pool.identity.userPoolId,
      userIdForSrp: user.username,
      verifierHex: user.srp.verifier,
      srpAHex: ephemeral.srpAHex,
      smallB: challenge.smallB,
      largeB: challenge.largeB,
      secretBlockBase64,
      timestamp,
      providedSignature: claim.signature,
    });
    if (!matched) {
      return cognitoError('NotAuthorizedException', 'Incorrect username or password.');
    }

    const policyError = validatePasswordPolicy(proposedPassword, pool.definition.passwordPolicy);
    if (policyError !== null) {
      return cognitoError('InvalidPasswordException', policyError);
    }

    const nextSrp = await this.deps.verifierFactory.create({
      userPoolId: pool.identity.userPoolId,
      userIdForSrp: user.username,
      password: proposedPassword,
    });
    await pool.store.saveUser({
      ...user,
      srp: nextSrp,
    });
    return cognitoOk({});
  }

  private async handleRevokeToken(
    pool: LocalAuthPoolEntry,
    body: Record<string, unknown>,
  ): Promise<OperationResponse> {
    const clientErr = this.verifyClientId(pool, body);
    if (clientErr !== null) {
      return clientErr;
    }
    const token = body['Token'];
    if (typeof token === 'string' && token.length > 0) {
      await this.deps.stateStore.revokeRefreshToken({
        authDirectory: pool.store.authDirectory,
        refreshToken: token,
      });
    }
    return cognitoOk({});
  }

  private async handleAssociateSoftwareToken(
    pool: LocalAuthPoolEntry,
    body: Record<string, unknown>,
  ): Promise<OperationResponse> {
    if (pool.definition.mfa === 'off') {
      return cognitoError(
        'SoftwareTokenMFANotFoundException',
        'Software token MFA is not enabled for this user pool.',
      );
    }

    const nowMs = this.deps.clock.nowMs();
    const sessionId = body['Session'];
    if (typeof sessionId === 'string') {
      const challenge = await this.deps.stateStore.readSessionChallenge({
        authDirectory: pool.store.authDirectory,
        sessionId,
        expectedKind: 'MFA_SETUP',
        nowMs,
      });
      if (challenge === null) {
        return cognitoError('NotAuthorizedException', 'Invalid session for the user, session is expired.');
      }
      const userOpt = await pool.store.findBySub(challenge.sub);
      if (userOpt.isNone()) {
        return cognitoError('NotAuthorizedException', 'Invalid session for the user.');
      }
      const secret = this.deps.totp.generateSecret();
      await pool.store.saveUser({
        ...userOpt.value,
        totp: { state: 'pending', secret },
      });
      await this.deps.stateStore.deleteChallenge({
        authDirectory: pool.store.authDirectory,
        sessionId,
      });
      const nextSession = await this.deps.stateStore.saveSessionChallenge({
        authDirectory: pool.store.authDirectory,
        kind: 'MFA_SETUP_ASSOCIATED',
        sub: userOpt.value.sub,
        username: userOpt.value.username,
        nowMs,
      });
      return cognitoOk({
        SecretCode: secret,
        Session: nextSession,
      });
    }

    const auth = await this.authenticateAccessToken(pool, body['AccessToken']);
    if ('error' in auth) {
      return auth.error;
    }
    const secret = this.deps.totp.generateSecret();
    await pool.store.saveUser({
      ...auth.user,
      totp: { state: 'pending', secret },
    });
    return cognitoOk({ SecretCode: secret });
  }

  private async handleVerifySoftwareToken(
    pool: LocalAuthPoolEntry,
    body: Record<string, unknown>,
  ): Promise<OperationResponse> {
    if (pool.definition.mfa === 'off') {
      return cognitoError(
        'SoftwareTokenMFANotFoundException',
        'Software token MFA is not enabled for this user pool.',
      );
    }

    const userCode = body['UserCode'];
    if (typeof userCode !== 'string') {
      return cognitoError('EnableSoftwareTokenMFAException', 'Code mismatch and fail enable software token MFA');
    }
    const nowMs = this.deps.clock.nowMs();
    const sessionId = body['Session'];

    if (typeof sessionId === 'string') {
      const challenge = await this.deps.stateStore.readSessionChallenge({
        authDirectory: pool.store.authDirectory,
        sessionId,
        expectedKind: 'MFA_SETUP_ASSOCIATED',
        nowMs,
      });
      if (challenge === null) {
        return cognitoError('NotAuthorizedException', 'Invalid session for the user, session is expired.');
      }
      const userOpt = await pool.store.findBySub(challenge.sub);
      if (userOpt.isNone() || userOpt.value.totp.secret.length === 0) {
        return cognitoError('EnableSoftwareTokenMFAException', 'Code mismatch and fail enable software token MFA');
      }
      if (
        !this.deps.totp.verifyCode({
          secret: userOpt.value.totp.secret,
          code: userCode,
          timestampMs: nowMs,
        })
      ) {
        return cognitoError('EnableSoftwareTokenMFAException', 'Code mismatch and fail enable software token MFA');
      }
      await pool.store.saveUser({
        ...userOpt.value,
        totp: { state: 'active', secret: userOpt.value.totp.secret },
      });
      await this.deps.stateStore.deleteChallenge({
        authDirectory: pool.store.authDirectory,
        sessionId,
      });
      const nextSession = await this.deps.stateStore.saveSessionChallenge({
        authDirectory: pool.store.authDirectory,
        kind: 'MFA_SETUP_VERIFIED',
        sub: userOpt.value.sub,
        username: userOpt.value.username,
        nowMs,
      });
      return cognitoOk({
        Status: 'SUCCESS',
        Session: nextSession,
      });
    }

    const auth = await this.authenticateAccessToken(pool, body['AccessToken']);
    if ('error' in auth) {
      return auth.error;
    }
    if (auth.user.totp.secret.length === 0) {
      return cognitoError('EnableSoftwareTokenMFAException', 'Code mismatch and fail enable software token MFA');
    }
    if (
      !this.deps.totp.verifyCode({
        secret: auth.user.totp.secret,
        code: userCode,
        timestampMs: nowMs,
      })
    ) {
      return cognitoError('EnableSoftwareTokenMFAException', 'Code mismatch and fail enable software token MFA');
    }
    await pool.store.saveUser({
      ...auth.user,
      totp: { state: 'active', secret: auth.user.totp.secret },
    });
    return cognitoOk({ Status: 'SUCCESS' });
  }

  private async handleSetUserMfaPreference(
    pool: LocalAuthPoolEntry,
    body: Record<string, unknown>,
  ): Promise<OperationResponse> {
    const auth = await this.authenticateAccessToken(pool, body['AccessToken']);
    if ('error' in auth) {
      return auth.error;
    }
    const settings =
      body['SoftwareTokenMfaSettings'] !== null &&
      typeof body['SoftwareTokenMfaSettings'] === 'object'
        ? (body['SoftwareTokenMfaSettings'] as Record<string, unknown>)
        : {};
    const enabled = settings['Enabled'];

    if (enabled === false) {
      if (pool.definition.mfa === 'required') {
        return cognitoError(
          'InvalidParameterException',
          'Cannot disable MFA when MFA is required for the user pool.',
        );
      }
      await pool.store.saveUser({
        ...auth.user,
        totp: { state: 'none', secret: '' },
      });
      return cognitoOk({});
    }

    if (enabled === true) {
      if (pool.definition.mfa === 'off') {
        return cognitoError(
          'SoftwareTokenMFANotFoundException',
          'Software token MFA is not enabled for this user pool.',
        );
      }
      if (auth.user.totp.state !== 'active') {
        return cognitoError(
          'InvalidParameterException',
          'User does not have a verified software token.',
        );
      }
      return cognitoOk({});
    }

    return cognitoOk({});
  }

  private async readRawBody(request: http.IncomingMessage): Promise<string> {
    const chunks: Uint8Array[] = [];
    await new Promise<void>((resolve, reject) => {
      request.on('data', (chunk: Uint8Array) => {
        chunks.push(chunk);
      });
      request.once('end', () => {
        resolve();
      });
      request.once('error', (error) => {
        reject(error);
      });
    });
    return Buffer.concat(chunks).toString('utf8');
  }

  private setCorsHeaders(response: http.ServerResponse): void {
    response.setHeader('Access-Control-Allow-Origin', '*');
    response.setHeader('Access-Control-Allow-Methods', 'POST, GET, OPTIONS');
    response.setHeader(
      'Access-Control-Allow-Headers',
      'Content-Type, X-Amz-Target, X-Amz-User-Agent, Cache-Control, Authorization',
    );
  }

  private writeOperationResponse(response: http.ServerResponse, result: OperationResponse): void {
    if (result.errorType !== undefined) {
      response.setHeader('x-amzn-errortype', result.errorType);
    }
    this.writeJson(response, result.statusCode, COGNITO_CONTENT_TYPE, result.body);
  }

  private writeJson(
    response: http.ServerResponse,
    statusCode: number,
    contentType: string,
    body: unknown,
  ): void {
    response.statusCode = statusCode;
    response.setHeader('Content-Type', contentType);
    this.setCorsHeaders(response);
    response.end(JSON.stringify(body));
  }
}
