import { err, none, ok, some } from '@/std';
import type { Option, Result } from '@/std';
import { WaldeStoreEngineError, WaldeStoreIndexNotReadyError } from '@/sdk/domain/errors';
import type { WaldeError } from '@/sdk/domain/errors';
import type { StoreAttributes, StoreKey, StoreTable } from '@/sdk/domain/entities/store-definition';
import type { IStoreEngine, IStoreTransactionEngine, StoreEngineGetOptions } from '@/sdk/domain/ports/out/store-engine';
import type {
  StoreEngineCreateOutcome,
  StoreEnginePage,
  StoreEngineQuery,
  StoreEngineScan,
  StoreEngineUpdate,
  StoreEngineUpdateOutcome,
  StoreTransactionEngineOutcome,
  StoreTransactionEngineReason,
  StoreTransactionOperation,
  StoreTransactionRead,
} from '@/sdk/domain/ports/out/store-engine';
import {
  DynamoDBExpressionNames,
  conditionExpression,
  keyConditionExpression,
  updateExpression,
} from './dynamodb-store-expressions';

/**
 * The slice of the AWS document client the engine uses: `send`, answering
 * each command's output with native JavaScript values. Structural, so the
 * engine can be built over a stub.
 */
export interface DynamoDBStoreClient {
  send(command: unknown): Promise<unknown>;
}

/**
 * The document commands the engine sends, as constructors over plain
 * input objects. The factory hands the real ones in with the client, so the
 * engine module itself never imports the AWS SDK: a Lambda that never
 * touches a store never loads it.
 */
export interface DynamoDBStoreCommands {
  PutCommand: new (input: Record<string, unknown>) => unknown;
  GetCommand: new (input: Record<string, unknown>) => unknown;
  DeleteCommand: new (input: Record<string, unknown>) => unknown;
  ScanCommand: new (input: Record<string, unknown>) => unknown;
  UpdateCommand: new (input: Record<string, unknown>) => unknown;
  QueryCommand: new (input: Record<string, unknown>) => unknown;
  TransactWriteCommand: new (input: Record<string, unknown>) => unknown;
  /** The snapshot read of the transaction engine's internal `read`. */
  TransactGetCommand?: new (input: Record<string, unknown>) => unknown;
}

export interface DynamoDBStoreEngineParams {
  client: DynamoDBStoreClient;
  commands: DynamoDBStoreCommands;
  /** The full name of the store's table, derived from the site id. */
  tableName: string;
  /** The store's name, for the messages an engine error carries. */
  storeName: string;
  /** The table's key attributes and indexes; a table keyed by its partition key alone when absent. */
  table?: StoreTable;
}

/** The IAM error a role without access to a table answers. */
export const IAM_REFUSAL_ERROR_NAME = 'AccessDeniedException';

/** The operations the engine performs, as its errors name them. */
export type StoreEngineOperation = 'put' | 'create' | 'get' | 'delete' | 'update' | 'scan' | 'query' | 'transaction' | 'transaction read';

/** The error DynamoDB answers a write whose condition failed. */
export const CONDITIONAL_CHECK_FAILED_ERROR_NAME = 'ConditionalCheckFailedException';

/** The error DynamoDB answers a cancelled transaction, with one reason per action. */
export const TRANSACTION_CANCELED_ERROR_NAME = 'TransactionCanceledException';

function errorName(error: unknown): string {
  return error instanceof Error ? error.name : typeof error === 'object' && error !== null ? String((error as { name?: unknown }).name ?? '') : '';
}

/**
 * Whether a query failed because its index is still being built. DynamoDB
 * words that refusal as it words a query on an index the table does not
 * have: a `ValidationException` reading `The table does not have the
 * specified index: <name>`. Four live runs answered this one shape about a
 * second after the `UpdateTable` that started the build (pipeline
 * executions `1a389cde` to `583ea03d`; the contract suite pins the
 * wording, and the mock answers it). The engine refuses an index the store
 * does not declare before it sends, so the answer concerns the declared
 * index, which the table does not have yet.
 */
