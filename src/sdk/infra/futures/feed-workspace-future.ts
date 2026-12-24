import { Future, type Result, err } from '@/std';
import type { ScaffoldFeed, ScaffoldFeedAudience, ScaffoldedFeed } from '@/sdk/domain/interactors/workspace/scaffold-feed';

export interface FeedWorkspaceParams {
  /** The feed's PascalCase class name (`OrderStatus`). */
  readonly name: string;
  /** Absolute path to the project root (contains walde.json). */
  readonly path: string;
  /** Who may listen: `{ kind: 'public' }`, or `{ kind: 'pool', name }` for the signed-in users of a pool of the project. */
  readonly audience: ScaffoldFeedAudience;
  /** The names of the feed's parameters, each a text; empty for a feed without parameters. */
  readonly params: readonly string[];
}

/** Navigation future of `MakeWaldeWorkspace().feed({ name, path, audience, params })`: `.scaffold()` writes the feed file. */
export class FeedWorkspaceFuture extends Future<void, never> {
  constructor(private readonly interactor: ScaffoldFeed, private readonly params: FeedWorkspaceParams) {
    super({ parent: undefined as never });
  }

  scaffold(): ScaffoldFeedFuture {
    return new ScaffoldFeedFuture(this.interactor, this.params);
  }

  async resolve(): Promise<Result<void, string>> {
    return err('Call .feed({ name, path, audience, params }).scaffold().resolve() to scaffold a feed.');
  }
}

/** Terminal future of the scaffold: the file and class written, or the refusal's sentence. */
export class ScaffoldFeedFuture extends Future<ScaffoldedFeed, never> {
  constructor(private readonly interactor: ScaffoldFeed, private readonly params: FeedWorkspaceParams) {
    super({ parent: undefined as never });
  }

  async resolve(): Promise<Result<ScaffoldedFeed, string>> {
    const { name, path, audience, params } = this.params;
    return await this.interactor.execute({ name, targetPath: path, audience, params });
  }
}
