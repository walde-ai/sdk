import * as crypto from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';

import { IdTokenUserMapper } from '@/sdk/domain/entities/auth/walde-user';
import type { CloudApiAuthRule } from '@/sdk/domain/entities/cloud-api-auth-rule';
import { WaldeUserAttribute } from '@/sdk/domain/entities/user-attribute';
import { WaldeUserGroup } from '@/sdk/domain/entities/user-group';
import { WaldeUserPool } from '@/sdk/domain/entities/user-pool';
import { UserPoolDefinitionReader } from '@/sdk/domain/entities/user-pool-definition-reader';
import type {
  IUserPoolConfigSource,
  RuntimeUserPoolConfig,
} from '@/sdk/domain/ports/out/user-pool-config-source';
import type {
  IUserPoolKeySource,
  JsonWebKeyMaterial,
} from '@/sdk/domain/ports/out/user-pool-key-source';
import { CognitoJwksKeySource } from '@/sdk/infra/adapters/auth/cognito-jwks-key-source';
import { NodeJwtVerifier } from '@/sdk/infra/adapters/auth/node-jwt-verifier';
import { AuthenticateApiCaller } from '../authenticate-api-caller';

class UsersUserPool extends WaldeUserPool {
  static readonly default = true;
  static readonly groups = {
    admin: WaldeUserGroup.group(),
    editor: WaldeUserGroup.group(),
  };
  static readonly attributes = {
    companyName: WaldeUserAttribute.string(),
    plan: WaldeUserAttribute.string().optional(),
  };
}

class StaffUserPool extends WaldeUserPool {
  static readonly groups = {
    support: WaldeUserGroup.group(),
  };
}

