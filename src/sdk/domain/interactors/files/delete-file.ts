import { err } from '@/std';
import type { Result } from '@/std';
import type { WaldeError } from '@/sdk/domain/errors';
import type { FilesDefinition } from '@/sdk/domain/entities/files-definition';
import { resolveFilesEngine, type FilesOperationDependencies } from './guard-files-access';

/** `DeleteFile` deletes a file and succeeds when it is already gone. It needs `write`. */
export class DeleteFile {
  constructor(private readonly dependencies: FilesOperationDependencies) {}

  async execute(input: { readonly definition: FilesDefinition; readonly path: string }): Promise<Result<void, WaldeError>> {
    const { definition, path } = input;
    const engine = await resolveFilesEngine(this.dependencies, definition, 'write');
    if (engine.isErr()) {
      return err(engine.unwrapErr());
    }
    return await engine.unwrap().delete({ store: definition.name, prefix: definition.prefix, path });
  }
}
