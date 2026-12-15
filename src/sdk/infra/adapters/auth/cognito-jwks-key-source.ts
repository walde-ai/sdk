import { WaldeUnexpectedError } from '@/sdk/domain/errors';
import type {
  IUserPoolKeySource,
  JsonWebKeyMaterial,
} from '@/sdk/domain/ports/out/user-pool-key-source';

const REFETCH_COOLDOWN_MS = 60_000;

interface CachedIssuerKeys {
  readonly keysByKid: ReadonlyMap<string, JsonWebKeyMaterial>;
  readonly fetchedAtMs: number;
}

export interface CognitoJwksKeySourceDeps {
  readonly fetchFn: (
    input: string,
    init?: RequestInit,
  ) => Promise<{
    readonly ok: boolean;
    readonly status: number;
    json(): Promise<unknown>;
  }>;
  readonly nowMs: () => number;
}

/**
 * Fetches and caches Cognito JWKS documents (`<issuer>/.well-known/jwks.json`)
 * per issuer for the lifetime of the Lambda container. An unknown `kid`
 * triggers at most one refetch per issuer per 60 seconds. Any fetch or parse
 * failure throws `WaldeUnexpectedError` so the handler answers HTTP 500.
 */
export class CognitoJwksKeySource implements IUserPoolKeySource {
  private readonly cache = new Map<string, CachedIssuerKeys>();

  constructor(private readonly deps: CognitoJwksKeySourceDeps) {}

  async getKey(params: {
    readonly poolName: string;
    readonly issuer: string;
    readonly kid: string;
  }): Promise<JsonWebKeyMaterial | null> {
    const { poolName, issuer, kid } = params;
    const cached = this.cache.get(issuer);
    if (cached !== undefined) {
      const existing = cached.keysByKid.get(kid);
      if (existing !== undefined) {
        return existing;
      }
      if (this.deps.nowMs() - cached.fetchedAtMs < REFETCH_COOLDOWN_MS) {
        return null;
      }
    }

    const refreshed = await this.fetchKeySet(poolName, issuer);
    this.cache.set(issuer, refreshed);
    return refreshed.keysByKid.get(kid) ?? null;
  }

  private async fetchKeySet(poolName: string, issuer: string): Promise<CachedIssuerKeys> {
    const url = `${issuer.replace(/\/$/, '')}/.well-known/jwks.json`;
    const failureMessage = `The keys of the user pool '${poolName}' could not be read.`;

    let response: {
      readonly ok: boolean;
      readonly status: number;
      json(): Promise<unknown>;
    };
    try {
      response = await this.deps.fetchFn(url, { method: 'GET' });
    } catch (error) {
      throw new WaldeUnexpectedError(
        failureMessage,
        error instanceof Error ? error : new Error(String(error)),
      );
    }

    if (!response.ok) {
      throw new WaldeUnexpectedError(
        failureMessage,
        new Error(`JWKS endpoint returned HTTP ${response.status}`),
      );
    }

    let body: unknown;
    try {
      body = await response.json();
    } catch (error) {
      throw new WaldeUnexpectedError(
        failureMessage,
        error instanceof Error ? error : new Error(String(error)),
      );
    }

    if (
      body === null ||
      typeof body !== 'object' ||
      !Array.isArray((body as { keys?: unknown }).keys)
    ) {
      throw new WaldeUnexpectedError(
        failureMessage,
        new Error('JWKS document did not contain a keys array'),
      );
    }

    const keysByKid = new Map<string, JsonWebKeyMaterial>();
    for (const entry of (body as { keys: unknown[] }).keys) {
      if (entry === null || typeof entry !== 'object') {
        continue;
      }
      const jwk = entry as Record<string, unknown>;
      if (typeof jwk['kid'] === 'string' && typeof jwk['kty'] === 'string') {
        keysByKid.set(jwk['kid'], {
          kty: jwk['kty'],
          kid: jwk['kid'],
          use: typeof jwk['use'] === 'string' ? jwk['use'] : undefined,
          alg: typeof jwk['alg'] === 'string' ? jwk['alg'] : undefined,
          n: typeof jwk['n'] === 'string' ? jwk['n'] : undefined,
          e: typeof jwk['e'] === 'string' ? jwk['e'] : undefined,
        });
      }
    }

    return {
      keysByKid,
      fetchedAtMs: this.deps.nowMs(),
    };
  }
}
