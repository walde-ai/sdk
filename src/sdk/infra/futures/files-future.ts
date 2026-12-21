import { Future, err } from '@/std';
import type { Option, Result } from '@/std';
import { WaldeValidationError, toWaldeError } from '@/sdk/domain/errors';
import type { WaldeError } from '@/sdk/domain/errors';
import type { WaldeGrantSet } from '@/sdk/domain/entities/grant/walde-grant-set';
import type { FilesDefinition } from '@/sdk/domain/entities/files-definition';
import type { WaldeDownloadTarget, WaldeFile, WaldeFileBody, WaldeFilesPage, WaldeUploadTarget } from '@/sdk/domain/entities/file';
import type { ITaskLogger } from '@/sdk/domain/entities/task-context';
import type { IFilesEngineFactory } from '@/sdk/domain/ports/out/files-engine';
import type { IFilesTargetSigner } from '@/sdk/domain/ports/out/files-target-signer';
import type { WaldeFilePutInput, WaldeFileReadOptions, WaldeFilesOperations, WaldeUploadTargetOptions } from '@/sdk/domain/ports/in/files-operations';
import type { FilesOperationDependencies } from '@/sdk/domain/interactors/files/guard-files-access';
import { PutFile } from '@/sdk/domain/interactors/files/put-file';
import { GetFile } from '@/sdk/domain/interactors/files/get-file';
import { ReadFile } from '@/sdk/domain/interactors/files/read-file';
import { DeleteFile } from '@/sdk/domain/interactors/files/delete-file';
import { FILES_LIST_PAGE_MAX, ListFiles } from '@/sdk/domain/interactors/files/list-files';
import { MintDownloadTarget } from '@/sdk/domain/interactors/files/mint-download-target';
import { MintUploadTarget } from '@/sdk/domain/interactors/files/mint-upload-target';

/**
 * What every file store future needs: the engine factory and the signer,
 * read when the future resolves so ones installed later (by `walde dev`)
 * are honoured, the handler's validated grant set, and the logger of the
 * invocation in progress.
 */
export interface FilesFutureDependencies {
  readonly engineFactory: () => IFilesEngineFactory;
  readonly signer: () => IFilesTargetSigner;
  readonly logger: () => ITaskLogger;
  readonly grants: WaldeGrantSet;
}

function operationDependencies(dependencies: FilesFutureDependencies): FilesOperationDependencies {
  return { engineFactory: dependencies.engineFactory(), grants: dependencies.grants };
}

/** A terminal file store future: resolves by running one interactor. */
export class FilesOperationFuture<T> extends Future<T, undefined> {
  constructor(private readonly run: () => Promise<Result<T, WaldeError>>) {
    super({ parent: undefined });
  }

  async resolve(): Promise<Result<T, WaldeError>> {
    try {
      return await this.run();
    } catch (error) {
      return err(toWaldeError(error));
    }
  }
}

/** `list(prefix)`: immutable, `limit` and `cursor` each return a new future. */
export class FilesListFuture extends Future<WaldeFilesPage, undefined> {
  constructor(
    private readonly dependencies: FilesFutureDependencies,
    private readonly params: { definition: FilesDefinition; pathPrefix: string; limit: number; cursor: string },
  ) {
    super({ parent: undefined });
  }

  /** Hold 1 to 1,000 files in the page. Refused on the spot otherwise. */
  limit(limit: number): FilesListFuture {
    if (!Number.isInteger(limit) || limit < 1 || limit > FILES_LIST_PAGE_MAX) {
      throw new WaldeValidationError(
        `The file store "${this.params.definition.name}" lists 1 to ${FILES_LIST_PAGE_MAX} files per page; received ${JSON.stringify(limit) ?? String(limit)}.`,
        { fileStore: this.params.definition.name, limit },
      );
    }
    return new FilesListFuture(this.dependencies, { ...this.params, limit });
  }

  /** Resume after the page that answered `cursor`. Refused on the spot when it is not a string. */
  cursor(cursor: string): FilesListFuture {
    if (typeof cursor !== 'string') {
      throw new WaldeValidationError(
        `The file store "${this.params.definition.name}" resumes a listing from the nextCursor string of a previous page; received ${typeof cursor}.`,
        { fileStore: this.params.definition.name },
      );
    }
    return new FilesListFuture(this.dependencies, { ...this.params, cursor });
  }

