import * as path from 'path';

import { Result, err, ok } from '@/std';
import { kebabToPascal } from '@/sdk/domain/entities/resource-names';
import { WaldeError, WaldeUnexpectedError } from '@/sdk/domain/errors';
import { ReadCloudDescriptor } from '@/sdk/domain/interactors/cloud/read-cloud-descriptor';
import type { CloudFeedDescriptor, ICloudDescriptorRunner } from '@/sdk/domain/ports/out/cloud-descriptor-runner';
import type { IScaffoldingRepo } from '@/sdk/domain/ports/out/scaffolding-repo';
import { directSourceFiles } from './direct-source-files';
import { writeFeedsRegistries } from './render-feeds-registries';

export const FEEDS_RELATIVE_PATH = 'dev/cloud/src/feeds';

/** The directories of what a feed names: the pools of its rule, and the resources its `authorize` is granted. */
const STORES_RELATIVE_PATH = 'dev/cloud/src/stores';
const USER_POOLS_RELATIVE_PATH = 'dev/cloud/src/user-pools';
const PRESETS_RELATIVE_PATH = 'dev/cloud/src/presets';
const FILES_RELATIVE_PATH = 'dev/cloud/src/files';
const CHARTS_RELATIVE_PATH = 'dev/cloud/src/charts';
const LEDGERS_RELATIVE_PATH = 'dev/cloud/src/ledgers';

export interface SyncFeedsRegistriesParams {
  /** Absolute path to the project root (the folder containing walde.json). */
  readonly targetPath: string;
}

/**
 * Evaluates the project's feeds through `ICloudDescriptorRunner`, applying
 * every rule of a feed as the push does, regenerates the two registries
 * `walde.feed('<name>')` is typed from, and returns the feeds sorted by
 * name. `walde dev` and the push run it, so the registries follow the feeds
 * directory.
 */
export class SyncFeedsRegistries {
  private readonly descriptorReader: ReadCloudDescriptor;

  constructor(
    private readonly scaffoldingRepo: IScaffoldingRepo,
    descriptorRunner: ICloudDescriptorRunner,
  ) {
    this.descriptorReader = new ReadCloudDescriptor(descriptorRunner);
  }

  async execute(params: SyncFeedsRegistriesParams): Promise<Result<CloudFeedDescriptor[], WaldeError>> {
    try {
      const { targetPath } = params;
      const feedFilePaths = await this.sourceFiles(targetPath, FEEDS_RELATIVE_PATH);
      const feeds = feedFilePaths.length === 0 ? [] : await this.read(targetPath, feedFilePaths);
      await writeFeedsRegistries({
        scaffoldingRepo: this.scaffoldingRepo,
        targetPath,
        feeds: feeds.map((feed) => ({ name: feed.name, className: kebabToPascal(feed.name) })),
      });
      return ok(feeds);
    } catch (error) {
      if (error instanceof WaldeError) {
        return err(error);
      }
      return err(new WaldeUnexpectedError('Failed to evaluate the feeds', error instanceof Error ? error : new Error(String(error))));
    }
  }

  private async read(targetPath: string, feedFilePaths: string[]): Promise<CloudFeedDescriptor[]> {
    const descriptor = await this.descriptorReader.execute({
      taskFilePaths: [],
      storeFilePaths: await this.sourceFiles(targetPath, STORES_RELATIVE_PATH),
      userPoolFilePaths: await this.sourceFiles(targetPath, USER_POOLS_RELATIVE_PATH),
      presetFilePaths: await this.sourceFiles(targetPath, PRESETS_RELATIVE_PATH),
      chartFilePaths: await this.sourceFiles(targetPath, CHARTS_RELATIVE_PATH),
      ledgerFilePaths: await this.sourceFiles(targetPath, LEDGERS_RELATIVE_PATH),
      fileFilePaths: await this.sourceFiles(targetPath, FILES_RELATIVE_PATH),
      feedFilePaths,
      storesDirectoryPath: path.join(targetPath, STORES_RELATIVE_PATH),
    });
    return [...descriptor.feeds].sort((left, right) => left.name.localeCompare(right.name));
  }

  private async sourceFiles(targetPath: string, relativePath: string): Promise<string[]> {
    const directory = path.join(targetPath, relativePath);
    return directSourceFiles(directory, await this.scaffoldingRepo.listFiles(directory));
  }
}
