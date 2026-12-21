import { err } from '@/std';
import type { Result } from '@/std';
import type { WaldeError } from '@/sdk/domain/errors';
import type { FilesDefinition } from '@/sdk/domain/entities/files-definition';
import type { WaldeFile } from '@/sdk/domain/entities/file';
import { resolveFilesEngine, type FilesOperationDependencies } from './guard-files-access';

/** One `put`, its path, body and content type already validated by the future. */
export interface PutFileInput {
  readonly definition: FilesDefinition;
  readonly path: string;
  readonly body: Uint8Array;
  readonly contentType: string;
}

/**
 * `PutFile` stores a file, replacing the file at the same path: it needs
 * `write`, refuses a content type `accept` does not match and a body over
 * the store's `maxSizeBytes`, and then writes through the engine.
 */
export class PutFile {
  constructor(private readonly dependencies: FilesOperationDependencies) {}

  async execute(input: PutFileInput): Promise<Result<WaldeFile, WaldeError>> {
    const { definition, path, body, contentType } = input;
    const engine = await resolveFilesEngine(this.dependencies, definition, 'write');
    if (engine.isErr()) {
      return err(engine.unwrapErr());
    }
    const refusedType = definition.validateContentType(contentType, path);
    if (refusedType !== null) {
      return err(refusedType);
    }
    const refusedSize = definition.validateSize(body.byteLength, path, { maxBytes: definition.maxSizeBytes, source: 'maxSizeBytes' });
    if (refusedSize !== null) {
      return err(refusedSize);
    }
    return await engine.unwrap().put({ store: definition.name, prefix: definition.prefix, path, body, contentType });
  }
}
