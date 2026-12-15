import {
  createSign,
  createVerify,
  randomBytes,
  randomUUID,
} from 'crypto';

import type { IClock } from '@/sdk/domain/ports/out/clock';
import type { LocalUserPoolUserRecord } from '../local-user-pool-store';
import type { LocalSigningKeyMaterial, LocalSigningKeys } from './local-signing-keys';
import type { LocalUserPoolIdentity } from './local-user-pool-identity';

export const LOCAL_TOKEN_LIFETIME_SECONDS = 3600;
export const LOCAL_REFRESH_TOKEN_LIFETIME_SECONDS = 30 * 24 * 60 * 60;
const ACCESS_TOKEN_SCOPE = 'aws.cognito.signin.user.admin';

export interface IssuedSessionTokens {
  readonly idToken: string;
  readonly accessToken: string;
  readonly refreshToken: string;
  readonly expiresIn: number;
  readonly tokenType: 'Bearer';
  readonly originJti: string;
  readonly authTime: number;
  readonly refreshExpiresAtMs: number;
}

export interface IssuedRefreshedTokens {
  readonly idToken: string;
  readonly accessToken: string;
  readonly expiresIn: number;
  readonly tokenType: 'Bearer';
}

export interface VerifiedLocalAccessToken {
  readonly sub: string;
  readonly username: string;
  readonly originJti: string;
  readonly exp: number;
}

function encodeJsonBase64Url(value: unknown): string {
  return Buffer.from(JSON.stringify(value), 'utf8').toString('base64url');
}

function signRs256Jwt(
  key: LocalSigningKeyMaterial,
  payload: Record<string, unknown>,
): string {
  const headerSegment = encodeJsonBase64Url({
    alg: 'RS256',
    kid: key.kid,
  });
  const payloadSegment = encodeJsonBase64Url(payload);
  const signingInput = `${headerSegment}.${payloadSegment}`;
  const signer = createSign('RSA-SHA256');
  signer.update(signingInput);
  signer.end();
  const signatureSegment = signer.sign(key.privateKey).toString('base64url');
  return `${signingInput}.${signatureSegment}`;
}

/**
 * Signs Cognito-shaped RS256 ID and access JWTs with `LocalSigningKeys`,
 * mints `local.` refresh tokens, and verifies local access tokens.
 */
export class LocalTokenIssuer {
  constructor(
    private readonly signingKeys: LocalSigningKeys,
    private readonly clock: IClock,
  ) {}

  async issueInitialTokens(params: {
    readonly identity: LocalUserPoolIdentity;
    readonly user: LocalUserPoolUserRecord;
  }): Promise<IssuedSessionTokens> {
    const nowMs = this.clock.nowMs();
    const authTime = Math.floor(nowMs / 1000);
    const originJti = randomUUID();

    const pair = await this.issueTokenPair({
      identity: params.identity,
      user: params.user,
      originJti,
      authTime,
      iat: authTime,
    });

    const refreshToken = `local.${randomBytes(48).toString('base64url')}`;
    const refreshExpiresAtMs = nowMs + LOCAL_REFRESH_TOKEN_LIFETIME_SECONDS * 1000;

    return {
      idToken: pair.idToken,
      accessToken: pair.accessToken,
      refreshToken,
      expiresIn: LOCAL_TOKEN_LIFETIME_SECONDS,
      tokenType: 'Bearer',
      originJti,
      authTime,
      refreshExpiresAtMs,
    };
  }

  async issueRefreshedTokens(params: {
    readonly identity: LocalUserPoolIdentity;
    readonly user: LocalUserPoolUserRecord;
    readonly originJti: string;
    readonly authTime: number;
  }): Promise<IssuedRefreshedTokens> {
    const iat = Math.floor(this.clock.nowMs() / 1000);
    const pair = await this.issueTokenPair({
      identity: params.identity,
      user: params.user,
      originJti: params.originJti,
      authTime: params.authTime,
      iat,
    });

    return {
      idToken: pair.idToken,
      accessToken: pair.accessToken,
      expiresIn: LOCAL_TOKEN_LIFETIME_SECONDS,
      tokenType: 'Bearer',
    };
  }