function generateRsaKeyPair(kid: string): {
  readonly privateKey: crypto.KeyObject;
  readonly jwk: JsonWebKeyMaterial;
} {
  const { privateKey, publicKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const exported = publicKey.export({ format: 'jwk' }) as Record<string, unknown>;
  return {
    privateKey,
    jwk: {
      kty: String(exported['kty']),
      kid,
      use: 'sig',
      alg: 'RS256',
      n: String(exported['n']),
      e: String(exported['e']),
    },
  };
}

function signJwt(params: {
  readonly header: Record<string, unknown>;
  readonly payload: Record<string, unknown>;
  readonly privateKey: crypto.KeyObject;
}): string {
  const headerB64 = Buffer.from(JSON.stringify(params.header), 'utf8').toString('base64url');
  const payloadB64 = Buffer.from(JSON.stringify(params.payload), 'utf8').toString('base64url');
  const signingInput = `${headerB64}.${payloadB64}`;
  const sig = crypto.sign('RSA-SHA256', Buffer.from(signingInput, 'utf8'), params.privateKey);
  return `${signingInput}.${sig.toString('base64url')}`;
}

describe('AuthenticateApiCaller', () => {
  const reader = new UserPoolDefinitionReader();
  const usersDef = reader.fromClass(UsersUserPool);
  const staffDef = reader.fromClass(StaffUserPool);
  const poolsByName = new Map([
    [usersDef.name, usersDef],
    [staffDef.name, staffDef],
  ]);

  const usersKey = generateRsaKeyPair('users-kid-1');
  const staffKey = generateRsaKeyPair('staff-kid-1');
  const otherKey = generateRsaKeyPair('users-kid-1');

  const usersConfig: RuntimeUserPoolConfig = {
    name: 'users',
    userPoolId: 'eu-central-1_users123',
    region: 'eu-central-1',
    issuer: 'https://cognito-idp.eu-central-1.amazonaws.com/eu-central-1_users123',
    clientId: 'users-client-1',
  };
  const staffConfig: RuntimeUserPoolConfig = {
    name: 'staff',
    userPoolId: 'eu-central-1_staff123',
    region: 'eu-central-1',
    issuer: 'https://cognito-idp.eu-central-1.amazonaws.com/eu-central-1_staff123',
    clientId: 'staff-client-1',
  };

  const configSource: IUserPoolConfigSource = {
    getPool(name: string): RuntimeUserPoolConfig {
      if (name === 'users') {
        return usersConfig;
      }
      if (name === 'staff') {
        return staffConfig;
      }
      throw new Error(`Unknown pool ${name}`);
    },
  };

  const keySource: IUserPoolKeySource = {
    async getKey({ issuer, kid }) {
      if (issuer === usersConfig.issuer && kid === usersKey.jwk.kid) {
        return usersKey.jwk;
      }
      if (issuer === staffConfig.issuer && kid === staffKey.jwk.kid) {
        return staffKey.jwk;
      }
      return null;
    },
  };

  const NOW = 1_700_000_000;

  const requiredUsersRule: CloudApiAuthRule = {
    mode: 'required',
    branches: [{ pool: 'users', rule: 'signed-in', values: [] }],
  };

  const optionalUsersRule: CloudApiAuthRule = {
    mode: 'optional',
    branches: [{ pool: 'users', rule: 'signed-in', values: [] }],
  };

  function validPayload(overrides: Record<string, unknown> = {}): Record<string, unknown> {
    return {
      sub: 'sub-1',
      email: 'ada@example.com',
      email_verified: true,
      'cognito:username': 'ada@example.com',
      'cognito:groups': ['admin'],
      'custom:companyName': 'Acme',
      iss: usersConfig.issuer,
      aud: usersConfig.clientId,
      token_use: 'id',
      iat: NOW - 10,
      exp: NOW + 3600,
      ...overrides,
    };
  }

  function makeAuthenticator(overrideKeySource?: IUserPoolKeySource, nowFn?: () => number): AuthenticateApiCaller {
    return new AuthenticateApiCaller(
      configSource,
      overrideKeySource ?? keySource,
      new NodeJwtVerifier(),
      new IdTokenUserMapper(),
      nowFn ?? (() => NOW),
    );
  }

  it('authenticates a valid Bearer token, case-insensitive scheme, and bare token', async () => {
    const token = signJwt({
      header: { alg: 'RS256', kid: 'users-kid-1' },
      payload: validPayload(),
      privateKey: usersKey.privateKey,
    });
    const auth = makeAuthenticator();

    for (const header of [`Bearer ${token}`, `bearer ${token}`, `BEARER ${token}`, token]) {
      const result = await auth.execute({
        rule: requiredUsersRule,
        authorizationHeader: header,
        poolsByName,
        apiClassName: 'GetCart',
      });
      expect(result.outcome).toBe('authenticated');
      if (result.outcome === 'authenticated') {
        expect(result.user.id).toBe('sub-1');
        expect(result.user.pool).toBe('users');
      }
    }
  });

  it('allows anonymous requests on optional rules and rejects missing tokens on required rules', async () => {
    const auth = makeAuthenticator();
    const anon = await auth.execute({
      rule: optionalUsersRule,
      authorizationHeader: undefined,
      poolsByName,
      apiClassName: 'GetCatalog',
    });
    expect(anon.outcome).toBe('anonymous');

    const missing = await auth.execute({
      rule: requiredUsersRule,
      authorizationHeader: undefined,
      poolsByName,
      apiClassName: 'GetCart',
    });
    expect(missing.outcome).toBe('unauthenticated');
  });

  it('fails each verification step individually', async () => {
    const auth = makeAuthenticator();

    // 1. Malformed token (not 3 segments / non-JSON)
    expect(
      (
        await auth.execute({
          rule: requiredUsersRule,
          authorizationHeader: 'Bearer not-a-jwt',
          poolsByName,
          apiClassName: 'GetCart',
        })
      ).outcome,
    ).toBe('unauthenticated');

    // 2. Non-RS256 alg
    const hs256 = signJwt({
      header: { alg: 'HS256', kid: 'users-kid-1' },
      payload: validPayload(),
      privateKey: usersKey.privateKey,
    });
    expect(
      (
        await auth.execute({
          rule: requiredUsersRule,
          authorizationHeader: `Bearer ${hs256}`,
          poolsByName,
          apiClassName: 'GetCart',
        })
      ).outcome,
    ).toBe('unauthenticated');

    // 2b. Unknown kid
    const unknownKid = signJwt({
      header: { alg: 'RS256', kid: 'unknown-kid' },
      payload: validPayload(),
      privateKey: usersKey.privateKey,
    });
    expect(
      (
        await auth.execute({
          rule: requiredUsersRule,
          authorizationHeader: `Bearer ${unknownKid}`,
          poolsByName,
          apiClassName: 'GetCart',
        })
      ).outcome,
    ).toBe('unauthenticated');

    // 3. Valid token from ANOTHER pool of the same site
    const staffToken = signJwt({
      header: { alg: 'RS256', kid: 'staff-kid-1' },
      payload: validPayload({ iss: staffConfig.issuer, aud: staffConfig.clientId }),
      privateKey: staffKey.privateKey,
    });
    expect(
      (
        await auth.execute({
          rule: requiredUsersRule,
          authorizationHeader: `Bearer ${staffToken}`,
          poolsByName,
          apiClassName: 'GetCart',
        })
      ).outcome,
    ).toBe('unauthenticated');

    // 4. Bad signature (signed by another key with same kid)
    const badSig = signJwt({
      header: { alg: 'RS256', kid: 'users-kid-1' },
      payload: validPayload(),
      privateKey: otherKey.privateKey,
    });
    expect(
      (
        await auth.execute({
          rule: requiredUsersRule,
          authorizationHeader: `Bearer ${badSig}`,
          poolsByName,
          apiClassName: 'GetCart',
        })
      ).outcome,
    ).toBe('unauthenticated');

    // 5a. Access token instead of ID token
    const accessToken = signJwt({
      header: { alg: 'RS256', kid: 'users-kid-1' },
      payload: validPayload({ token_use: 'access' }),
      privateKey: usersKey.privateKey,
    });
    expect(
      (
        await auth.execute({
          rule: requiredUsersRule,
          authorizationHeader: `Bearer ${accessToken}`,
          poolsByName,
          apiClassName: 'GetCart',
        })
      ).outcome,
    ).toBe('unauthenticated');

    // 5b. Wrong audience
    const wrongAud = signJwt({
      header: { alg: 'RS256', kid: 'users-kid-1' },
      payload: validPayload({ aud: 'some-other-client' }),
      privateKey: usersKey.privateKey,
    });
    expect(
      (
        await auth.execute({
          rule: requiredUsersRule,
          authorizationHeader: `Bearer ${wrongAud}`,
          poolsByName,
          apiClassName: 'GetCart',
        })
      ).outcome,
    ).toBe('unauthenticated');
  });

  it('refuses a token of another issuer whose audience and signature are right, and asks for no key', async () => {
    const getKey = vi.fn(async () => otherKey.jwk);
    const token = signJwt({
      header: { alg: 'RS256', kid: 'users-kid-1' },
      payload: validPayload({ iss: 'https://cognito-idp.eu-central-1.amazonaws.com/eu-central-1_other123' }),
      privateKey: otherKey.privateKey,
    });

    const result = await makeAuthenticator({ getKey }).execute({
      rule: requiredUsersRule,
      authorizationHeader: `Bearer ${token}`,
      poolsByName,
      apiClassName: 'GetCart',
    });

    expect(result).toEqual({
      outcome: 'unauthenticated',
      reason: 'unknown-issuer',
      authOutcome: 'unauthenticated:unknown-issuer',
    });
    expect(getKey).not.toHaveBeenCalled();
  });

  it('enforces strict exp and 60-second leeway on iat and nbf', async () => {
    const auth = makeAuthenticator();

    // exp === now fails (strictly greater required)
    const expiredExact = signJwt({
      header: { alg: 'RS256', kid: 'users-kid-1' },
      payload: validPayload({ exp: NOW }),
      privateKey: usersKey.privateKey,
    });
    expect(
      (
        await auth.execute({
          rule: requiredUsersRule,
          authorizationHeader: `Bearer ${expiredExact}`,
          poolsByName,
          apiClassName: 'GetCart',
        })
      ).outcome,
    ).toBe('unauthenticated');

    // iat = now + 60 passes, iat = now + 61 fails
    const iatAtEdge = signJwt({
      header: { alg: 'RS256', kid: 'users-kid-1' },
      payload: validPayload({ iat: NOW + 60 }),
      privateKey: usersKey.privateKey,
    });
    expect(
      (
        await auth.execute({
          rule: requiredUsersRule,
          authorizationHeader: `Bearer ${iatAtEdge}`,
          poolsByName,
          apiClassName: 'GetCart',
        })
      ).outcome,
    ).toBe('authenticated');

    const iatPastEdge = signJwt({
      header: { alg: 'RS256', kid: 'users-kid-1' },
      payload: validPayload({ iat: NOW + 61 }),
      privateKey: usersKey.privateKey,
    });
    expect(
      (
        await auth.execute({
          rule: requiredUsersRule,
          authorizationHeader: `Bearer ${iatPastEdge}`,
          poolsByName,
          apiClassName: 'GetCart',
        })
      ).outcome,
    ).toBe('unauthenticated');

    // nbf = now + 60 passes, nbf = now + 61 fails
    const nbfAtEdge = signJwt({
      header: { alg: 'RS256', kid: 'users-kid-1' },
      payload: validPayload({ nbf: NOW + 60 }),
      privateKey: usersKey.privateKey,
    });
    expect(
      (
        await auth.execute({
          rule: requiredUsersRule,
          authorizationHeader: `Bearer ${nbfAtEdge}`,
          poolsByName,
          apiClassName: 'GetCart',
        })
      ).outcome,
    ).toBe('authenticated');

    const nbfPastEdge = signJwt({
      header: { alg: 'RS256', kid: 'users-kid-1' },
      payload: validPayload({ nbf: NOW + 61 }),
      privateKey: usersKey.privateKey,
    });
    expect(
      (
        await auth.execute({
          rule: requiredUsersRule,
          authorizationHeader: `Bearer ${nbfPastEdge}`,
          poolsByName,
          apiClassName: 'GetCart',
        })
      ).outcome,
    ).toBe('unauthenticated');
  });

  it('refetches JWKS on unknown kid only after the 60-second cooldown', async () => {
    const rotatedKey = generateRsaKeyPair('users-kid-2');
    let nowMs = 10_000;
    let activeKeys = [usersKey.jwk];
    const fetchFn = vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({ keys: activeKeys }),
    }));
    const jwksSource = new CognitoJwksKeySource({ fetchFn, nowMs: () => nowMs });
    const auth = makeAuthenticator(jwksSource);

    // First call populates cache with users-kid-1
    const t1 = signJwt({
      header: { alg: 'RS256', kid: 'users-kid-1' },
      payload: validPayload(),
      privateKey: usersKey.privateKey,
    });
    expect(
      (await auth.execute({ rule: requiredUsersRule, authorizationHeader: `Bearer ${t1}`, poolsByName, apiClassName: 'GetCart' }))
        .outcome,
    ).toBe('authenticated');
    expect(fetchFn).toHaveBeenCalledTimes(1);

    // Rotate key before 60s elapsed -> does NOT refetch
    activeKeys = [usersKey.jwk, rotatedKey.jwk];
    nowMs += 30_000;
    const t2 = signJwt({
      header: { alg: 'RS256', kid: 'users-kid-2' },
      payload: validPayload(),
      privateKey: rotatedKey.privateKey,
    });
    expect(
      (await auth.execute({ rule: requiredUsersRule, authorizationHeader: `Bearer ${t2}`, poolsByName, apiClassName: 'GetCart' }))
        .outcome,
    ).toBe('unauthenticated');
    expect(fetchFn).toHaveBeenCalledTimes(1);

    // Advance past 60s -> refetches once and verifies
    nowMs += 30_000;
    expect(
      (await auth.execute({ rule: requiredUsersRule, authorizationHeader: `Bearer ${t2}`, poolsByName, apiClassName: 'GetCart' }))
        .outcome,
    ).toBe('authenticated');
    expect(fetchFn).toHaveBeenCalledTimes(2);
  });
});
