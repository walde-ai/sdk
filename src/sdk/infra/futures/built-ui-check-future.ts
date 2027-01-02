import { Future, Result, err, ok } from '@/std';

import { WaldeUnexpectedError } from '@/sdk/domain/errors';
import { CheckBuiltUi, type BuiltUiCheck } from '@/sdk/domain/interactors/ui/check-built-ui';
import { FileSystemLocalFilesReader } from '@/sdk/infra/adapters/filesystem/file-system-local-files-reader';

export interface BuiltUiCheckParams {
  /** Absolute path to the folder that `uploadUiFromFolder` would publish. */
  readonly path: string;
  /** The `workspaceRoot` that `uploadUiFromFolder` would get. */
  readonly workspaceRoot?: string;
}

/** Terminal future returned by `WaldeWorkspaceFuture.checkBuiltUi({ path })`. */
export class BuiltUiCheckFuture extends Future<BuiltUiCheck, never> {
  constructor(private readonly params: BuiltUiCheckParams) {
    super({ parent: undefined as never });
  }

  async resolve(): Promise<Result<BuiltUiCheck, Error>> {
    try {
      return ok(await new CheckBuiltUi(new FileSystemLocalFilesReader(this.params.workspaceRoot)).execute(this.params.path));
    } catch (error) {
      return err(error instanceof Error ? error : new WaldeUnexpectedError('Unknown error occurred', new Error(String(error))));
    }
  }
}
