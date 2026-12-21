import { Future, Result, err } from '@/std';
import { WaldeConfigurationError, type WaldeError } from '@/sdk/domain/errors';
import type { CloudFilesDescriptor } from '@/sdk/domain/ports/out/cloud-descriptor-runner';
import { ScaffoldFiles, type ScaffoldedFiles } from '@/sdk/domain/interactors/workspace/scaffold-files';
import { SyncFilesRegistries } from '@/sdk/domain/interactors/workspace/sync-files-registries';

export interface FilesWorkspaceParams {
  /** The store's PascalCase name, with or without the `Files` suffix. */
  readonly name: string;
  /** Absolute path to the project root (contains walde.json). */
  readonly path: string;
  /** `public` writes a public store; private when omitted. */
  readonly access?: 'private' | 'public';
  /** The content types the store accepts; required for a public store. */
  readonly accept?: readonly string[];
}

/** Navigation future of `MakeWaldeWorkspace().files({ name, path, access, accept })`: `.scaffold()` writes the store file. */
export class FilesWorkspaceFuture extends Future<void, never> {
  constructor(
    private readonly interactor: ScaffoldFiles,
    private readonly params: FilesWorkspaceParams,
  ) {
    super({ parent: undefined as never });
  }

  scaffold(): ScaffoldFilesFuture {
    return new ScaffoldFilesFuture(this.interactor, this.params);
  }

  async resolve(): Promise<Result<void, string>> {
    return err('Call .files({ name, path, access, accept }).scaffold().resolve() to scaffold a file store.');
  }
}

/** Terminal future of the scaffold: the file and class written, or the refusal's sentence. */
export class ScaffoldFilesFuture extends Future<ScaffoldedFiles, never> {
  constructor(
    private readonly interactor: ScaffoldFiles,
    private readonly params: FilesWorkspaceParams,
  ) {
    super({ parent: undefined as never });
  }

  async resolve(): Promise<Result<ScaffoldedFiles, string>> {
    return await this.interactor.execute({
      name: this.params.name,
      targetPath: this.params.path,
      access: this.params.access,
      accept: this.params.accept,
    });
  }
}

export interface FileStoresWorkspaceParams {
  /** Absolute path to the project root (contains walde.json). */
  readonly path: string;
}

/**
 * Navigation future of `MakeWaldeWorkspace().fileStores({ path })`:
 * `.sync()` evaluates the store files and regenerates the two registries
 * `walde.files('<name>')` is typed from; `.list()` evaluates them alone.
 */
export class FileStoresWorkspaceFuture extends Future<void, never> {
  constructor(
    private readonly interactor: SyncFilesRegistries,
    private readonly params: FileStoresWorkspaceParams,
  ) {
    super({ parent: undefined as never });
  }

  sync(): SyncFilesRegistriesFuture {
    return new SyncFilesRegistriesFuture(this.interactor, this.params, true);
  }

  list(): SyncFilesRegistriesFuture {
    return new SyncFilesRegistriesFuture(this.interactor, this.params, false);
  }

  async resolve(): Promise<Result<void, WaldeError>> {
    return err(new WaldeConfigurationError('Call .fileStores({ path }).sync().resolve() or .fileStores({ path }).list().resolve().'));
  }
}

/** Terminal future of the evaluation: the stores sorted by name. */
export class SyncFilesRegistriesFuture extends Future<CloudFilesDescriptor[], never> {
  constructor(
    private readonly interactor: SyncFilesRegistries,
    private readonly params: FileStoresWorkspaceParams,
    private readonly writeRegistries: boolean,
  ) {
    super({ parent: undefined as never });
  }

  async resolve(): Promise<Result<CloudFilesDescriptor[], WaldeError>> {
    return await this.interactor.execute({ targetPath: this.params.path, writeRegistries: this.writeRegistries });
  }
}
