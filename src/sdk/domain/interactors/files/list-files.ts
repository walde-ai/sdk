import { err } from '@/std';
import type { Result } from '@/std';
import type { WaldeError } from '@/sdk/domain/errors';
import type { FilesDefinition } from '@/sdk/domain/entities/files-definition';
import type { WaldeFilesPage } from '@/sdk/domain/entities/file';
import { resolveFilesEngine, type FilesOperationDependencies } from './guard-files-access';

/** The most files one page of `list` holds, and the size of a page that names no limit. */
export const FILES_LIST_PAGE_MAX = 1000;

/** One `list`: the store, the path prefix (`''` for the whole store), the page size and the cursor (`''` to start). */
export interface ListFilesInput {
  readonly definition: FilesDefinition;
  readonly pathPrefix: string;
  readonly limit: number;
  readonly cursor: string;
}

/**
 * `ListFiles` answers one page of the store's files under a path prefix,
 * in the order the storage lists keys, with `nextCursor` `''` on the last
 * page. An item carries the path, the size and the modification instant.
 * It needs `read`.
 */
export class ListFiles {
  constructor(private readonly dependencies: FilesOperationDependencies) {}

  async execute(input: ListFilesInput): Promise<Result<WaldeFilesPage, WaldeError>> {
    const { definition, pathPrefix, limit, cursor } = input;
    const engine = await resolveFilesEngine(this.dependencies, definition, 'read');
    if (engine.isErr()) {
      return err(engine.unwrapErr());
    }
    return await engine.unwrap().list({ store: definition.name, prefix: definition.prefix, pathPrefix, limit, cursor });
  }
}