export function isIndexNotReadyError(error: unknown): boolean {
  return errorName(error) === 'ValidationException'
    && error instanceof Error
    && /^The table does not have the specified index: /.test(error.message);
}

export interface ToStoreEngineErrorInput {
  storeName: string;
  tableName: string;
  operation: StoreEngineOperation;
  error: unknown;
}

/** The key attributes of a key, as DynamoDB takes them. */
export function keyAttributes(key: StoreKey): Record<string, string> {
  return key.sort === undefined ? { [key.name]: key.value } : { [key.name]: key.value, [key.sort.name]: key.sort.value };
}

/** The parts of an `UpdateItem` (or a transaction's `Update`) after the table name. */
function updateRequest(key: StoreKey, input: Pick<StoreEngineUpdate, 'set' | 'add' | 'when'>): Record<string, unknown> {
  const names = new DynamoDBExpressionNames();
  const update = updateExpression(input.set, input.add, names);
  const condition = input.when === undefined ? undefined : conditionExpression(input.when, names);
  return {
    Key: keyAttributes(key),
    UpdateExpression: update,
    ...(condition === undefined ? {} : { ConditionExpression: condition }),
    ...names.attributes(),
  };
}

function pageOf(response: unknown): StoreEnginePage {
  const page = response as { Items?: StoreAttributes[]; LastEvaluatedKey?: Record<string, unknown> } | undefined;
  const lastEvaluatedKey = page?.LastEvaluatedKey;
  return {
    items: page?.Items ?? [],
    nextCursor: lastEvaluatedKey === undefined || Object.keys(lastEvaluatedKey).length === 0 ? '' : encodeCursor(lastEvaluatedKey),
  };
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
  private readonly table: StoreTable;

  constructor(params: DynamoDBStoreEngineParams) {
    this.client = params.client;
    this.commands = params.commands;
    this.tableName = params.tableName;
    this.storeName = params.storeName;
    this.table = params.table ?? { resourceKind: 'store', name: params.storeName, partitionKey: '', sortKey: null, indexes: [] };
  }

  async put(key: StoreKey, attributes: StoreAttributes): Promise<Result<void, WaldeError>> {
    try {
      await this.client.send(new this.commands.PutCommand({ TableName: this.tableName, Item: { ...attributes, ...keyAttributes(key) } }));
      return ok(undefined);
    } catch (error) {
      return err(this.engineError('put', error));
    }
  }

  /**
   * A put under `attribute_not_exists` on the partition key: a document
   * with the key already stored is left as it is and answered `exists`.
   */
  async create(key: StoreKey, attributes: StoreAttributes): Promise<Result<StoreEngineCreateOutcome, WaldeError>> {
    const names = new DynamoDBExpressionNames();
    const condition = conditionExpression({ kind: 'notExists', attribute: key.name }, names);
    try {
      await this.client.send(new this.commands.PutCommand({
        TableName: this.tableName,
        Item: { ...attributes, ...keyAttributes(key) },
        ConditionExpression: condition,
        ...names.attributes(),
      }));
      return ok({ outcome: 'created' });
    } catch (error) {
      if (errorName(error) === CONDITIONAL_CHECK_FAILED_ERROR_NAME) {
        return ok({ outcome: 'exists' });
      }
      return err(this.engineError('create', error));
    }
  }

  /**
   * One `UpdateItem`: `SET` for the attributes set, `ADD` for the numbers
   * added, under the condition when there is one. A failed condition is
   * answered `condition-failed`.
   */
  async update(input: StoreEngineUpdate): Promise<Result<StoreEngineUpdateOutcome, WaldeError>> {
    try {
      await this.client.send(new this.commands.UpdateCommand({ TableName: this.tableName, ...updateRequest(input.key, input) }));
      return ok({ outcome: 'updated' });
    } catch (error) {
      if (errorName(error) === CONDITIONAL_CHECK_FAILED_ERROR_NAME) {
        return ok({ outcome: 'condition-failed' });
      }
      return err(this.engineError('update', error));
    }
  }

  /**
   * One page of one partition, in sort-key order: strongly consistent on
   * the table, eventually consistent on an index. A query of an index still
   * being built resolves to `WaldeStoreIndexNotReadyError`.
   */
  async query(input: StoreEngineQuery): Promise<Result<StoreEnginePage, WaldeError>> {
    const index = input.index === undefined ? undefined : this.table.indexes.find((candidate) => candidate.name === input.index);
    if (input.index !== undefined && index === undefined) {
      return err(new WaldeStoreEngineError(
        `Store "${this.storeName}": the query failed: the store declares no index "${input.index}".`,
        undefined,
        { store: this.storeName, tableName: this.tableName, operation: 'query', index: input.index },
      ));
    }
    const partitionKey = index === undefined ? this.table.partitionKey : index.partitionKey;
    const sortKey = index === undefined ? this.table.sortKey : index.sortKey;
    const names = new DynamoDBExpressionNames();
    const keyCondition = keyConditionExpression(partitionKey, input.partitionValue, sortKey, input.range, names);
    let response: unknown;
    try {
      response = await this.client.send(new this.commands.QueryCommand({
        TableName: this.tableName,
        ...(index === undefined ? { ConsistentRead: true } : { IndexName: index.name }),
        KeyConditionExpression: keyCondition,
        ...names.attributes(),
        ScanIndexForward: input.descending !== true,
        Limit: input.limit,
        ExclusiveStartKey: input.cursor === undefined || input.cursor === '' ? undefined : decodeCursor(input.cursor),
      }));
    } catch (error) {
      if (index !== undefined && isIndexNotReadyError(error)) {
        const cause = error instanceof Error ? error : undefined;
        return err(new WaldeStoreIndexNotReadyError(
          `Store "${this.storeName}": the index "${index.name}" is still being built and answers no query yet; DynamoDB backfills an index added by a push after the deploy ends. Retry once it is active.`,
          cause,
          { store: this.storeName, index: index.name, tableName: this.tableName },
        ));
      }
      return err(this.engineError('query', error));
    }
    return ok(pageOf(response));
  }

  async get(key: StoreKey, options?: StoreEngineGetOptions): Promise<Result<Option<StoreAttributes>, WaldeError>> {
    let response: unknown;
    try {
      response = await this.client.send(new this.commands.GetCommand({
        TableName: this.tableName,
        Key: this.keyOf(key),
        ...(options?.consistent === true ? { ConsistentRead: true } : {}),
      }));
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
    return ok(pageOf(response));
  }

  private keyOf(key: StoreKey): Record<string, unknown> {
    return keyAttributes(key);
  }

  private engineError(operation: StoreEngineOperation, error: unknown): WaldeStoreEngineError {
    return toStoreEngineError({ storeName: this.storeName, tableName: this.tableName, operation, error });
  }
}

export interface DynamoDBStoreTransactionEngineParams {
  client: DynamoDBStoreClient;
  commands: DynamoDBStoreCommands;
  /** The full name of a table of the site. */
  tableNameOf: (table: StoreTable) => string;
}

/**
 * The transaction engine: one `TransactWriteItems` over the operations, in
 * order. A cancellation is mapped position by position from its
 * `CancellationReasons`: `ConditionalCheckFailed` is `exists` on a `create`
 * and `condition-failed` on any other operation, `TransactionConflict` is
 * `conflict`, which the data plane retries, and `None` is `none`. Any other
 * reason (throttling, a validation error, a size limit) is an engine error
 * naming the reasons.
 */
export class DynamoDBStoreTransactionEngine implements IStoreTransactionEngine {
  constructor(private readonly params: DynamoDBStoreTransactionEngineParams) {}

  async transact(operations: readonly StoreTransactionOperation[]): Promise<Result<StoreTransactionEngineOutcome, WaldeError>> {
    const transactItems = operations.map((operation) => this.transactItem(operation));
    try {
      await this.params.client.send(new this.params.commands.TransactWriteCommand({ TransactItems: transactItems }));
      return ok({ outcome: 'committed' });
    } catch (error) {
      if (errorName(error) !== TRANSACTION_CANCELED_ERROR_NAME) {
        return err(this.engineError(operations, error));
      }
      const codes = ((error as { CancellationReasons?: Array<{ Code?: string }> }).CancellationReasons ?? [])
        .map((reason) => reason?.Code ?? 'None');
      const reasons: StoreTransactionEngineReason[] = [];
      for (let position = 0; position < operations.length; position += 1) {
        const code = codes[position] ?? 'None';
        if (code === 'None') {
          reasons.push('none');
        } else if (code === 'ConditionalCheckFailed') {
          reasons.push(operations[position].kind === 'create' ? 'exists' : 'condition-failed');
        } else if (code === 'TransactionConflict') {
          reasons.push('conflict');
        } else {
          return err(this.engineError(operations, error, codes));
        }
      }
      return ok({ outcome: 'cancelled', reasons });
    }
  }

  /**
   * One `TransactGetItems` over the documents, a serializable snapshot of
   * at most 100 of them; each answer is in the order asked, `none` for a
   * missing document.
   */
  async read(reads: readonly StoreTransactionRead[]): Promise<Result<Option<StoreAttributes>[], WaldeError>> {
    if (reads.length === 0) {
      return ok([]);
    }
    const TransactGetCommand = this.params.commands.TransactGetCommand;
    if (TransactGetCommand === undefined) {
      throw new Error('DynamoDBStoreTransactionEngine.read requires the TransactGetCommand of @aws-sdk/lib-dynamodb.');
    }
    try {
      const output = await this.params.client.send(new TransactGetCommand({
        TransactItems: reads.map((read) => ({ Get: { TableName: this.params.tableNameOf(read.table), Key: keyAttributes(read.key) } })),
      })) as { Responses?: Array<{ Item?: StoreAttributes } | undefined> };
      const responses = output.Responses ?? [];
      return ok(reads.map((_read, position): Option<StoreAttributes> => {
        const item = responses[position]?.Item;
        return item === undefined ? none() : some(item);
      }));
    } catch (error) {
      const tables = [...new Set(reads.map((read) => read.table.name))];
      return err(toStoreEngineError({
        storeName: tables.join('", "'),
        tableName: [...new Set(reads.map((read) => this.params.tableNameOf(read.table)))].join(', '),
        operation: 'transaction read',
        error,
      }));
    }
  }

  private transactItem(operation: StoreTransactionOperation): Record<string, unknown> {
    const TableName = this.params.tableNameOf(operation.table);
    switch (operation.kind) {
      case 'create': {
        const names = new DynamoDBExpressionNames();
        const condition = conditionExpression({ kind: 'notExists', attribute: operation.key.name }, names);
        return { Put: { TableName, Item: { ...operation.attributes, ...keyAttributes(operation.key) }, ConditionExpression: condition, ...names.attributes() } };
      }
      case 'put':
        return { Put: { TableName, Item: { ...operation.attributes, ...keyAttributes(operation.key) } } };
      case 'update':
        return { Update: { TableName, ...updateRequest(operation.key, operation) } };
      case 'delete':
        return { Delete: { TableName, Key: keyAttributes(operation.key) } };
      case 'check': {
        const names = new DynamoDBExpressionNames();
        const condition = conditionExpression(operation.when, names);
        return { ConditionCheck: { TableName, Key: keyAttributes(operation.key), ConditionExpression: condition, ...names.attributes() } };
      }
    }
  }

  private engineError(operations: readonly StoreTransactionOperation[], error: unknown, codes?: string[]): WaldeStoreEngineError {
    const stores = [...new Set(operations.map((operation) => operation.table.name))];
    const failure = toStoreEngineError({
      storeName: stores.join('", "'),
      tableName: [...new Set(operations.map((operation) => this.params.tableNameOf(operation.table)))].join(', '),
      operation: 'transaction',
      error,
    });
    if (codes === undefined) {
      return failure;
    }
    return new WaldeStoreEngineError(
      `${failure.message} Cancellation reasons, by operation: ${codes.join(', ')}.`,
      failure.cause,
      { ...failure.details, reasons: codes },
    );
  }
}
