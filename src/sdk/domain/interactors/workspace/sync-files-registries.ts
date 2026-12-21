import * as path from 'path';

import { Result, err, ok } from '@/std';
import { kebabToPascal } from '@/sdk/domain/entities/resource-names';
import { WaldeError, WaldeUnexpectedError } from '@/sdk/domain/errors';
import { ReadCloudDescriptor } from '@/sdk/domain/interactors/cloud/read-cloud-descriptor';
import type { CloudFilesDescriptor, ICloudDescriptorRunner } from '@/sdk/domain/ports/out/cloud-descriptor-runner';
import type { IScaffoldingRepo } from '@/sdk/domain/ports/out/scaffolding-repo';
import { writeFilesRegistries } from './render-files-registries';

export const FILES_RELATIVE_PATH = 'dev/cloud/src/files';
const STORES_RELATIVE_PATH = 'dev/cloud/src/stores';

export interface SyncFilesRegistriesParams {
  /** Absolute path to the project root (the folder containing walde.json). */
  readonly targetPath: string;
  /** Whether to write the two registries; false reads and validates alone. */
  readonly writeRegistries: boolean;
}

/** The store files directly under `dev/cloud/src/files`, `index.ts` excluded, sorted. */
export function directFilesStoreFiles(filesDirectory: string, listedPaths: readonly string[]): string[] {
  const normalized = path.resolve(filesDirectory);
  return listedPaths
    .filter((filePath) => {
      const resolved = path.resolve(filePath);
      const base = path.basename(resolved);
      return path.dirname(resolved) === normalized && base.endsWith('.ts') && base !== 'index.ts';
    })
    .sort();
}

/**
 * Evaluates the project's file store files through `ICloudDescriptorRunner`,
 * applying every rule of a file store as the push does, optionally
 * regenerates the two registries `walde.files('<name>')` is typed from, and
 * returns the stores sorted by name. `walde dev` and the push run it, so
 * the registries follow the files directory.
 */
export class SyncFilesRegistries {
  private readonly descriptorReader: ReadCloudDescriptor;

  constructor(
    private readonly scaffoldingRepo: IScaffoldingRepo,
    descriptorRunner: ICloudDescriptorRunner,
  ) {
    this.descriptorReader = new ReadCloudDescriptor(descriptorRunner);
  }

  async execute(params: SyncFilesRegistriesParams): Promise<Result<CloudFilesDescriptor[], WaldeError>> {
    try {
      const filesDirectory = path.join(params.targetPath, FILES_RELATIVE_PATH);
      const fileFilePaths = directFilesStoreFiles(filesDirectory, await this.scaffoldingRepo.listFiles(filesDirectory));
      let stores: CloudFilesDescriptor[] = [];
      if (fileFilePaths.length > 0) {
        const descriptor = await this.descriptorReader.execute({
          taskFilePaths: [],
          storeFilePaths: [],
          userPoolFilePaths: [],
          fileFilePaths,
          storesDirectoryPath: path.join(params.targetPath, STORES_RELATIVE_PATH),
        });
        stores = [...descriptor.files].sort((left, right) => left.name.localeCompare(right.name));
      }
      if (params.writeRegistries) {
        await writeFilesRegistries({
          scaffoldingRepo: this.scaffoldingRepo,
          targetPath: params.targetPath,
          stores: stores.map((store) => ({ name: store.name, className: kebabToPascal(store.name) })),
        });
      }
      return ok(stores);
    } catch (error) {
      if (error instanceof WaldeError) {
        return err(error);
      }
      return err(new WaldeUnexpectedError('Failed to evaluate the file stores', error instanceof Error ? error : new Error(String(error))));
    }
  }
}
