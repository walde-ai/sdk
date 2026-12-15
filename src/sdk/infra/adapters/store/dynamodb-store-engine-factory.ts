import { err, ok } from '@/std';
import type { Result } from '@/std';
import { WaldeConfigurationError } from '@/sdk/domain/errors';
import type { WaldeError } from '@/sdk/domain/errors';
import { storeTableName } from '@/sdk/domain/entities/store-table-name';
import type { StoreDefinition } from '@/sdk/domain/entities/store-definition';
import type { IStoreEngine, IStoreEngineFactory } from '@/sdk/domain/ports/out/store-engine';
import { DynamoDBStoreEngine } from './dynamodb-store-engine';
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
      };
    })();
  }
  return clientModulePromise;
};

/**
 * How the document client marshals a document, so it reaches the table as
 * its JSON shape: `undefined` values are dropped and empty strings are kept.
 */
export function documentClientOptions(): Record<string, unknown> {
  return {
    marshallOptions: { removeUndefinedValues: true, convertEmptyValues: false },
    unmarshallOptions: { convertEmptyValues: false },
  };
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

  async engineOf(definition: StoreDefinition): Promise<Result<IStoreEngine, WaldeError>> {
    const siteId = this.params.readSiteId()?.trim();
    if (siteId === undefined || siteId === '') {
      return err(new WaldeConfigurationError(
        `${SITE_ID_ENVIRONMENT_VARIABLE} is not configured. A store derives the name of its table from the site id, which the deploy path injects into every user Cloud Lambda.`,
        { environmentVariable: SITE_ID_ENVIRONMENT_VARIABLE, store: definition.name },
      ));
    }

    let engine = this.enginesByStore.get(definition.name);
    if (engine === undefined) {
      const client = await this.client();
      engine = new DynamoDBStoreEngine({
        client,
        commands: this.commands as DynamoDBStoreCommands,
        tableName: storeTableName(siteId, definition.name),
        storeName: definition.name,
      });
      this.enginesByStore.set(definition.name, engine);
    }
    return ok(engine);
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
        };
        const table = new module.DynamoDBClient();
        return module.DynamoDBDocumentClient.from(table, documentClientOptions());
      });
    }
    return await this.clientPromise;
  }
}
