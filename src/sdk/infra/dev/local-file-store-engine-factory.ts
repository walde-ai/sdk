import * as path from 'path';

import { err, ok } from '@/std';
import type { Result } from '@/std';
import { WaldeConfigurationError } from '@/sdk/domain/errors';
import type { WaldeError } from '@/sdk/domain/errors';
import type { StoreDefinition } from '@/sdk/domain/entities/store-definition';
import type { IStoreEngine, IStoreEngineFactory } from '@/sdk/domain/ports/out/store-engine';
import { LocalFileStoreEngine } from './local-file-store-engine';

export interface LocalFileStoreEngineFactoryParams {
  /** The directory every store's directory sits under: the local store root the dev server received. */
  root: string;
  /** The stores the stores directory defines, as the dev server loaded them. */
  definitions: readonly StoreDefinition[];
}

/**
 * The factory of `walde dev`: one local engine per store the stores
 * directory defines, under the local store root. A handler that names a
 * store the directory does not define is refused with the configuration
 * error that names the store: under `walde dev` the directory is the source
 * of truth, as the push is in production.
 */
export class LocalFileStoreEngineFactory implements IStoreEngineFactory {
  private readonly root: string;
  private readonly definitionsByName: Map<string, StoreDefinition>;
  private readonly enginesByStore: Map<string, LocalFileStoreEngine>;

  constructor(params: LocalFileStoreEngineFactoryParams) {
    this.root = params.root;
    this.definitionsByName = new Map(params.definitions.map((definition) => [definition.name, definition]));
    this.enginesByStore = new Map<string, LocalFileStoreEngine>();
  }

  engineOf(definition: StoreDefinition): Promise<Result<IStoreEngine, WaldeError>> {
    const defined = this.definitionsByName.get(definition.name);
    if (defined === undefined) {
      return Promise.resolve(err(new WaldeConfigurationError(
        `No file under the stores directory defines the store "${definition.name}", so under walde dev it has no local data. Create dev/cloud/src/stores/${definition.name}.ts exporting ${pascalOf(definition.name)}Store, or use a store the directory defines.`,
        { store: definition.name },
      )));
    }

    let engine = this.enginesByStore.get(defined.name);
    if (engine === undefined) {
      engine = new LocalFileStoreEngine({ directory: path.join(this.root, defined.name), partitionKey: defined.partitionKey });
      this.enginesByStore.set(defined.name, engine);
    }
    return Promise.resolve(ok(engine));
  }
}

/** The class name the store file must export, for the message that names the missing file. */
function pascalOf(storeName: string): string {
  return storeName
    .split('-')
    .map((part) => (part.length > 0 ? part[0].toUpperCase() + part.slice(1) : ''))
    .join('');
}
