import { none, some } from '@/std';
import type { ApiCallerState } from '@/sdk/domain/entities/api-caller-slot';
import { IdTokenUserMapper, type WaldeUser } from '@/sdk/domain/entities/auth/walde-user';
import {
  type CloudApiAuthRule,
  cloudApiAuthPools,
} from '@/sdk/domain/entities/cloud-api-auth-rule';
import type { UserPoolDefinition } from '@/sdk/domain/entities/user-pool-definition';
import type { IJwtVerifier } from '@/sdk/domain/ports/out/jwt-verifier';
import type { IUserPoolConfigSource } from '@/sdk/domain/ports/out/user-pool-config-source';
import type { IUserPoolKeySource } from '@/sdk/domain/ports/out/user-pool-key-source';

const CLOCK_SKEW_LEEWAY_SECONDS = 60;
const BASE64URL_SEGMENT_PATTERN = /^[A-Za-z0-9_-]+$/;
const BASE64_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

export interface AuthenticateApiCallerInput {
  readonly rule: CloudApiAuthRule;
  readonly authorizationHeader: string | undefined;
  readonly poolsByName: ReadonlyMap<string, UserPoolDefinition>;
  readonly apiClassName: string;
}

export type AuthenticateApiCallerOutcome =
  | {
      readonly outcome: 'public';
      readonly callerState: ApiCallerState;
      readonly authOutcome: 'public';
    }
  | {
      readonly outcome: 'anonymous';
      readonly callerState: ApiCallerState;
      readonly authOutcome: 'anonymous';
    }
  | {
      readonly outcome: 'authenticated';
      readonly user: WaldeUser<string>;
      readonly callerState: ApiCallerState;
      readonly authOutcome: 'authenticated';
    }
  | {
      readonly outcome: 'unauthenticated';
      readonly reason: string;
      readonly authOutcome: string;
    };

function decodeBase64UrlJsonObject(segment: string): Record<string, unknown> | null {
  if (segment.length === 0 || !BASE64URL_SEGMENT_PATTERN.test(segment)) {
    return null;
  }
  const normalized = segment.replace(/-/g, '+').replace(/_/g, '/');
  const padLength = (4 - (normalized.length % 4)) % 4;
  if (padLength === 3) {
    return null;
  }
  const padded = normalized + '='.repeat(padLength);

  const bytes: number[] = [];
  for (let i = 0; i < padded.length; i += 4) {
    const c0 = BASE64_ALPHABET.indexOf(padded[i]);
    const c1 = BASE64_ALPHABET.indexOf(padded[i + 1]);
    const c2 = padded[i + 2] === '=' ? -1 : BASE64_ALPHABET.indexOf(padded[i + 2]);
    const c3 = padded[i + 3] === '=' ? -1 : BASE64_ALPHABET.indexOf(padded[i + 3]);
    if (
      c0 === -1 ||
      c1 === -1 ||
      (padded[i + 2] !== '=' && c2 === -1) ||
      (padded[i + 3] !== '=' && c3 === -1)
    ) {
      return null;
    }
    bytes.push((c0 << 2) | (c1 >> 4));
    if (c2 !== -1) {
      bytes.push(((c1 & 0x0f) << 4) | (c2 >> 2));
    }
    if (c3 !== -1) {
      bytes.push(((c2 & 0x03) << 6) | c3);
    }
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(new TextDecoder().decode(new Uint8Array(bytes)));
  } catch {
    return null;
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return null;
  }
  return parsed as Record<string, unknown>;
}

function extractRawToken(
  authorizationHeader: string | undefined,
): { readonly kind: 'absent' } | { readonly kind: 'invalid-scheme' } | { readonly kind: 'token'; readonly token: string } {
  if (authorizationHeader === undefined) {
    return { kind: 'absent' };
  }
  const trimmed = authorizationHeader.trim();
  if (trimmed.length === 0) {
    return { kind: 'absent' };
  }
  const match = /^(\S+)\s+(.+)$/.exec(trimmed);
  if (match !== null) {
    if (match[1].toLowerCase() !== 'bearer') {
      return { kind: 'invalid-scheme' };
    }
    const token = match[2].trim();
    if (token.length === 0) {
      return { kind: 'absent' };
    }
    return { kind: 'token', token };
  }
  return { kind: 'token', token: trimmed };
}

function unauthenticated(reason: string): AuthenticateApiCallerOutcome {
  return {
    outcome: 'unauthenticated',
    reason,
    authOutcome: `unauthenticated:${reason}`,
  };
}

/**
 * Verifies the caller's ID token against the Cloud API's normalized auth rule
 * using the configured pool metadata, JWKS key source, and RS256 verifier.
 *
 * Verification order matches Contracts:
 * 1. Three base64url segments with JSON header & payload
 * 2. Header `alg === 'RS256'` and non-empty `kid`
 * 3. Payload `iss` matches a pool named by the rule (before fetching keys)
 * 4. Signature verifies with the issuer's JWK for `kid`
 * 5. `token_use === 'id'` and `aud === pool.clientId`
 * 6. Strict `exp > now`; `iat` and optional `nbf` within `now + 60` seconds
 */
