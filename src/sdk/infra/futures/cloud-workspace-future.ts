import { Future, Result, err } from '@/std';
import {
  FindLegacyStoreAccess,
  type LegacyStoreAccessFinding,
} from '@/sdk/domain/interactors/workspace/find-legacy-store-access';

export interface CloudWorkspaceParams {
  /** Absolute path to the workspace root (contains walde.json). */
  readonly path: string;
}

/**
 * Navigation future returned by `WaldeWorkspaceFuture.cloud({ path })`.
 * Exposes `legacyAccess()`, which yields {@link LegacyAccessFuture}.
 * Resolving it directly is a usage error.
 */
export class CloudWorkspaceFuture extends Future<void, never> {
  constructor(
    private readonly interactor: FindLegacyStoreAccess,
    private readonly params: CloudWorkspaceParams,
  ) {
    super({ parent: undefined as never });
  }

  legacyAccess(): LegacyAccessFuture {
    return new LegacyAccessFuture(this.interactor, this.params);
  }

  async resolve(): Promise<Result<void, string>> {
    return err('Call .cloud({ path }).legacyAccess().resolve() to inspect cloud code for legacy store access.');
  }
}

/**
 * Terminal future for scanning `dev/cloud/src` for legacy store access usage.
 */
export class LegacyAccessFuture extends Future<LegacyStoreAccessFinding[], never> {
  constructor(
    private readonly interactor: FindLegacyStoreAccess,
    private readonly params: CloudWorkspaceParams,
  ) {
    super({ parent: undefined as never });
  }

  async resolve(): Promise<Result<LegacyStoreAccessFinding[], string>> {
    return await this.interactor.execute({ targetPath: this.params.path });
  }
}