  async resolve(): Promise<Result<WaldeFilesPage, WaldeError>> {
    try {
      return await new ListFiles(operationDependencies(this.dependencies)).execute(this.params);
    } catch (error) {
      return err(toWaldeError(error));
    }
  }
}

function bodyBytes(definition: FilesDefinition, body: unknown): Uint8Array {
  if (typeof body === 'string') {
    return new TextEncoder().encode(body);
  }
  if (body instanceof Uint8Array) {
    return body;
  }
  throw new WaldeValidationError(
    `A write to the file store "${definition.name}" needs a body that is a Uint8Array or a string; received ${body === null ? 'null' : typeof body}.`,
    { fileStore: definition.name },
  );
}

/**
 * The surface `this.cloud().files(Store)` returns, bound to the store's
 * definition and the handler's grants. A path is checked when the future
 * is created, so a path that breaks the rule throws `WaldeValidationError`
 * at the call; every other refusal resolves.
 */
export class FilesFuture implements WaldeFilesOperations {
  constructor(
    private readonly dependencies: FilesFutureDependencies,
    private readonly definition: FilesDefinition,
  ) {}

  /** The store's definition, as its class declares it. */
  get filesDefinition(): FilesDefinition {
    return this.definition;
  }

  put(path: string, input: WaldeFilePutInput): FilesOperationFuture<WaldeFile> {
    const definition = this.definition;
    definition.validatePath(path);
    if (typeof input !== 'object' || input === null) {
      throw new WaldeValidationError(
        `A write to the file store "${definition.name}" takes { body, contentType }; received ${input === null ? 'null' : typeof input}.`,
        { fileStore: definition.name },
      );
    }
    const body = bodyBytes(definition, input.body);
    const contentType = definition.validateWriteContentType(input.contentType);
    return new FilesOperationFuture(() => new PutFile(operationDependencies(this.dependencies)).execute({ definition, path, body, contentType }));
  }

  get(path: string): FilesOperationFuture<Option<WaldeFile>> {
    this.definition.validatePath(path);
    return new FilesOperationFuture(() => new GetFile(operationDependencies(this.dependencies)).execute({ definition: this.definition, path }));
  }

  read(path: string, options: WaldeFileReadOptions): FilesOperationFuture<Option<WaldeFileBody>> {
    this.definition.validatePath(path);
    const maxBytes = options?.maxBytes;
    if (typeof maxBytes !== 'number' || !Number.isInteger(maxBytes) || maxBytes < 1) {
      throw new WaldeValidationError(
        `A read of the file store "${this.definition.name}" names the most bytes it loads: { maxBytes }, an integer of at least one; received ${JSON.stringify(maxBytes) ?? String(maxBytes)}.`,
        { fileStore: this.definition.name },
      );
    }
    return new FilesOperationFuture(() => new ReadFile(operationDependencies(this.dependencies)).execute({ definition: this.definition, path, maxBytes }));
  }

  delete(path: string): FilesOperationFuture<void> {
    this.definition.validatePath(path);
    return new FilesOperationFuture(() => new DeleteFile(operationDependencies(this.dependencies)).execute({ definition: this.definition, path }));
  }

  list(prefix: string): FilesListFuture {
    const pathPrefix = this.definition.validateListPrefix(prefix);
    return new FilesListFuture(this.dependencies, { definition: this.definition, pathPrefix, limit: FILES_LIST_PAGE_MAX, cursor: '' });
  }

  downloadTarget(path: string): FilesOperationFuture<WaldeDownloadTarget> {
    this.definition.validatePath(path);
    return new FilesOperationFuture(() => new MintDownloadTarget({
      ...operationDependencies(this.dependencies),
      signer: this.dependencies.signer(),
      logger: this.dependencies.logger(),
    }).execute({ definition: this.definition, path }));
  }

  uploadTarget(path: string, options: WaldeUploadTargetOptions): FilesOperationFuture<WaldeUploadTarget> {
    const definition = this.definition;
    definition.validatePath(path);
    if (typeof options !== 'object' || options === null) {
      throw new WaldeValidationError(
        `An upload target of the file store "${definition.name}" takes { contentType }; received ${options === null ? 'null' : typeof options}.`,
        { fileStore: definition.name },
      );
    }
    const contentType = definition.validateWriteContentType(options.contentType);
    return new FilesOperationFuture(() => new MintUploadTarget({
      grants: this.dependencies.grants,
      signer: this.dependencies.signer(),
      logger: this.dependencies.logger(),
    }).execute({ definition, path, contentType }));
  }
}
