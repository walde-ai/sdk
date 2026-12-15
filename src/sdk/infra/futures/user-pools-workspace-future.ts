import { Future, Result, err } from '@/std';
import type { SiteUserPool } from '@/sdk/domain/entities/site-user-pool';
import { WaldeConfigurationError, type WaldeError } from '@/sdk/domain/errors';
import { SyncUserPoolRegistries } from '@/sdk/domain/interactors/workspace/sync-user-pool-registries';

export interface UserPoolsWorkspaceParams {
  /** Absolute path to the project root (contains walde.json). */
  readonly path: string;
}

/**
 * Navigation future returned by `WaldeWorkspaceFuture.userPools({ path })`.
 * Exposes `.sync()` (evaluate + regenerate both registries) and `.list()`
 * (evaluate without writing registries).
 */
export class UserPoolsWorkspaceFuture extends Future<void, never> {
  constructor(
    private readonly interactor: SyncUserPoolRegistries,
    private readonly params: UserPoolsWorkspaceParams,
  ) {
    super({ parent: undefined as never });
  }

  sync(): SyncUserPoolRegistriesFuture {
    return new SyncUserPoolRegistriesFuture(this.interactor, this.params);
  }

  list(): ListLocalUserPoolsFuture {
    return new ListLocalUserPoolsFuture(this.interactor, this.params);
  }

  async resolve(): Promise<Result<void, WaldeError>> {
    return err(
      new WaldeConfigurationError(
        'Call .userPools({ path }).sync().resolve() or .userPools({ path }).list().resolve().',
      ),
    );
  }
}

/**
 * Terminal future for evaluating local user pools and regenerating both type registries.
 */
export class SyncUserPoolRegistriesFuture extends Future<SiteUserPool[], never> {
  constructor(
    private readonly interactor: SyncUserPoolRegistries,
    private readonly params: UserPoolsWorkspaceParams,
  ) {
    super({ parent: undefined as never });
  }

  async resolve(): Promise<Result<SiteUserPool[], WaldeError>> {
    return await this.interactor.execute({
      targetPath: this.params.path,
      writeRegistries: true,
    });
  }
}

/**
 * Terminal future for evaluating local user pools without modifying registries.
 */
export class ListLocalUserPoolsFuture extends Future<SiteUserPool[], never> {
  constructor(
    private readonly interactor: SyncUserPoolRegistries,
    private readonly params: UserPoolsWorkspaceParams,
  ) {
    super({ parent: undefined as never });
  }

  async resolve(): Promise<Result<SiteUserPool[], WaldeError>> {
    return await this.interactor.execute({
      targetPath: this.params.path,
      writeRegistries: false,
    });
  }
}
