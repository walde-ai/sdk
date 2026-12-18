import * as path from 'path';

import { err, none, ok, some } from '@/std';
import type { Option, Result } from '@/std';
import { WaldeConfigurationError } from '@/sdk/domain/errors';
import type { WaldeError } from '@/sdk/domain/errors';
import type { StoreAttributes, StoreDefinition, StoreTable } from '@/sdk/domain/entities/store-definition';
import { STORE_TABLE_RESOURCE_KIND } from '@/sdk/domain/entities/store-definition';
import type {
  IStoreEngine,
  IStoreEngineFactory,
  IStoreTransactionEngine,
  StoreTransactionEngineOutcome,
  StoreTransactionEngineReason,
  StoreTransactionOperation,
  StoreTransactionRead,
} from '@/sdk/domain/ports/out/store-engine';
import { LocalFileStoreEngine, evaluateLocalStoreCondition, withLocalStoreLock } from './local-file-store-engine';
import type { LocalStoreWrite } from './local-file-store-engine';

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

  engineOf(table: StoreTable): Promise<Result<IStoreEngine, WaldeError>> {
    return Promise.resolve(this.localEngineOf(table));
  }

  transactionEngine(): Promise<Result<IStoreTransactionEngine, WaldeError>> {
    return Promise.resolve(ok(new LocalFileStoreTransactionEngine((table) => this.localEngineOf(table))));
  }

  /**
   * The engine of a table: a store's must be defined by the stores
   * directory, and keeps its documents under `<root>/<store>`; a table of
   * another resource kind built on stores keeps them under
   * `<root>/.<kind>/<name>`, which no store name can reach.
   */
  private localEngineOf(table: StoreTable): Result<LocalFileStoreEngine, WaldeError> {
    let source: StoreTable = table;
    let directory: string;
    if (table.resourceKind === STORE_TABLE_RESOURCE_KIND) {
      const defined = this.definitionsByName.get(table.name);
      if (defined === undefined) {
        return err(new WaldeConfigurationError(
          `No file under the stores directory defines the store "${table.name}", so under walde dev it has no local data. Create dev/cloud/src/stores/${table.name}.ts exporting ${pascalOf(table.name)}Store, or use a store the directory defines.`,
          { store: table.name },
        ));
      }
      source = defined;
      directory = path.join(this.root, defined.name);
    } else {
      directory = path.join(this.root, `.${table.resourceKind}`, table.name);
    }

    const engineKey = `${source.resourceKind}:${source.name}`;
    let engine = this.enginesByStore.get(engineKey);
    if (engine === undefined) {
      engine = new LocalFileStoreEngine({
        directory,
        partitionKey: source.partitionKey,
        sortKey: source.sortKey,
        indexes: source.indexes,
      });
      this.enginesByStore.set(engineKey, engine);
    }
    return ok(engine);
  }
}

/**
 * The transaction engine of `walde dev`: under the process-wide lock it
 * reads every document the operations target, evaluates every condition
 * (a `create` whose document exists answers `exists`), and only when all
 * hold prepares every write, then writes each file atomically. No conflict
 * is ever produced locally.
 */
export class LocalFileStoreTransactionEngine implements IStoreTransactionEngine {
  constructor(private readonly engineOf: (table: StoreTable) => Result<LocalFileStoreEngine, WaldeError>) {}

  /** A snapshot read: every document read under the lock every local write takes, so no write lands between them. */
  async read(reads: readonly StoreTransactionRead[]): Promise<Result<Option<StoreAttributes>[], WaldeError>> {
    return await withLocalStoreLock(async (): Promise<Result<Option<StoreAttributes>[], WaldeError>> => {
      const documents: Option<StoreAttributes>[] = [];
      for (const read of reads) {
        const engine = this.engineOf(read.table);
        if (engine.isErr()) {
          return err(engine.unwrapErr());
        }
        const document = await engine.unwrap().readDocument(read.key, 'transaction read');
        if (document.isErr()) {
          return err(document.unwrapErr());
        }
        const value = document.unwrap();
        documents.push(value === undefined ? none() : some(value));
      }
      return ok(documents);
    });
  }

  async transact(operations: readonly StoreTransactionOperation[]): Promise<Result<StoreTransactionEngineOutcome, WaldeError>> {
    return await withLocalStoreLock(async (): Promise<Result<StoreTransactionEngineOutcome, WaldeError>> => {
      const engines: LocalFileStoreEngine[] = [];
      const current: Array<Record<string, unknown> | undefined> = [];
      for (const operation of operations) {
        const engine = this.engineOf(operation.table);
        if (engine.isErr()) {
          return err(engine.unwrapErr());
        }
        const document = await engine.unwrap().readDocument(operation.key, 'transaction');
        if (document.isErr()) {
          return err(document.unwrapErr());
        }
        engines.push(engine.unwrap());
        current.push(document.unwrap());
      }

      const reasons: StoreTransactionEngineReason[] = operations.map((operation, position): StoreTransactionEngineReason => {
        const document = current[position];
        if (operation.kind === 'create') {
          return document === undefined ? 'none' : 'exists';
        }
        if ((operation.kind === 'update' || operation.kind === 'check') && operation.when !== undefined) {
          return evaluateLocalStoreCondition(operation.when, document) ? 'none' : 'condition-failed';
        }
        return 'none';
      });
      if (reasons.some((reason) => reason !== 'none')) {
        return ok({ outcome: 'cancelled', reasons });
      }

      const writes: Array<{ engine: LocalFileStoreEngine; write: LocalStoreWrite }> = [];
      for (const [position, operation] of operations.entries()) {
        const engine = engines[position];
        if (operation.kind === 'check') {
          continue;
        }
        if (operation.kind === 'delete') {
          writes.push({ engine, write: { key: operation.key, attributes: null } });
          continue;
        }
        const prepared = operation.kind === 'update'
          ? engine.applyUpdate(operation.key, current[position], operation.set, operation.add)
          : engine.prepareDocument(operation.key, { ...operation.attributes, ...keyAttributesOf(operation) });
        if (prepared.isErr()) {
          return err(prepared.unwrapErr());
        }
        writes.push({ engine, write: { key: operation.key, attributes: prepared.unwrap() } });
      }

      for (const { engine, write } of writes) {
        const applied = await engine.apply(write, 'transaction');
        if (applied.isErr()) {
          return err(applied.unwrapErr());
        }
      }
      return ok({ outcome: 'committed' });
    });
  }
}

function keyAttributesOf(operation: StoreTransactionOperation): Record<string, unknown> {
  const { key } = operation;
  return key.sort === undefined ? { [key.name]: key.value } : { [key.name]: key.value, [key.sort.name]: key.sort.value };
}

/** The class name the store file must export, for the message that names the missing file. */
function pascalOf(storeName: string): string {
  return storeName
    .split('-')
    .map((part) => (part.length > 0 ? part[0].toUpperCase() + part.slice(1) : ''))
    .join('');
}
