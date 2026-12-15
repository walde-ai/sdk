import { err, none, ok, some } from '@/std';
import type { Option, Result } from '@/std';
import { WaldeStoreEngineError } from '@/sdk/domain/errors';
import type { WaldeError } from '@/sdk/domain/errors';
import type { StoreAttributes, StoreKey } from '@/sdk/domain/entities/store-definition';
import type { IStoreEngine } from '@/sdk/domain/ports/out/store-engine';
import type { StoreEnginePage, StoreEngineScan } from '@/sdk/domain/ports/out/store-engine';

/**
 * The slice of the AWS document client the engine uses: `send`, answering
 * each command's output with native JavaScript values. Structural, so the
 * engine can be built over a stub.
 */
export interface DynamoDBStoreClient {
  send(command: unknown): Promise<unknown>;
}

/**
 * The four document commands the engine sends, as constructors over plain
 * input objects. The factory hands the real ones in with the client, so the
 * engine module itself never imports the AWS SDK: a Lambda that never
 * touches a store never loads it.
 */
export interface DynamoDBStoreCommands {
  PutCommand: new (input: Record<string, unknown>) => unknown;
  GetCommand: new (input: Record<string, unknown>) => unknown;
  DeleteCommand: new (input: Record<string, unknown>) => unknown;
  ScanCommand: new (input: Record<string, unknown>) => unknown;
}

export interface DynamoDBStoreEngineParams {
  client: DynamoDBStoreClient;
  commands: DynamoDBStoreCommands;
  /** The full name of the store's table, derived from the site id. */
  tableName: string;
  /** The store's name, for the messages an engine error carries. */
  storeName: string;
}

/** The IAM error a role without access to a table answers. */
export const IAM_REFUSAL_ERROR_NAME = 'AccessDeniedException';

/** The operations the engine performs, as its errors name them. */
export type StoreEngineOperation = 'put' | 'get' | 'delete' | 'scan';

export interface ToStoreEngineErrorInput {
  storeName: string;
  tableName: string;
  operation: StoreEngineOperation;
  error: unknown;
}

function encodeCursor(lastEvaluatedKey: Record<string, unknown>): string {
  return Buffer.from(JSON.stringify(lastEvaluatedKey), 'utf8').toString('base64url');
}

function decodeCursor(cursor: string): Record<string, unknown> | undefined {
  const parsed: unknown = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'));
  return typeof parsed === 'object' && parsed !== null ? parsed as Record<string, unknown> : undefined;
}

/**
 * Map an engine failure to the error the operation resolves to: an IAM
 * refusal carries the IAM error name and says what to declare; anything
 * else carries the engine's error name and message.
 */
export function toStoreEngineError(input: ToStoreEngineErrorInput): WaldeStoreEngineError {
  const cause = input.error instanceof Error ? input.error : new Error(String(input.error));
  const errorName = cause.name;
  const refusal = errorName === IAM_REFUSAL_ERROR_NAME
    ? ' The role this function runs under holds no access to the table; declare the store on the handler with the access it needs and push again.'
    : '';
  return new WaldeStoreEngineError(
    `Store "${input.storeName}": the ${input.operation} failed (${errorName}): ${cause.message}.${refusal}`,
    cause,
    { store: input.storeName, tableName: input.tableName, operation: input.operation, errorName },
  );
}

/**
 * The production engine: one DynamoDB table per store, reached through the
 * AWS document client so a document travels as its JSON shape — the client
 * drops `undefined` values and keeps empty strings. The table's partition key
 * is the store's key. The engine holds no schema logic, which stays above the
 * port and is shared with the local engine, and no AWS import: the client and
 * the commands are handed in by the factory that loaded them lazily.
 */
export class DynamoDBStoreEngine implements IStoreEngine {
  private readonly client: DynamoDBStoreClient;
  private readonly commands: DynamoDBStoreCommands;
  private readonly tableName: string;
  private readonly storeName: string;

  constructor(params: DynamoDBStoreEngineParams) {
    this.client = params.client;
    this.commands = params.commands;
    this.tableName = params.tableName;
    this.storeName = params.storeName;
  }

  async put(key: StoreKey, attributes: StoreAttributes): Promise<Result<void, WaldeError>> {
    try {
      await this.client.send(new this.commands.PutCommand({ TableName: this.tableName, Item: { ...attributes, [key.name]: key.value } }));
      return ok(undefined);
    } catch (error) {
      return err(this.engineError('put', error));
    }
  }

  async get(key: StoreKey): Promise<Result<Option<StoreAttributes>, WaldeError>> {
    let response: unknown;
    try {
      response = await this.client.send(new this.commands.GetCommand({ TableName: this.tableName, Key: this.keyOf(key) }));
    } catch (error) {
      return err(this.engineError('get', error));
    }
    const item = (response as { Item?: StoreAttributes } | undefined)?.Item;
    return ok(item === undefined ? none() : some(item));
  }

  async delete(key: StoreKey): Promise<Result<void, WaldeError>> {
    try {
      await this.client.send(new this.commands.DeleteCommand({ TableName: this.tableName, Key: this.keyOf(key) }));
      return ok(undefined);
    } catch (error) {
      return err(this.engineError('delete', error));
    }
  }

  async scan(input: StoreEngineScan): Promise<Result<StoreEnginePage, WaldeError>> {
    let response: unknown;
    try {
      response = await this.client.send(new this.commands.ScanCommand({
        TableName: this.tableName,
        Limit: input.limit,
        ExclusiveStartKey: input.cursor === undefined || input.cursor === '' ? undefined : decodeCursor(input.cursor),
      }));
    } catch (error) {
      return err(this.engineError('scan', error));
    }
    const page = response as { Items?: StoreAttributes[]; LastEvaluatedKey?: Record<string, unknown> } | undefined;
    const lastEvaluatedKey = page?.LastEvaluatedKey;
    return ok({
      items: page?.Items ?? [],
      nextCursor: lastEvaluatedKey === undefined || Object.keys(lastEvaluatedKey).length === 0 ? '' : encodeCursor(lastEvaluatedKey),
    });
  }

  private keyOf(key: StoreKey): Record<string, unknown> {
    return { [key.name]: key.value };
  }

  private engineError(operation: StoreEngineOperation, error: unknown): WaldeStoreEngineError {
    return toStoreEngineError({ storeName: this.storeName, tableName: this.tableName, operation, error });
  }
}