export class AuthenticateApiCaller {
  constructor(
    private readonly configSource: IUserPoolConfigSource,
    private readonly keySource: IUserPoolKeySource,
    private readonly jwtVerifier: IJwtVerifier,
    private readonly userMapper: IdTokenUserMapper,
    private readonly nowSeconds: () => number,
  ) {}

  async execute(input: AuthenticateApiCallerInput): Promise<AuthenticateApiCallerOutcome> {
    const { rule, authorizationHeader, poolsByName, apiClassName } = input;

    if (rule.mode === 'public') {
      return {
        outcome: 'public',
        callerState: { kind: 'public', apiClassName },
        authOutcome: 'public',
      };
    }

    const extracted = extractRawToken(authorizationHeader);
    if (extracted.kind === 'absent') {
      if (rule.mode === 'optional') {
        return {
          outcome: 'anonymous',
          callerState: { kind: 'optional', user: none() },
          authOutcome: 'anonymous',
        };
      }
      if (rule.mode === 'required') {
        return unauthenticated('no-token');
      }
      throw new Error(`Unexpected auth mode: ${String(rule.mode)}`);
    }

    if (extracted.kind === 'invalid-scheme') {
      return unauthenticated('invalid-scheme');
    }

    // 1. Three base64url segments with JSON header and payload.
    const segments = extracted.token.split('.');
    if (segments.length !== 3 || !BASE64URL_SEGMENT_PATTERN.test(segments[2])) {
      return unauthenticated('malformed-token');
    }
    const header = decodeBase64UrlJsonObject(segments[0]);
    const payload = decodeBase64UrlJsonObject(segments[1]);
    if (header === null || payload === null) {
      return unauthenticated('malformed-token');
    }

    // 2. Header alg === RS256 and non-empty kid.
    if (header['alg'] !== 'RS256') {
      return unauthenticated('invalid-alg');
    }
    const kid = header['kid'];
    if (typeof kid !== 'string' || kid.length === 0) {
      return unauthenticated('missing-kid');
    }

    // 3. Payload iss matches a pool named by this API's rule (resolved before
    // fetching keys so untrusted issuers never trigger network requests).
    const iss = payload['iss'];
    if (typeof iss !== 'string' || iss.length === 0) {
      return unauthenticated('unknown-issuer');
    }

    const allowedPoolNames = cloudApiAuthPools(rule);
    let matchedPoolName: string | null = null;
    let matchedClientId: string | null = null;
    for (const poolName of allowedPoolNames) {
      const runtimeConfig = this.configSource.getPool(poolName);
      if (runtimeConfig.issuer === iss) {
        matchedPoolName = poolName;
        matchedClientId = runtimeConfig.clientId;
        break;
      }
    }

    if (matchedPoolName === null || matchedClientId === null) {
      return unauthenticated('unknown-issuer');
    }

    const poolDefinition = poolsByName.get(matchedPoolName);
    if (poolDefinition === undefined) {
      return unauthenticated('unknown-pool');
    }

    // 2b. Look up kid in the matched issuer's key set. Fetch failures throw
    // (producing HTTP 500); a missing kid returns null (producing HTTP 401).
    const jwk = await this.keySource.getKey({
      poolName: matchedPoolName,
      issuer: iss,
      kid,
    });
    if (jwk === null) {
      return unauthenticated('unknown-kid');
    }

    // 4. Verify RS256 signature.
    const signatureValid = this.jwtVerifier.verifyRs256({
      signingInput: `${segments[0]}.${segments[1]}`,
      signatureBase64Url: segments[2],
      jwk,
    });
    if (!signatureValid) {
      return unauthenticated('invalid-signature');
    }

    // 5. token_use === 'id' and aud === pool.clientId.
    if (payload['token_use'] !== 'id') {
      return unauthenticated('invalid-token-use');
    }
    if (payload['aud'] !== matchedClientId) {
      return unauthenticated('invalid-audience');
    }

    // 6. Strict exp > now; iat and optional nbf <= now + 60s.
    const now = this.nowSeconds();
    const exp = payload['exp'];
    if (typeof exp !== 'number' || !Number.isFinite(exp) || exp <= now) {
      return unauthenticated('token-expired');
    }
    const iat = payload['iat'];
    if (
      typeof iat !== 'number' ||
      !Number.isFinite(iat) ||
      iat > now + CLOCK_SKEW_LEEWAY_SECONDS
    ) {
      return unauthenticated('invalid-iat');
    }
    if (payload['nbf'] !== undefined) {
      const nbf = payload['nbf'];
      if (
        typeof nbf !== 'number' ||
        !Number.isFinite(nbf) ||
        nbf > now + CLOCK_SKEW_LEEWAY_SECONDS
      ) {
        return unauthenticated('invalid-nbf');
      }
    }

    // Build the frozen WaldeUser. Missing/invalid required claims throw
    // WaldeUnexpectedError so the handler responds with HTTP 500.
    const user = this.userMapper.fromClaimsForDefinition({
      claims: payload,
      definition: poolDefinition,
    }) as unknown as WaldeUser<string>;

    const callerState: ApiCallerState =
      rule.mode === 'optional'
        ? { kind: 'optional', user: some(user) }
        : { kind: 'authenticated', user };

    return {
      outcome: 'authenticated',
      user,
      callerState,
      authOutcome: 'authenticated',
    };
  }
}
