import { IdTokenUserMapper } from '@/sdk/domain/entities/auth/walde-user';
import type { IAuthRefreshLock } from '@/sdk/domain/ports/out/auth-refresh-lock';
import type { IAuthSessionStore } from '@/sdk/domain/ports/out/auth-session-store';
import type { IClock } from '@/sdk/domain/ports/out/clock';
import type { IUserPoolIdentityProvider } from '@/sdk/domain/ports/out/user-pool-identity-provider';
import type { IUserPoolManifestReader } from '@/sdk/domain/ports/out/user-pool-manifest-reader';
import type { IUserPoolSessionRegistry } from '@/sdk/domain/ports/out/user-pool-session';
import { UserPoolSession } from './user-pool-session';

const DEFAULT_POOL_KEY = '__default__';

export interface UserPoolSessionRegistryParams {
  readonly manifestReader: IUserPoolManifestReader;
  readonly identityProvider: IUserPoolIdentityProvider;
  readonly sessionStore: IAuthSessionStore;
  readonly refreshLock: IAuthRefreshLock;
  readonly clock: IClock;
  readonly userMapper: IdTokenUserMapper;
}

/**
 * Holds one `UserPoolSession` per pool selector per `WaldeFuture`.
 * Also serves as the package-internal seam through which Part 4's
 * `ResolveSessionTokens` obtains fresh session tokens.
 */
export class UserPoolSessionRegistry implements IUserPoolSessionRegistry {
  private readonly sessions = new Map<string, UserPoolSession>();

  constructor(private readonly params: UserPoolSessionRegistryParams) {}

  sessionFor(poolSelector: string | undefined): UserPoolSession {
    const key = poolSelector === undefined ? DEFAULT_POOL_KEY : poolSelector;
    const existing = this.sessions.get(key);
    if (existing !== undefined) {
      return existing;
    }

    const created = new UserPoolSession({
      poolSelector,
      manifestReader: this.params.manifestReader,
      identityProvider: this.params.identityProvider,
      sessionStore: this.params.sessionStore,
      refreshLock: this.params.refreshLock,
      clock: this.params.clock,
      userMapper: this.params.userMapper,
    });
    this.sessions.set(key, created);
    return created;
  }
}
