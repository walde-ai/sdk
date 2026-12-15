import { Result, err } from '@/std';
import { ScaffoldStore } from '@/sdk/domain/interactors/workspace/scaffold-store';
import { Future } from '@/std';

export interface StoreWorkspaceParams {
  /** The store's PascalCase name, with or without the `Store` suffix (`Leads` or `LeadsStore`). */
  name: string;
  /** Absolute path to the project root (contains walde.json) */
  path: string;
}

/**
 * Navigation future returned by `WaldeWorkspaceFuture.store({ name, path })`.
 * It holds the interactor and the two parameters and exposes `scaffold()`,
 * which yields the terminal {@link ScaffoldStoreFuture}. Resolving it
 * directly is a usage error: callers must `.scaffold()` first.
 */
export class StoreWorkspaceFuture extends Future<void, never> {
  constructor(
    private readonly interactor: ScaffoldStore,
    private readonly params: StoreWorkspaceParams,
  ) {
    super({ parent: undefined as never });
  }

  scaffold(): ScaffoldStoreFuture {
    return new ScaffoldStoreFuture(this.interactor, this.params);
  }

  async resolve(): Promise<Result<void, string>> {
    return err('Call .store({ name, path }).scaffold().resolve() to scaffold a store.');
  }
}

/**
 * Terminal future for scaffolding a store: resolves to `Result<void, string>`,
 * the error side naming the file when it exists.
 */
export class ScaffoldStoreFuture extends Future<void, never> {
  constructor(
    private readonly interactor: ScaffoldStore,
    private readonly params: StoreWorkspaceParams,
  ) {
    super({ parent: undefined as never });
  }

  async resolve(): Promise<Result<void, string>> {
    return await this.interactor.execute({ name: this.params.name, targetPath: this.params.path });
  }
}
