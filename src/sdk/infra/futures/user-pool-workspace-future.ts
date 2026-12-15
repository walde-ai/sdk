import { Future, Result, err } from '@/std';
import {
  ScaffoldUserPool,
  type ScaffoldedUserPool,
} from '@/sdk/domain/interactors/workspace/scaffold-user-pool';

export interface UserPoolWorkspaceParams {
  /** The pool's PascalCase name, with or without the `UserPool` suffix (`Users` or `UsersUserPool`). */
  readonly name: string;
  /** Absolute path to the project root (contains walde.json). */
  readonly path: string;
  /** Whether to write `static readonly default = true` into the scaffolded pool file. */
  readonly default: boolean;
}

/**
 * Navigation future returned by `WaldeWorkspaceFuture.userPool({ name, path, default })`.
 * Resolving it directly is refused: callers must call `.scaffold().resolve()`.
 */
export class UserPoolWorkspaceFuture extends Future<void, never> {
  constructor(
    private readonly interactor: ScaffoldUserPool,
    private readonly params: UserPoolWorkspaceParams,
  ) {
    super({ parent: undefined as never });
  }

  scaffold(): ScaffoldUserPoolFuture {
    return new ScaffoldUserPoolFuture(this.interactor, this.params);
  }

  async resolve(): Promise<Result<void, string>> {
    return err('Call .userPool({ name, path, default }).scaffold().resolve() to scaffold a user pool.');
  }
}

/**
 * Terminal future for scaffolding a user pool.
 */
export class ScaffoldUserPoolFuture extends Future<ScaffoldedUserPool, never> {
  constructor(
    private readonly interactor: ScaffoldUserPool,
    private readonly params: UserPoolWorkspaceParams,
  ) {
    super({ parent: undefined as never });
  }

  async resolve(): Promise<Result<ScaffoldedUserPool, string>> {
    return await this.interactor.execute({
      name: this.params.name,
      targetPath: this.params.path,
      default: this.params.default,
    });
  }
}
