import { err } from '@/std';
import type { Option, Result } from '@/std';
import type { WaldeError } from '@/sdk/domain/errors';
import type { FilesDefinition } from '@/sdk/domain/entities/files-definition';
import type { WaldeFile } from '@/sdk/domain/entities/file';
import { resolveFilesEngine, type FilesOperationDependencies } from './guard-files-access';

/** `GetFile` answers a file's metadata, or `none` when no file is at the path. It needs `read`. */
export class GetFile {
  constructor(private readonly dependencies: FilesOperationDependencies) {}

  async execute(input: { readonly definition: FilesDefinition; readonly path: string }): Promise<Result<Option<WaldeFile>, WaldeError>> {
    const { definition, path } = input;
    const engine = await resolveFilesEngine(this.dependencies, definition, 'read');
    if (engine.isErr()) {
      return err(engine.unwrapErr());
    }
    return await engine.unwrap().get({ store: definition.name, prefix: definition.prefix, path });
  }
}
