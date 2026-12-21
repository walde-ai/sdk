import { err, ok } from '@/std';
import type { Result } from '@/std';
import type { WaldeError } from '@/sdk/domain/errors';
import { WaldeFilesError } from '@/sdk/domain/errors';
import type { FilesDefinition } from '@/sdk/domain/entities/files-definition';
import type { WaldeDownloadTarget } from '@/sdk/domain/entities/file';
import type { ITaskLogger } from '@/sdk/domain/entities/task-context';
import type { IFilesTargetSigner } from '@/sdk/domain/ports/out/files-target-signer';
import { resolveFilesEngine, type FilesOperationDependencies } from './guard-files-access';

/** What minting needs beside the engine: the signer of the site and the invocation's logger. */
export interface MintDownloadTargetDependencies extends FilesOperationDependencies {
  readonly signer: IFilesTargetSigner;
  readonly logger: ITaskLogger;
}

/**
 * `MintDownloadTarget` hands a private file to a visitor: it needs `read`,
 * reads the file's metadata first so a missing file resolves to
 * `WaldeFilesError` with reason `file-not-found` instead of an address
 * that fails when fetched, refuses a stored content type the store no
 * longer accepts, and then signs a five-minute address.
 */
export class MintDownloadTarget {
  constructor(private readonly dependencies: MintDownloadTargetDependencies) {}

  async execute(input: { readonly definition: FilesDefinition; readonly path: string }): Promise<Result<WaldeDownloadTarget, WaldeError>> {
    const { definition, path } = input;
    const engine = await resolveFilesEngine(this.dependencies, definition, 'read');
    if (engine.isErr()) {
      return err(engine.unwrapErr());
    }
    const found = await engine.unwrap().get({ store: definition.name, prefix: definition.prefix, path });
    if (found.isErr()) {
      return err(found.unwrapErr());
    }
    const file = found.unwrap();
    if (file.isNone()) {
      return err(new WaldeFilesError(
        'file-not-found',
        `No file at "${path}" in the file store "${definition.name}".`,
        { fileStore: definition.name, path },
      ));
    }
    const refusedType = definition.validateContentType(file.value.contentType, path);
    if (refusedType !== null) {
      return err(refusedType);
    }
    const signed = await this.dependencies.signer.sign({ store: definition.name, prefix: definition.prefix, path, logger: this.dependencies.logger });
    if (signed.isErr()) {
      return err(signed.unwrapErr());
    }
    return ok({ path, url: signed.unwrap().url, expiresAt: signed.unwrap().expiresAt });
  }
}
