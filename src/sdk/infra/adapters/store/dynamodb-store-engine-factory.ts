import { err, ok } from '@/std';
import type { Result } from '@/std';
import { WaldeConfigurationError } from '@/sdk/domain/errors';
import type { WaldeError } from '@/sdk/domain/errors';
import { storeTableName } from '@/sdk/domain/entities/store-table-name';
import type { StoreTable } from '@/sdk/domain/entities/store-definition';
import { STORE_TABLE_RESOURCE_KIND } from '@/sdk/domain/entities/store-definition';
import type { IStoreEngine, IStoreEngineFactory, IStoreTransactionEngine } from '@/sdk/domain/ports/out/store-engine';
import { DynamoDBStoreEngine, DynamoDBStoreTransactionEngine } from './dynamodb-store-engine';
import type { DynamoDBStoreClient, DynamoDBStoreCommands } from './dynamodb-store-engine';

/**
 * The environment variable the deploy path injects into every user Cloud
 * Lambda, from which a store's table name is derived.
 */
export const SITE_ID_ENVIRONMENT_VARIABLE = 'WALDE_SITE_ID';

/**
 * The AWS client classes the engine needs: the table client, the document
 * client built over it, and the document commands. Structural, so the
 * factory can be tested with a stub module.
 */
export interface DynamoDBStoreClientModule extends DynamoDBStoreCommands {
  DynamoDBClient: new (config?: Record<string, unknown>) => unknown;
  DynamoDBDocumentClient: {
    from(client: unknown, config?: Record<string, unknown>): DynamoDBStoreClient;
  };
}

export type LoadDynamoDBStoreClientModule = () => Promise<DynamoDBStoreClientModule>;

let clientModulePromise: Promise<DynamoDBStoreClientModule> | null = null;

/**
 * Load the AWS client modules: `@aws-sdk/client-dynamodb` for the table
 * client and `@aws-sdk/lib-dynamodb` for the document client and its
 * commands. The SDK's own entry never imports them statically — the first
 * store operation that resolves pays for them, so a Lambda that never
 * touches a store never loads them. The promise is cached at module level,
 * so every factory of the process shares one load.
 */
export const loadDynamoDBStoreClientModule: LoadDynamoDBStoreClientModule = (): Promise<DynamoDBStoreClientModule> => {
  if (clientModulePromise === null) {
    clientModulePromise = (async (): Promise<DynamoDBStoreClientModule> => {
      const [table, document] = await Promise.all([import('@aws-sdk/client-dynamodb'), import('@aws-sdk/lib-dynamodb')]);
      return {
        DynamoDBClient: table.DynamoDBClient as unknown as DynamoDBStoreClientModule['DynamoDBClient'],
        DynamoDBDocumentClient: document.DynamoDBDocumentClient as unknown as DynamoDBStoreClientModule['DynamoDBDocumentClient'],
        PutCommand: document.PutCommand as unknown as DynamoDBStoreCommands['PutCommand'],
        GetCommand: document.GetCommand as unknown as DynamoDBStoreCommands['GetCommand'],
        DeleteCommand: document.DeleteCommand as unknown as DynamoDBStoreCommands['DeleteCommand'],
        ScanCommand: document.ScanCommand as unknown as DynamoDBStoreCommands['ScanCommand'],
        UpdateCommand: document.UpdateCommand as unknown as DynamoDBStoreCommands['UpdateCommand'],
        QueryCommand: document.QueryCommand as unknown as DynamoDBStoreCommands['QueryCommand'],
        TransactWriteCommand: document.TransactWriteCommand as unknown as DynamoDBStoreCommands['TransactWriteCommand'],
        TransactGetCommand: document.TransactGetCommand as unknown as DynamoDBStoreCommands['TransactGetCommand'],
      };
    })();
  }
  return clientModulePromise;
};

/**
 * How a stored Number reads back: an integer beyond 2^53 as a `bigint`, so
 * no digit of the 38 DynamoDB keeps is lost, and any other number as a
 * JavaScript number.
 */
export function readStoredNumber(value: string): number | bigint {
  const number = Number(value);
  if (/^-?\d+$/.test(value) && !Number.isSafeInteger(number)) {
    return BigInt(value);
  }
  return number;
}

/**
 * How the document client marshals a document, so it reaches the table as
 * its JSON shape: `undefined` values are dropped, empty strings are kept,
 * bigints are written as Numbers, and Numbers read back through
 * `readStoredNumber`.
 */
export function documentClientOptions(): Record<string, unknown> {
  return {
    marshallOptions: { removeUndefinedValues: true, convertEmptyValues: false },
    unmarshallOptions: { convertEmptyValues: false, wrapNumbers: readStoredNumber },
  };
}

