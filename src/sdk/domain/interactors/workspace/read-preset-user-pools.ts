import * as path from 'path';

import { Result, err, ok } from '@/std';
import { WaldeConfigurationError, WaldeError, WaldeUnexpectedError } from '@/sdk/domain/errors';
import { ReadCloudDescriptor } from '@/sdk/domain/interactors/cloud/read-cloud-descriptor';
import type { ICloudDescriptorRunner } from '@/sdk/domain/ports/out/cloud-descriptor-runner';
import type { IScaffoldingRepo } from '@/sdk/domain/ports/out/scaffolding-repo';
import { PRESETS_RELATIVE_PATH } from './scaffold-preset';

/** One user pool a preset contributes, as `walde preset info` reports it. */
export interface PresetUserPoolInfo {
  readonly name: string;
  /** The pool's Google provider, with the site variable and secret it reads; null without Google sign-in. */
  readonly google: { readonly clientIdVariable: string; readonly clientSecretSecret: string } | null;
}

export interface ReadPresetUserPoolsParams {
  /** The preset's name: its file name under `dev/cloud/src/presets`. */
  readonly name: string;
  /** Absolute path to the project root (the folder containing walde.json). */
  readonly targetPath: string;
}

/**
 * `ReadPresetUserPools` reads one preset file with the push's descriptor
 * reader, on its own, and returns the pools it contributes, sorted by name.
 * A pool the preset hands over from a pool file is read through the preset,
 * so it is reported too. A missing file is refused with
 * `No preset "<name>" in dev/cloud/src/presets.`
 */
export class ReadPresetUserPools {
  private readonly descriptorReader: ReadCloudDescriptor;

  constructor(
    private readonly scaffoldingRepo: IScaffoldingRepo,
    descriptorRunner: ICloudDescriptorRunner,
  ) {
    this.descriptorReader = new ReadCloudDescriptor(descriptorRunner);
  }

  async execute(params: ReadPresetUserPoolsParams): Promise<Result<PresetUserPoolInfo[], WaldeError>> {
    const filePath = path.join(params.targetPath, PRESETS_RELATIVE_PATH, `${params.name}.ts`);
    try {
      if (!(await this.scaffoldingRepo.fileExists(filePath))) {
        return err(new WaldeConfigurationError(`No preset "${params.name}" in ${PRESETS_RELATIVE_PATH}.`));
      }
      const descriptor = await this.descriptorReader.execute({
        taskFilePaths: [],
        storeFilePaths: [],
        userPoolFilePaths: [],
        presetFilePaths: [filePath],
        storesDirectoryPath: path.join(params.targetPath, 'dev/cloud/src/stores'),
      });
      const contributed = new Set((descriptor.presetUserPools ?? []).map((source) => source.pool));
      return ok(
        descriptor.userPools
          .filter((pool) => contributed.has(pool.name))
          .map((pool) => {
            const google = pool.identityProviders.find((provider) => provider.kind === 'google');
            return Object.freeze({
              name: pool.name,
              google: google === undefined
                ? null
                : Object.freeze({ clientIdVariable: google.clientIdVariable, clientSecretSecret: google.clientSecretSecret }),
            });
          }),
      );
    } catch (error) {
      if (error instanceof WaldeError) {
        return err(error);
      }
      return err(
        new WaldeUnexpectedError(
          'Failed to read the preset',
          error instanceof Error ? error : new Error(String(error)),
        ),
      );
    }
  }
}