  async verifyAccessToken(params: {
    readonly identity: LocalUserPoolIdentity;
    readonly accessToken: string;
  }): Promise<VerifiedLocalAccessToken | null> {
    const segments = params.accessToken.split('.');
    if (segments.length !== 3) {
      return null;
    }

    let header: Record<string, unknown>;
    let payload: Record<string, unknown>;
    try {
      header = JSON.parse(Buffer.from(segments[0], 'base64url').toString('utf8')) as Record<string, unknown>;
      payload = JSON.parse(Buffer.from(segments[1], 'base64url').toString('utf8')) as Record<string, unknown>;
    } catch {
      return null;
    }

    if (header['alg'] !== 'RS256' || typeof header['kid'] !== 'string') {
      return null;
    }

    const accessKey = await this.signingKeys.getSigningKey(params.identity.poolName, 'access');
    if (header['kid'] !== accessKey.kid) {
      return null;
    }

    const signingInput = `${segments[0]}.${segments[1]}`;
    const signature = Buffer.from(segments[2], 'base64url');
    const verifier = createVerify('RSA-SHA256');
    verifier.update(signingInput);
    verifier.end();
    if (!verifier.verify(accessKey.publicKey, signature)) {
      return null;
    }

    const nowSec = Math.floor(this.clock.nowMs() / 1000);
    if (
      payload['token_use'] !== 'access' ||
      payload['iss'] !== params.identity.issuer ||
      payload['client_id'] !== params.identity.clientId ||
      typeof payload['sub'] !== 'string' ||
      typeof payload['username'] !== 'string' ||
      typeof payload['origin_jti'] !== 'string' ||
      typeof payload['exp'] !== 'number' ||
      payload['exp'] <= nowSec
    ) {
      return null;
    }

    return {
      sub: payload['sub'],
      username: payload['username'],
      originJti: payload['origin_jti'],
      exp: payload['exp'],
    };
  }

  private async issueTokenPair(params: {
    readonly identity: LocalUserPoolIdentity;
    readonly user: LocalUserPoolUserRecord;
    readonly originJti: string;
    readonly authTime: number;
    readonly iat: number;
  }): Promise<{ readonly idToken: string; readonly accessToken: string }> {
    const { identity, user, originJti, authTime, iat } = params;
    const exp = iat + LOCAL_TOKEN_LIFETIME_SECONDS;
    const eventId = randomUUID();

    const idKey = await this.signingKeys.getSigningKey(identity.poolName, 'id');
    const accessKey = await this.signingKeys.getSigningKey(identity.poolName, 'access');

    const idClaims: Record<string, unknown> = {
      sub: user.sub,
      iss: identity.issuer,
      aud: identity.clientId,
      token_use: 'id',
      auth_time: authTime,
      exp,
      iat,
      jti: randomUUID(),
      origin_jti: originJti,
      event_id: eventId,
      'cognito:username': user.username,
      email: user.attributes.email ?? user.username,
      email_verified: user.attributes.email_verified === 'true',
    };

    if (user.groups.length > 0) {
      idClaims['cognito:groups'] = [...user.groups];
    }
    if (typeof user.attributes.name === 'string' && user.attributes.name.length > 0) {
      idClaims['name'] = user.attributes.name;
    }
    for (const [attrKey, attrValue] of Object.entries(user.attributes)) {
      if (attrKey.startsWith('custom:')) {
        idClaims[attrKey] = attrValue;
      }
    }

    const accessClaims: Record<string, unknown> = {
      sub: user.sub,
      iss: identity.issuer,
      client_id: identity.clientId,
      origin_jti: originJti,
      event_id: eventId,
      token_use: 'access',
      scope: ACCESS_TOKEN_SCOPE,
      auth_time: authTime,
      exp,
      iat,
      jti: randomUUID(),
      username: user.username,
    };
    if (user.groups.length > 0) {
      accessClaims['cognito:groups'] = [...user.groups];
    }

    return {
      idToken: signRs256Jwt(idKey, idClaims),
      accessToken: signRs256Jwt(accessKey, accessClaims),
    };
  }
}