/**
 * The full name of a table of a site: a store's is `storeTableName`, and a
 * table of another resource kind built on stores follows the same pattern,
 * `<siteId>-<resourceKind>-<name>`.
 */
export function siteTableName(siteId: string, table: Pick<StoreTable, 'resourceKind' | 'name'>): string {
  return table.resourceKind === STORE_TABLE_RESOURCE_KIND
    ? storeTableName(siteId, table.name)
    : `${siteId}-${table.resourceKind}-${table.name}`;
}

export interface DynamoDBStoreEngineFactoryParams {
  /** The site id the deploy path injected, or nothing outside a deployed Lambda. */
  readSiteId: () => string | undefined;
  /** Loads the client modules; the default is the cached dynamic import. */
  loadClientModule: LoadDynamoDBStoreClientModule;
}

/**
 * The production factory: one engine per store definition, over one document
 * client shared by the process. The site id is read when an engine is
 * requested — at resolve time, inside the Lambda — and a missing or empty
 * value is the configuration error that names the variable and says the
 * deploy path injects it.
 */
export class DynamoDBStoreEngineFactory implements IStoreEngineFactory {
  private readonly params: DynamoDBStoreEngineFactoryParams;
  private readonly enginesByStore: Map<string, DynamoDBStoreEngine>;
  private clientPromise: Promise<DynamoDBStoreClient> | null;
  private commands: DynamoDBStoreCommands | null;

  constructor(params?: Partial<DynamoDBStoreEngineFactoryParams>) {
    this.params = {
      readSiteId: params?.readSiteId ?? ((): string | undefined => process.env[SITE_ID_ENVIRONMENT_VARIABLE]),
      loadClientModule: params?.loadClientModule ?? loadDynamoDBStoreClientModule,
    };
    this.enginesByStore = new Map<string, DynamoDBStoreEngine>();
    this.clientPromise = null;
    this.commands = null;
  }

  async engineOf(table: StoreTable): Promise<Result<IStoreEngine, WaldeError>> {
    const siteId = this.siteId(table.name);
    if (siteId.isErr()) {
      return err(siteId.unwrapErr());
    }

    const engineKey = `${table.resourceKind}:${table.name}`;
    let engine = this.enginesByStore.get(engineKey);
    if (engine === undefined) {
      const client = await this.client();
      engine = new DynamoDBStoreEngine({
        client,
        commands: this.commands as DynamoDBStoreCommands,
        tableName: siteTableName(siteId.unwrap(), table),
        storeName: table.name,
        table,
      });
      this.enginesByStore.set(engineKey, engine);
    }
    return ok(engine);
  }

  async transactionEngine(): Promise<Result<IStoreTransactionEngine, WaldeError>> {
    const siteId = this.siteId('');
    if (siteId.isErr()) {
      return err(siteId.unwrapErr());
    }
    const client = await this.client();
    const id = siteId.unwrap();
    return ok(new DynamoDBStoreTransactionEngine({
      client,
      commands: this.commands as DynamoDBStoreCommands,
      tableNameOf: (table): string => siteTableName(id, table),
    }));
  }

  private siteId(store: string): Result<string, WaldeConfigurationError> {
    const siteId = this.params.readSiteId()?.trim();
    if (siteId === undefined || siteId === '') {
      return err(new WaldeConfigurationError(
        `${SITE_ID_ENVIRONMENT_VARIABLE} is not configured. A store derives the name of its table from the site id, which the deploy path injects into every user Cloud Lambda.`,
        store === '' ? { environmentVariable: SITE_ID_ENVIRONMENT_VARIABLE } : { environmentVariable: SITE_ID_ENVIRONMENT_VARIABLE, store },
      ));
    }
    return ok(siteId);
  }

  /**
   * The process's one document client, built the first time a store asks
   * for it: the client modules are imported lazily and the client configured
   * to marshal a document as its JSON shape. The module's commands are kept
   * beside it, the ones that client accepts.
   */
  private async client(): Promise<DynamoDBStoreClient> {
    if (this.clientPromise === null) {
      this.clientPromise = this.params.loadClientModule().then((module): DynamoDBStoreClient => {
        this.commands = {
          PutCommand: module.PutCommand,
          GetCommand: module.GetCommand,
          DeleteCommand: module.DeleteCommand,
          ScanCommand: module.ScanCommand,
          UpdateCommand: module.UpdateCommand,
          QueryCommand: module.QueryCommand,
          TransactWriteCommand: module.TransactWriteCommand,
          TransactGetCommand: module.TransactGetCommand,
        };
        const table = new module.DynamoDBClient();
        return module.DynamoDBDocumentClient.from(table, documentClientOptions());
      });
    }
    return await this.clientPromise;
  }
}
