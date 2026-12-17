import { type Result, err, ok } from '@/std';
import { WaldeConfigurationError, type WaldeError } from '@/sdk/domain/errors';
import type { UserPoolConfig } from '@/sdk/domain/entities/auth/user-pool-config';
import { IdTokenUserMapper } from '@/sdk/domain/entities/auth/walde-user';
import type { IBrowserNavigator } from '@/sdk/domain/ports/out/browser-navigator';
import type { IClock } from '@/sdk/domain/ports/out/clock';
import type { IOAuthTokenExchanger, OAuthCodeExchange } from '@/sdk/domain/ports/out/oauth-token-exchanger';
import type { IOAuthTransactionStore, OAuthTransaction } from '@/sdk/domain/ports/out/oauth-transaction-store';
import type {
  AuthTokensResponse,
  IUserPoolIdentityProvider,
} from '@/sdk/domain/ports/out/user-pool-identity-provider';
import type { IUserPoolManifestReader } from '@/sdk/domain/ports/out/user-pool-manifest-reader';
import { InProcessAuthRefreshLock } from '@/sdk/infra/adapters/auth/in-process-auth-refresh-lock';
import { MemoryAuthSessionStore } from '@/sdk/infra/adapters/auth/memory-auth-session-store';
import { UserPoolSessionRegistry } from '@/sdk/infra/adapters/auth/user-pool-session-registry';

export const GOOGLE_POOL: UserPoolConfig = {
  name: 'members',
  default: true,
  userPoolId: 'eu-west-1_Members',
  clientId: 'members-client',
  region: 'eu-west-1',
  endpoint: 'https://cognito-idp.eu-west-1.amazonaws.com/',
  attributes: [],
  federation: [
    {
      provider: 'google',
      authorizeUrl: 'https://w-site-1a2b3c4d.auth.eu-west-1.amazoncognito.com/oauth2/authorize',
      tokenUrl: 'https://w-site-1a2b3c4d.auth.eu-west-1.amazoncognito.com/oauth2/token',
      callbackPath: '/auth/callback',
    },
  ],
};

export const PASSWORD_POOL: UserPoolConfig = { ...GOOGLE_POOL, name: 'staff', default: false, federation: [] };

export function fakeManifestReader(pools: readonly UserPoolConfig[]): IUserPoolManifestReader {
  const resolve = (name: string | undefined): Result<UserPoolConfig, WaldeError> => {
    const pool = pools.find((candidate) => (name === undefined ? candidate.default : candidate.name === name));
    return pool === undefined
      ? err(new WaldeConfigurationError(`User pool "${name ?? 'default'}" is not deployed on this site.`))
      : ok(pool);
  };
  return {
    read: async () => ok({ pools, apis: {} }),
    resolvePool: async (name) => resolve(name),
    peekManifest: () => ({ pools, apis: {} }),
  };
}

export class FakeTransactionStore implements IOAuthTransactionStore {
  readonly entries = new Map<string, OAuthTransaction>();

  constructor(private readonly isAvailable = true) {}

  available(): boolean {
    return this.isAvailable;
  }

  save(poolName: string, transaction: OAuthTransaction): void {
    this.entries.set(poolName, transaction);
  }

  read(poolName: string): OAuthTransaction | null {
    return this.entries.get(poolName) ?? null;
  }

  delete(poolName: string): void {
    this.entries.delete(poolName);
  }
}

export class FakeNavigator implements IBrowserNavigator {
  readonly navigations: string[] = [];

  constructor(public url: string | null) {}

  currentUrl(): string | null {
    return this.url;
  }

  navigate(url: string): void {
    this.navigations.push(url);
  }
}

export class FakeTokenExchanger implements IOAuthTokenExchanger {
  readonly calls: OAuthCodeExchange[] = [];

  constructor(private readonly answer: Result<AuthTokensResponse, WaldeError>) {}

  async exchange(params: OAuthCodeExchange): Promise<Result<AuthTokensResponse, WaldeError>> {
    this.calls.push(params);
    return this.answer;
  }
}

export function makeFakeJwt(claims: Record<string, unknown>): string {
  const header = Buffer.from(JSON.stringify({ alg: 'RS256', kid: 'k1' })).toString('base64url');
  const payload = Buffer.from(JSON.stringify(claims)).toString('base64url');
  return `${header}.${payload}.sig`;
}

export const FIXED_NOW_MS = Date.UTC(2026, 11, 17, 10, 42, 0);

export const FIXED_CLOCK: IClock = {
  nowMs: () => FIXED_NOW_MS,
  schedule: () => () => {},
};

export function makeSessionRegistry(
  reader: IUserPoolManifestReader,
  sessionStore = new MemoryAuthSessionStore(),
): { readonly registry: UserPoolSessionRegistry; readonly sessionStore: MemoryAuthSessionStore } {
  const registry = new UserPoolSessionRegistry({
    manifestReader: reader,
    identityProvider: {} as IUserPoolIdentityProvider,
    sessionStore,
    refreshLock: new InProcessAuthRefreshLock(),
    clock: FIXED_CLOCK,
    userMapper: new IdTokenUserMapper(),
  });
  return { registry, sessionStore };
}
