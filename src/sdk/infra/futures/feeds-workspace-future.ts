import { Future, Result, err } from '@/std';
import { WaldeConfigurationError, type WaldeError } from '@/sdk/domain/errors';
import type { SyncFeedsRegistries } from '@/sdk/domain/interactors/workspace/sync-feeds-registries';
import type { CloudFeedDescriptor } from '@/sdk/domain/ports/out/cloud-descriptor-runner';

export interface FeedsWorkspaceParams {
  /** Absolute path to the project root (contains walde.json). */
  readonly path: string;
}

/**
 * Navigation future of `MakeWaldeWorkspace().feeds({ path })`: `.sync()`
 * evaluates the feed files and regenerates the two registries
 * `walde.feed('<name>')` is typed from.
 */
export class FeedsWorkspaceFuture extends Future<void, never> {
  constructor(
    private readonly interactor: SyncFeedsRegistries,
    private readonly params: FeedsWorkspaceParams,
  ) {
    super({ parent: undefined as never });
  }

  sync(): SyncFeedsRegistriesFuture {
    return new SyncFeedsRegistriesFuture(this.interactor, this.params);
  }

  async resolve(): Promise<Result<void, WaldeError>> {
    return err(new WaldeConfigurationError('Call .feeds({ path }).sync().resolve().'));
  }
}

/** Terminal future of the evaluation: the feeds sorted by name. */
export class SyncFeedsRegistriesFuture extends Future<CloudFeedDescriptor[], never> {
  constructor(
    private readonly interactor: SyncFeedsRegistries,
    private readonly params: FeedsWorkspaceParams,
  ) {
    super({ parent: undefined as never });
  }

  async resolve(): Promise<Result<CloudFeedDescriptor[], WaldeError>> {
    return await this.interactor.execute({ targetPath: this.params.path });
  }
}
