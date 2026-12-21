import { err, ok } from '@/std';
import type { Option, Result } from '@/std';
import { WaldeConfigurationError } from '@/sdk/domain/errors';
import type { WaldeError } from '@/sdk/domain/errors';
import type { FilesDefinition } from '@/sdk/domain/entities/files-definition';
import type { WaldeFile, WaldeFilesPage } from '@/sdk/domain/entities/file';
import type {
  FilesEngineList,
  FilesEngineLocation,
  FilesEnginePut,
  FilesEngineRead,
  FilesEngineReadOutcome,
  IFilesEngine,
  IFilesEngineFactory,
} from '@/sdk/domain/ports/out/files-engine';
import { LocalFilesEngine } from './local-files-engine';

export interface LocalFilesEngineFactoryParams {
  /** `dev/cloud/.walde/files`: one directory per file store under it. */
  readonly root: string;
  /** The file stores the files directory defines, as the dev server loaded them. */
  readonly definitions: readonly FilesDefinition[];
  readonly now: () => Date;
}

/**
 * The engine `walde dev` installs: the local engine, refusing a store the
 * files directory does not define, because under `walde dev` the directory
 * is the source of truth, as the push is in production.
 */
class DefinedLocalFilesEngine implements IFilesEngine {
  constructor(
    private readonly engine: LocalFilesEngine,
    private readonly names: ReadonlySet<string>,
  ) {}

  async put(input: FilesEnginePut): Promise<Result<WaldeFile, WaldeError>> {
    const refused = this.refuseUndefined(input.store);
    return refused === null ? await this.engine.put(input) : err(refused);
  }

  async get(input: FilesEngineLocation): Promise<Result<Option<WaldeFile>, WaldeError>> {
    const refused = this.refuseUndefined(input.store);
    return refused === null ? await this.engine.get(input) : err(refused);
  }

  async read(input: FilesEngineRead): Promise<Result<Option<FilesEngineReadOutcome>, WaldeError>> {
    const refused = this.refuseUndefined(input.store);
    return refused === null ? await this.engine.read(input) : err(refused);
  }

  async delete(input: FilesEngineLocation): Promise<Result<void, WaldeError>> {
    const refused = this.refuseUndefined(input.store);
    return refused === null ? await this.engine.delete(input) : err(refused);
  }

  async list(input: FilesEngineList): Promise<Result<WaldeFilesPage, WaldeError>> {
    const refused = this.refuseUndefined(input.store);
    return refused === null ? await this.engine.list(input) : err(refused);
  }

  private refuseUndefined(store: string): WaldeConfigurationError | null {
    if (this.names.has(store)) {
      return null;
    }
    return new WaldeConfigurationError(
      `No file under the files directory defines the file store "${store}", so under walde dev it has no local files. Create dev/cloud/src/files/${store}.ts, or use a file store the directory defines.`,
      { fileStore: store },
    );
  }
}

/** The factory of `walde dev`: one local engine over `dev/cloud/.walde/files` for the stores the files directory defines. */
export class LocalFilesEngineFactory implements IFilesEngineFactory {
  private readonly engineInstance: DefinedLocalFilesEngine;

  constructor(params: LocalFilesEngineFactoryParams) {
    this.engineInstance = new DefinedLocalFilesEngine(
      new LocalFilesEngine({ root: params.root, now: params.now }),
      new Set(params.definitions.map((definition): string => definition.name)),
    );
  }

  engine(): Promise<Result<IFilesEngine, WaldeError>> {
    return Promise.resolve(ok(this.engineInstance));
  }
}
