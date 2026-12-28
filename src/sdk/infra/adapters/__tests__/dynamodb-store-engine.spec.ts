import { DeleteCommand, GetCommand, PutCommand, QueryCommand, ScanCommand, TransactGetCommand, TransactWriteCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';
import { describe, expect, it } from 'vitest';

import { WaldeConfigurationError, WaldeStoreEngineError, WaldeStoreIndexNotReadyError } from '@/sdk/domain/errors';
import { StoreDefinitionReader } from '@/sdk/domain/entities/store-definition-reader';
import { WaldeStore } from '@/sdk/domain/entities/store';
import type { IStoreEngine } from '@/sdk/domain/ports/out/store-engine';
import { IAM_REFUSAL_ERROR_NAME, DynamoDBStoreEngine, DynamoDBStoreTransactionEngine } from '../store/dynamodb-store-engine';
import type { StoreTable } from '@/sdk/domain/entities/store-definition';
import type { DynamoDBStoreClient, DynamoDBStoreClientModule, DynamoDBStoreCommands } from '../store/dynamodb-store-engine';
import { SITE_ID_ENVIRONMENT_VARIABLE, DynamoDBStoreEngineFactory, documentClientOptions, loadDynamoDBStoreClientModule, readStoredNumber, siteTableName } from '../store/dynamodb-store-engine-factory';

/**
 * The production engine and its factory over a stubbed document client: the
 * commands are the real document commands, so their input proves what would
 * reach the table, and the client answers canned outputs.
 */

const REAL_COMMANDS: DynamoDBStoreCommands = { PutCommand, GetCommand, DeleteCommand, ScanCommand, UpdateCommand, QueryCommand, TransactWriteCommand, TransactGetCommand };

class StubDocumentClient implements DynamoDBStoreClient {
  readonly sent: Array<{ name: string; input: Record<string, unknown> }> = [];
  respond: (command: { name: string; input: Record<string, unknown> }) => unknown | Promise<unknown> = (): unknown => ({});

  async send(command: unknown): Promise<unknown> {
    const entry = { name: (command as { constructor: { name: string } }).constructor.name, input: (command as { input: Record<string, unknown> }).input };
    this.sent.push(entry);
    return await this.respond(entry);
  }
}

function makeEngine(client: StubDocumentClient, storeName = 'leads'): DynamoDBStoreEngine {
  return new DynamoDBStoreEngine({ client, commands: REAL_COMMANDS, tableName: 'site-123-store-leads', storeName });
}

class LeadsStore extends WaldeStore {
  static readonly partitionKey = 'email';
}

function refusal(): Error {
  return Object.assign(new Error('User is not authorized to perform: dynamodb:PutItem'), { name: IAM_REFUSAL_ERROR_NAME });
}

describe('DynamoDBStoreEngine', () => {
  it('puts the attributes with the key merged in, to the store table', async () => {
    const client = new StubDocumentClient();
    const result = await makeEngine(client).put({ name: 'email', value: 'ada@example.com' }, { firstName: 'Ada', note: '' });

    expect(result.isOk()).toBe(true);
    expect(client.sent).toEqual([{
      name: 'PutCommand',
      input: { TableName: 'site-123-store-leads', Item: { firstName: 'Ada', note: '', email: 'ada@example.com' } },
    }]);
  });

  it('gets by the key alone, strongly consistent: none when the table has no item, the attributes when it has one', async () => {
    const client = new StubDocumentClient();
    const engine = makeEngine(client);

    client.respond = (): unknown => ({});
    expect((await engine.get({ name: 'email', value: 'nobody' })).unwrap().isNone()).toBe(true);

    client.respond = (): unknown => ({ Item: { email: 'ada@example.com', firstName: 'Ada' } });
    const found = (await engine.get({ name: 'email', value: 'ada@example.com' })).unwrap();
    expect(found.isSome()).toBe(true);
    expect(found.value).toEqual({ email: 'ada@example.com', firstName: 'Ada' });
    expect(client.sent[1]).toEqual({ name: 'GetCommand', input: { TableName: 'site-123-store-leads', Key: { email: 'ada@example.com' }, ConsistentRead: true } });
  });

  it('deletes by the key', async () => {
    const client = new StubDocumentClient();
    expect((await makeEngine(client).delete({ name: 'email', value: 'ada@example.com' })).isOk()).toBe(true);
    expect(client.sent).toEqual([{ name: 'DeleteCommand', input: { TableName: 'site-123-store-leads', Key: { email: 'ada@example.com' } } }]);
  });

  it('scans one page: the limit and the decoded cursor go in, the items and the encoded next cursor come out', async () => {
    const client = new StubDocumentClient();
    const engine = makeEngine(client);

    client.respond = (): unknown => ({ Items: [{ email: 'a' }, { email: 'b' }], LastEvaluatedKey: { email: 'b' } });
    const first = (await engine.scan({ limit: 2 })).unwrap();
    expect(first.items).toEqual([{ email: 'a' }, { email: 'b' }]);
    // The cursor is opaque: the last evaluated key in an encoding a handler never reads.
    expect(first.nextCursor).toBe(Buffer.from(JSON.stringify({ email: 'b' }), 'utf8').toString('base64url'));
    expect(first.nextCursor).not.toContain('email');
    expect(client.sent[0]).toMatchObject({ name: 'ScanCommand', input: { TableName: 'site-123-store-leads', Limit: 2, ExclusiveStartKey: undefined } });

    client.respond = (): unknown => ({ Items: [{ email: 'c' }] });
    const second = (await engine.scan({ cursor: first.nextCursor })).unwrap();
    expect(second).toEqual({ items: [{ email: 'c' }], nextCursor: '' });
    expect(client.sent[1].input).toMatchObject({ ExclusiveStartKey: { email: 'b' } });
    expect('Limit' in client.sent[1].input).toBe(true);
    expect(client.sent[1].input.Limit).toBeUndefined();
  });

  it('reads the empty cursor as the start and an empty last evaluated key as the last page', async () => {
    const client = new StubDocumentClient();
    client.respond = (): unknown => ({ Items: [], LastEvaluatedKey: {} });
    expect((await makeEngine(client).scan({ cursor: '' })).unwrap()).toEqual({ items: [], nextCursor: '' });
    expect(client.sent[0].input.ExclusiveStartKey).toBeUndefined();
  });

  it('maps an IAM refusal to WaldeStoreEngineError carrying the IAM error name', async () => {
    const client = new StubDocumentClient();
    client.respond = (): unknown => Promise.reject(refusal());

    const error = (await makeEngine(client, 'leads').put({ name: 'email', value: 'a' }, { email: 'a' })).unwrapErr();

    expect(error).toBeInstanceOf(WaldeStoreEngineError);
    expect((error as WaldeStoreEngineError).details).toMatchObject({ store: 'leads', tableName: 'site-123-store-leads', operation: 'put', errorName: IAM_REFUSAL_ERROR_NAME });
    expect(error.message).toContain('Store "leads"');
    expect(error.message).toContain(IAM_REFUSAL_ERROR_NAME);
    expect(error.message).toContain('declare the store on the handler');
    expect(error.message).toContain('dynamodb:PutItem');
  });

  it('maps any other failure to WaldeStoreEngineError with the error name and message', async () => {
    const client = new StubDocumentClient();
    for (const [operation, run] of [
      ['get', (engine: DynamoDBStoreEngine): Promise<unknown> => engine.get({ name: 'email', value: 'a' })],
      ['delete', (engine: DynamoDBStoreEngine): Promise<unknown> => engine.delete({ name: 'email', value: 'a' })],
      ['scan', (engine: DynamoDBStoreEngine): Promise<unknown> => engine.scan({})],
    ] as const) {
      client.respond = (): unknown => Promise.reject(Object.assign(new Error('Table is being deleted'), { name: 'ResourceNotFound' }));
      const error = (await run(makeEngine(client))).unwrapErr() as WaldeStoreEngineError;
      expect(error, operation).toBeInstanceOf(WaldeStoreEngineError);
      expect(error.message, operation).toBe('Store "leads": the operation failed (ResourceNotFound): Table is being deleted.'.replace('the operation', `the ${operation}`));
      expect(error.details, operation).toMatchObject({ operation, errorName: 'ResourceNotFound' });
    }
  });

  it('maps a rejection that is not an Error to a WaldeStoreEngineError too', async () => {
    const client = new StubDocumentClient();
    client.respond = (): unknown => Promise.reject('socket hang up');
    const error = (await makeEngine(client).delete({ name: 'email', value: 'a' })).unwrapErr();
    expect(error).toBeInstanceOf(WaldeStoreEngineError);
    expect(error.message).toContain('socket hang up');
  });
});

const INVOICES: StoreTable = {
  resourceKind: 'store',
  name: 'invoices',
  partitionKey: 'customerId',
  sortKey: 'invoiceId',
  indexes: [
    { name: 'byStatus', partitionKey: 'status', sortKey: 'issuedAt' },
    { name: 'byNumber', partitionKey: 'number', sortKey: null },
  ],
};

function invoicesEngine(client: StubDocumentClient): DynamoDBStoreEngine {
  return new DynamoDBStoreEngine({ client, commands: REAL_COMMANDS, tableName: 'site-123-store-invoices', storeName: 'invoices', table: INVOICES });
}

const INVOICE_KEY = { name: 'customerId', value: 'cus_rossi', sort: { name: 'invoiceId', value: '2026-0042' } };

function failure(name: string, extra: Record<string, unknown> = {}): Error {
  return Object.assign(new Error(name), { name }, extra);
}

describe('DynamoDBStoreEngine: create, update, query', () => {
  it('puts and gets a composite key with both attributes', async () => {
    const client = new StubDocumentClient();
    const engine = invoicesEngine(client);
    await engine.put(INVOICE_KEY, { total: 1 });
    await engine.get(INVOICE_KEY);
    expect(client.sent[0].input.Item).toEqual({ total: 1, customerId: 'cus_rossi', invoiceId: '2026-0042' });
    expect(client.sent[1].input).toEqual({ TableName: 'site-123-store-invoices', Key: { customerId: 'cus_rossi', invoiceId: '2026-0042' }, ConsistentRead: true });
  });

  it('creates under attribute_not_exists on the partition key, answering exists on a failed condition', async () => {
    const client = new StubDocumentClient();
    const engine = invoicesEngine(client);
    expect((await engine.create(INVOICE_KEY, { total: 1 })).unwrap()).toEqual({ outcome: 'created' });
    expect(client.sent[0]).toEqual({
      name: 'PutCommand',
      input: {
        TableName: 'site-123-store-invoices',
        Item: { total: 1, customerId: 'cus_rossi', invoiceId: '2026-0042' },
        ConditionExpression: 'attribute_not_exists(#n0)',
        ExpressionAttributeNames: { '#n0': 'customerId' },
      },
    });

    client.respond = (): unknown => Promise.reject(failure('ConditionalCheckFailedException'));
    expect((await engine.create(INVOICE_KEY, { total: 1 })).unwrap()).toEqual({ outcome: 'exists' });

    client.respond = (): unknown => Promise.reject(failure('ProvisionedThroughputExceededException'));
    expect((await engine.create(INVOICE_KEY, { total: 1 })).unwrapErr()).toBeInstanceOf(WaldeStoreEngineError);
  });

  it('updates with SET, ADD and a condition, every name and value a placeholder, even reserved words', async () => {
    const client = new StubDocumentClient();
    const result = await invoicesEngine(client).update({
      key: INVOICE_KEY,
      set: { status: 'paid', name: 'A-42' },
      add: { paid: 12200, total: 10n ** 30n },
      when: {
        kind: 'and',
        conditions: [
          { kind: 'compare', attribute: 'status', operator: 'eq', value: 'issued' },
          { kind: 'compare', attribute: 'paid', operator: 'lt', value: 12200 },
          { kind: 'exists', attribute: 'customerId' },
          { kind: 'beginsWith', attribute: 'name', value: 'A-' },
          { kind: 'compare', attribute: 'flag', operator: 'ne', value: true },
        ],
      },
    });
    expect(result.unwrap()).toEqual({ outcome: 'updated' });
    expect(client.sent[0]).toEqual({
      name: 'UpdateCommand',
      input: {
        TableName: 'site-123-store-invoices',
        Key: { customerId: 'cus_rossi', invoiceId: '2026-0042' },
        UpdateExpression: 'SET #n0 = :v0, #n1 = :v1 ADD #n2 :v2, #n3 :v3',
        ConditionExpression: '(#n0 = :v4) AND (#n2 < :v5) AND (attribute_exists(#n4)) AND (begins_with(#n1, :v6)) AND (#n5 <> :v7)',
        ExpressionAttributeNames: { '#n0': 'status', '#n1': 'name', '#n2': 'paid', '#n3': 'total', '#n4': 'customerId', '#n5': 'flag' },
        ExpressionAttributeValues: { ':v0': 'paid', ':v1': 'A-42', ':v2': 12200, ':v3': 10n ** 30n, ':v4': 'issued', ':v5': 12200, ':v6': 'A-', ':v7': true },
      },
    });
  });

  it('answers condition-failed when the update condition fails', async () => {
    const client = new StubDocumentClient();
    client.respond = (): unknown => Promise.reject(failure('ConditionalCheckFailedException'));
    const result = await invoicesEngine(client).update({ key: INVOICE_KEY, set: {}, add: { paid: 1 }, when: { kind: 'notExists', attribute: 'customerId' } });
    expect(result.unwrap()).toEqual({ outcome: 'condition-failed' });
    expect(client.sent[0].input).toMatchObject({ UpdateExpression: 'ADD #n0 :v0', ConditionExpression: 'attribute_not_exists(#n1)' });
  });

  it('queries the table strongly with a key condition, order and page bounds', async () => {
    const client = new StubDocumentClient();
    client.respond = (): unknown => ({ Items: [{ customerId: 'cus_rossi', invoiceId: '2026-0099' }], LastEvaluatedKey: { customerId: 'cus_rossi', invoiceId: '2026-0099' } });
    const page = (await invoicesEngine(client).query({
      partitionValue: 'cus_rossi',
      range: { kind: 'between', low: '2026-0001', high: '2026-0099' },
      descending: true,
      limit: 50,
    })).unwrap();
    expect(page.items).toHaveLength(1);
    expect(page.nextCursor).not.toBe('');
    expect(client.sent[0]).toEqual({
      name: 'QueryCommand',
      input: {
        TableName: 'site-123-store-invoices',
        ConsistentRead: true,
        KeyConditionExpression: '#n0 = :v0 AND #n1 BETWEEN :v1 AND :v2',
        ExpressionAttributeNames: { '#n0': 'customerId', '#n1': 'invoiceId' },
        ExpressionAttributeValues: { ':v0': 'cus_rossi', ':v1': '2026-0001', ':v2': '2026-0099' },
        ScanIndexForward: false,
        Limit: 50,
        ExclusiveStartKey: undefined,
      },
    });
  });

  it('queries an index eventually, by its own keys, and resumes from the cursor', async () => {
    const client = new StubDocumentClient();
    const engine = invoicesEngine(client);
    await engine.query({ index: 'byStatus', partitionValue: 'issued', range: { kind: 'beginsWith', prefix: '2026-12' } });
    expect(client.sent[0].input).toMatchObject({
      IndexName: 'byStatus',
      KeyConditionExpression: '#n0 = :v0 AND begins_with(#n1, :v1)',
      ExpressionAttributeNames: { '#n0': 'status', '#n1': 'issuedAt' },
      ScanIndexForward: true,
    });
    expect('ConsistentRead' in client.sent[0].input).toBe(false);

    const cursor = Buffer.from(JSON.stringify({ number: 'A-1', customerId: 'c', invoiceId: 'i' }), 'utf8').toString('base64url');
    await engine.query({ index: 'byNumber', partitionValue: 'A-1', range: { kind: 'compare', operator: 'gte', value: 'x' }, cursor });
    expect(client.sent[1].input).toMatchObject({ KeyConditionExpression: '#n0 = :v0', ExclusiveStartKey: { number: 'A-1', customerId: 'c', invoiceId: 'i' } });
  });

  it('resolves a query of an index still being built to WaldeStoreIndexNotReadyError, and an unknown index to an engine error', async () => {
    const client = new StubDocumentClient();
    // The live answer of the service to a query on an index that is still
    // CREATING, worded as one on an index the table does not have (pipeline
    // executions 1a389cde to 583ea03d; the contract suite pins the wording).
    client.respond = (): unknown => Promise.reject(Object.assign(new Error('The table does not have the specified index: byStatus'), { name: 'ValidationException' }));
    const notReady = (await invoicesEngine(client).query({ index: 'byStatus', partitionValue: 'issued' })).unwrapErr();
    expect(notReady).toBeInstanceOf(WaldeStoreIndexNotReadyError);
    expect(notReady.details).toMatchObject({ store: 'invoices', index: 'byStatus' });
    expect(notReady.message).toContain('the index "byStatus" is still being built');

    // A validation failure of another kind stays an engine error.
    client.respond = (): unknown => Promise.reject(Object.assign(new Error('Query condition missed key schema element: status'), { name: 'ValidationException' }));
    const refused = (await invoicesEngine(client).query({ index: 'byStatus', partitionValue: 'issued' })).unwrapErr();
    expect(refused).toBeInstanceOf(WaldeStoreEngineError);
    expect(refused).not.toBeInstanceOf(WaldeStoreIndexNotReadyError);

    const unknown = (await invoicesEngine(client).query({ index: 'byNothing', partitionValue: 'x' })).unwrapErr();
    expect(unknown).toBeInstanceOf(WaldeStoreEngineError);
    expect(unknown.message).toContain('no index "byNothing"');
  });
});

describe('DynamoDBStoreTransactionEngine', () => {
  const PAYMENTS: StoreTable = { resourceKind: 'store', name: 'payments', partitionKey: 'paymentId', sortKey: null, indexes: [] };
  const CHART: StoreTable = { resourceKind: 'chart', name: 'italian-gaap', partitionKey: 'pk', sortKey: 'sk', indexes: [] };

  function engine(client: StubDocumentClient): DynamoDBStoreTransactionEngine {
    return new DynamoDBStoreTransactionEngine({ client, commands: REAL_COMMANDS, tableNameOf: (table) => siteTableName('site-123', table) });
  }

  const OPERATIONS = [
    { kind: 'update' as const, table: INVOICES, key: INVOICE_KEY, set: { status: 'paid' }, add: {}, when: { kind: 'compare' as const, attribute: 'status', operator: 'eq' as const, value: 'issued' } },
    { kind: 'create' as const, table: PAYMENTS, key: { name: 'paymentId', value: 'pay_981' }, attributes: { amount: 12200 } },
    { kind: 'check' as const, table: CHART, key: { name: 'pk', value: 'acme', sort: { name: 'sk', value: 'A#1000' } }, when: { kind: 'exists' as const, attribute: 'pk' } },
    { kind: 'put' as const, table: PAYMENTS, key: { name: 'paymentId', value: 'pay_982' }, attributes: { amount: 1 } },
    { kind: 'delete' as const, table: PAYMENTS, key: { name: 'paymentId', value: 'pay_983' } },
  ];

  it('sends one TransactWriteItems with one action per operation, in order, across tables', async () => {
    const client = new StubDocumentClient();
    expect((await engine(client).transact(OPERATIONS)).unwrap()).toEqual({ outcome: 'committed' });
    expect(client.sent[0].name).toBe('TransactWriteCommand');
    expect(client.sent[0].input.TransactItems).toEqual([
      { Update: {
        TableName: 'site-123-store-invoices',
        Key: { customerId: 'cus_rossi', invoiceId: '2026-0042' },
        UpdateExpression: 'SET #n0 = :v0',
        ConditionExpression: '#n0 = :v1',
        ExpressionAttributeNames: { '#n0': 'status' },
        ExpressionAttributeValues: { ':v0': 'paid', ':v1': 'issued' },
      } },
      { Put: {
        TableName: 'site-123-store-payments',
        Item: { amount: 12200, paymentId: 'pay_981' },
        ConditionExpression: 'attribute_not_exists(#n0)',
        ExpressionAttributeNames: { '#n0': 'paymentId' },
      } },
      { ConditionCheck: {
        TableName: 'site-123-chart-italian-gaap',
        Key: { pk: 'acme', sk: 'A#1000' },
        ConditionExpression: 'attribute_exists(#n0)',
        ExpressionAttributeNames: { '#n0': 'pk' },
      } },
      { Put: { TableName: 'site-123-store-payments', Item: { amount: 1, paymentId: 'pay_982' } } },
      { Delete: { TableName: 'site-123-store-payments', Key: { paymentId: 'pay_983' } } },
    ]);
  });

  it('maps the cancellation reasons position by position', async () => {
    const client = new StubDocumentClient();
    client.respond = (): unknown => Promise.reject(failure('TransactionCanceledException', {
      CancellationReasons: [{ Code: 'ConditionalCheckFailed' }, { Code: 'ConditionalCheckFailed' }, { Code: 'TransactionConflict' }, { Code: 'None' }, { Code: 'None' }],
    }));
    expect((await engine(client).transact(OPERATIONS)).unwrap()).toEqual({
      outcome: 'cancelled',
      reasons: ['condition-failed', 'exists', 'conflict', 'none', 'none'],
    });
  });

  it('answers any other cancellation reason or failure as an engine error', async () => {
    const client = new StubDocumentClient();
    client.respond = (): unknown => Promise.reject(failure('TransactionCanceledException', {
      CancellationReasons: [{ Code: 'ThrottlingError' }, { Code: 'None' }, { Code: 'None' }, { Code: 'None' }, { Code: 'None' }],
    }));
    const throttled = (await engine(client).transact(OPERATIONS)).unwrapErr();
    expect(throttled).toBeInstanceOf(WaldeStoreEngineError);
    expect(throttled.message).toContain('ThrottlingError');

    client.respond = (): unknown => Promise.reject(failure(IAM_REFUSAL_ERROR_NAME));
    const refused = (await engine(client).transact(OPERATIONS)).unwrapErr();
    expect(refused.details).toMatchObject({ operation: 'transaction', errorName: IAM_REFUSAL_ERROR_NAME });
  });

  it('reads keys as one serializable TransactGetItems, answering none for a missing item', async () => {
    const BALANCES: StoreTable = { resourceKind: 'ledger', name: 'sales-balances', partitionKey: 'pk', sortKey: 'sk', indexes: [] };
    const client = new StubDocumentClient();
    client.respond = (): unknown => ({ Responses: [{ Item: { pk: 'acme', sk: '1200', debits: '5' } }, {}] });
    const keys = ['1200', '4000'].map((code) => ({ table: BALANCES, key: { name: 'pk', value: 'acme', sort: { name: 'sk', value: code } } }));
    const read = (await engine(client).read(keys)).unwrap();
    expect(read[0].isSome() && read[0].value).toEqual({ pk: 'acme', sk: '1200', debits: '5' });
    expect(read[1].isNone()).toBe(true);
    expect(client.sent[0]).toEqual({
      name: 'TransactGetCommand',
      input: { TransactItems: [
        { Get: { TableName: 'site-123-ledger-sales-balances', Key: { pk: 'acme', sk: '1200' } } },
        { Get: { TableName: 'site-123-ledger-sales-balances', Key: { pk: 'acme', sk: '4000' } } },
      ] },
    });
    expect((await engine(client).read([])).unwrap()).toEqual([]);
    expect(client.sent).toHaveLength(1);

    client.respond = (): unknown => Promise.reject(failure(IAM_REFUSAL_ERROR_NAME));
    expect((await engine(client).read(keys)).unwrapErr().details).toMatchObject({ operation: 'transaction read' });
  });
});

describe('readStoredNumber', () => {
  it('reads integers beyond 2^53 as bigints and every other number as a number', () => {
    expect(readStoredNumber('42')).toBe(42);
    expect(readStoredNumber('-1.5')).toBe(-1.5);
    expect(readStoredNumber('9007199254740991')).toBe(9007199254740991);
    expect(readStoredNumber('9007199254740993')).toBe(9007199254740993n);
    expect(readStoredNumber('-1000000000000000000000000000000')).toBe(-(10n ** 30n));
  });
});

describe('DynamoDBStoreEngineFactory', () => {
  interface StubModule {
    module: DynamoDBStoreClientModule;
    client: StubDocumentClient;
    /** The configuration the document client was built with, once a factory built one. */
    documentConfig: Record<string, unknown> | null;
    /** Every table client a factory built. */
    tableClients: unknown[];
  }

  /** A stand-in for the AWS client modules: the real document commands over a stub client that records the configuration it was given. */
  function stubModule(): StubModule {
    const stub: StubModule = { module: undefined as unknown as DynamoDBStoreClientModule, client: new StubDocumentClient(), documentConfig: null, tableClients: [] };
    stub.module = {
      ...REAL_COMMANDS,
      DynamoDBClient: class StubDynamoDBClient {
        constructor() {
          stub.tableClients.push(this);
        }
      },
      DynamoDBDocumentClient: {
        from: (table: unknown, config?: Record<string, unknown>): DynamoDBStoreClient => {
          expect(stub.tableClients).toContain(table);
          stub.documentConfig = config ?? null;
          return stub.client;
        },
      },
    };
    return stub;
  }

  it('builds the document client configured to drop undefined values, keep empty strings and read large integers as bigints', async () => {
    const stub = stubModule();
    const factory = new DynamoDBStoreEngineFactory({ readSiteId: () => 'site-123', loadClientModule: async () => stub.module });

    await factory.engineOf(new StoreDefinitionReader().fromClass(LeadsStore));

    expect(stub.documentConfig).toEqual({
      marshallOptions: { removeUndefinedValues: true, convertEmptyValues: false },
      unmarshallOptions: { convertEmptyValues: false, wrapNumbers: readStoredNumber },
    });
    expect(documentClientOptions()).toEqual(stub.documentConfig);
    expect(stub.tableClients).toHaveLength(1);
  });

  it('names the table after the site id from the environment and the store', async () => {
    const stub = stubModule();
    const factory = new DynamoDBStoreEngineFactory({ readSiteId: () => ' site-123 ', loadClientModule: async () => stub.module });

    const engine = (await factory.engineOf(new StoreDefinitionReader().fromClass(LeadsStore))).unwrap() as IStoreEngine;
    await engine.put({ name: 'email', value: 'ada@example.com' }, { email: 'ada@example.com' });

    expect(stub.client.sent[0].input.TableName).toBe('site-123-store-leads');
  });

  it('reads the site id at resolve time, so a value set later is honoured', async () => {
    let siteId: string | undefined = undefined;
    const stub = stubModule();
    const factory = new DynamoDBStoreEngineFactory({ readSiteId: () => siteId, loadClientModule: async () => stub.module });
    const definition = new StoreDefinitionReader().fromClass(LeadsStore);

    expect((await factory.engineOf(definition)).isErr()).toBe(true);
    siteId = 'site-later';
    expect(((await factory.engineOf(definition)).unwrap() as DynamoDBStoreEngine)).toBeDefined();
  });

  it('resolves a missing or empty site id to WaldeConfigurationError naming the variable, before any client module loads', async () => {
    const stub = stubModule();
    let loads = 0;
    for (const siteId of [undefined, '', '   ']) {
      const factory = new DynamoDBStoreEngineFactory({
        readSiteId: () => siteId,
        loadClientModule: async (): Promise<DynamoDBStoreClientModule> => {
          loads += 1;
          return stub.module;
        },
      });
      const error = (await factory.engineOf(new StoreDefinitionReader().fromClass(LeadsStore))).unwrapErr();
      expect(error, String(siteId)).toBeInstanceOf(WaldeConfigurationError);
      expect(error.message, String(siteId)).toContain(SITE_ID_ENVIRONMENT_VARIABLE);
      expect(error.message, String(siteId)).toContain('deploy path injects');
    }
    expect(loads).toBe(0);
  });

  it('loads the client module lazily and once: no load before an engine is asked, one for every store', async () => {
    const stub = stubModule();
    let loads = 0;
    const factory = new DynamoDBStoreEngineFactory({
      readSiteId: () => 'site-123',
      loadClientModule: async (): Promise<DynamoDBStoreClientModule> => {
        loads += 1;
        return stub.module;
      },
    });
    const reader = new StoreDefinitionReader();
    class NotesStore extends WaldeStore {}

    expect(loads).toBe(0);
    const leads = (await factory.engineOf(reader.fromClass(LeadsStore))).unwrap();
    const notes = (await factory.engineOf(reader.fromClass(NotesStore))).unwrap();
    expect(loads).toBe(1);
    expect(stub.tableClients).toHaveLength(1);

    // One engine per store, the same engine for the same store.
    expect((await factory.engineOf(reader.fromClass(LeadsStore))).unwrap()).toBe(leads);
    expect(notes).not.toBe(leads);
    await notes.put({ name: 'id', value: 'a' }, { id: 'a' });
    expect(stub.client.sent[0].input.TableName).toBe('site-123-store-notes');
  });

  it('the default loader imports the client modules once and hands back the document commands', async () => {
    const first = loadDynamoDBStoreClientModule();
    const second = loadDynamoDBStoreClientModule();

    expect(second).toBe(first);
    const module = await first;
    expect(module.PutCommand).toBe(PutCommand);
    expect(module.ScanCommand).toBe(ScanCommand);
    expect(typeof module.DynamoDBClient).toBe('function');
    expect(typeof module.DynamoDBDocumentClient.from).toBe('function');
  });
});
