import * as path from 'path';

import { Result, err, ok } from '@/std';
import { kebabToPascal } from '@/sdk/domain/entities/resource-names';
import type { SiteUserPool } from '@/sdk/domain/entities/site-user-pool';
import { WaldeError, WaldeUnexpectedError } from '@/sdk/domain/errors';
import { ReadCloudDescriptor } from '@/sdk/domain/interactors/cloud/read-cloud-descriptor';
import type {
  CloudUserPoolDescriptor,
  ICloudDescriptorRunner,
} from '@/sdk/domain/ports/out/cloud-descriptor-runner';
import type { IScaffoldingRepo } from '@/sdk/domain/ports/out/scaffolding-repo';
import { writeUserPoolRegistries, type UserPoolRegistryEntry } from './render-user-pool-registries';

const USER_POOLS_RELATIVE_PATH = 'dev/cloud/src/user-pools';
const STORES_RELATIVE_PATH = 'dev/cloud/src/stores';
const PRESETS_RELATIVE_PATH = 'dev/cloud/src/presets';
const USER_POOL_CLASS_SUFFIX = 'UserPool';

export interface SyncUserPoolRegistriesParams {
  /** Absolute path to the project root (the folder containing walde.json). */
  readonly targetPath: string;
  /** Whether to write the generated cloud and UI registries (false for `--local` list). */
  readonly writeRegistries: boolean;
}

function directUserPoolFiles(userPoolsDir: string, listedPaths: readonly string[]): string[] {
  const normalizedDir = path.resolve(userPoolsDir);
  return listedPaths
    .filter((filePath) => {
      const resolved = path.resolve(filePath);
      const base = path.basename(resolved);
      return path.dirname(resolved) === normalizedDir && base.endsWith('.ts') && base !== 'index.ts';
    })
    .sort();
}

function descriptorToSiteUserPool(descriptor: CloudUserPoolDescriptor): SiteUserPool {
  return Object.freeze({
    name: descriptor.name,
    default: descriptor.default,
    selfSignUp: descriptor.selfSignUp,
    groups: Object.freeze(descriptor.groups.map((group) => Object.freeze({ ...group }))),
    attributes: Object.freeze(
      descriptor.attributes.map((attribute) => Object.freeze({ ...attribute })),
    ),
    passwordPolicy: Object.freeze({ ...descriptor.passwordPolicy }),
    mfa: descriptor.mfa,
    terminationProtection: descriptor.terminationProtection,
  });
}

/**
 * Evaluates the project's user pool files through `ICloudDescriptorRunner`
 * (applying every pool rule, the default rule and the 10-pool count rule),
 * optionally regenerates both type registries, and returns the sorted list of
 * `SiteUserPool` summaries.
 */
export class SyncUserPoolRegistries {
  private readonly descriptorReader: ReadCloudDescriptor;

  constructor(
    private readonly scaffoldingRepo: IScaffoldingRepo,
    descriptorRunner: ICloudDescriptorRunner,
  ) {
    this.descriptorReader = new ReadCloudDescriptor(descriptorRunner);
  }

  async execute(params: SyncUserPoolRegistriesParams): Promise<Result<SiteUserPool[], WaldeError>> {
    try {
      const userPoolsDir = path.join(params.targetPath, USER_POOLS_RELATIVE_PATH);
      const listed = await this.scaffoldingRepo.listFiles(userPoolsDir);
      const userPoolFilePaths = directUserPoolFiles(userPoolsDir, listed);
      const presetsDir = path.join(params.targetPath, PRESETS_RELATIVE_PATH);
      const presetFilePaths = directUserPoolFiles(presetsDir, await this.scaffoldingRepo.listFiles(presetsDir));

      if (userPoolFilePaths.length === 0 && presetFilePaths.length === 0) {
        if (params.writeRegistries) {
          await writeUserPoolRegistries({
            scaffoldingRepo: this.scaffoldingRepo,
            targetPath: params.targetPath,
            pools: [],
            defaultPool: null,
            presetApis: [],
          });
        }
        return ok([]);
      }

      const descriptor = await this.descriptorReader.execute({
        taskFilePaths: [],
        storeFilePaths: [],
        userPoolFilePaths,
        presetFilePaths,
        storesDirectoryPath: path.join(params.targetPath, STORES_RELATIVE_PATH),
      });

      const pools = descriptor.userPools.map(descriptorToSiteUserPool);

      if (params.writeRegistries) {
        const defaultEntry = pools.find((pool) => pool.default);
        const presetPools = descriptor.presetUserPools ?? [];
        await writeUserPoolRegistries({
          scaffoldingRepo: this.scaffoldingRepo,
          targetPath: params.targetPath,
          pools: pools.map((pool): UserPoolRegistryEntry => {
            const source = presetPools.find((candidate) => candidate.pool === pool.name);
            return {
              name: pool.name,
              className: `${kebabToPascal(pool.name)}${USER_POOL_CLASS_SUFFIX}`,
              ...(source === undefined
                ? {}
                : {
                    preset: {
                      preset: source.preset,
                      exportName: source.presetClassName,
                      auth: source.auth,
                      index: source.index,
                    },
                  }),
            };
          }),
          defaultPool: defaultEntry ? defaultEntry.name : null,
          presetApis: (descriptor.presetApis ?? []).map((api) => ({
            name: api.name,
            preset: api.preset,
            exportName: api.presetClassName,
            key: api.key,
          })),
        });
      }

      return ok(pools);
    } catch (error) {
      if (error instanceof WaldeError) {
        return err(error);
      }
      return err(
        new WaldeUnexpectedError(
          'Failed to evaluate user pools',
          error instanceof Error ? error : new Error(String(error)),
        ),
      );
    }
  }
}
