import { Future, Result, err } from '@/std';
import { WaldeConfigurationError, type WaldeError } from '@/sdk/domain/errors';
import { SyncCaseCategoriesRegistry } from '@/sdk/domain/interactors/workspace/sync-case-categories-registry';

export interface CaseCategoriesWorkspaceParams {
  /** Absolute path to the project root (contains walde.json). */
  readonly path: string;
}

/**
 * Navigation future of `MakeWaldeWorkspace().caseCategories({ path })`:
 * `.sync()` regenerates the registry that the categories of
 * `this.context.case` are typed from.
 */
export class CaseCategoriesWorkspaceFuture extends Future<void, never> {
  constructor(
    private readonly interactor: SyncCaseCategoriesRegistry,
    private readonly params: CaseCategoriesWorkspaceParams,
  ) {
    super({ parent: undefined as never });
  }

  sync(): SyncCaseCategoriesRegistryFuture {
    return new SyncCaseCategoriesRegistryFuture(this.interactor, this.params);
  }

  async resolve(): Promise<Result<void, WaldeError>> {
    return err(new WaldeConfigurationError('Call .caseCategories({ path }).sync().resolve().'));
  }
}

/** Terminal future of the sync. */
export class SyncCaseCategoriesRegistryFuture extends Future<void, never> {
  constructor(
    private readonly interactor: SyncCaseCategoriesRegistry,
    private readonly params: CaseCategoriesWorkspaceParams,
  ) {
    super({ parent: undefined as never });
  }

  async resolve(): Promise<Result<void, WaldeError>> {
    return await this.interactor.execute({ targetPath: this.params.path });
  }
}
