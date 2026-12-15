import { DeleteCommand, GetCommand, PutCommand, ScanCommand } from '@aws-sdk/lib-dynamodb';
import { describe, expect, it } from 'vitest';

import { WaldeConfigurationError, WaldeStoreEngineError } from '@/sdk/domain/errors';
import { StoreDefinitionReader } from '@/sdk/domain/entities/store-definition-reader';
import { WaldeStore } from '@/sdk/domain/entities/store';
import type { IStoreEngine } from '@/sdk/domain/ports/out/store-engine';
import { IAM_REFUSAL_ERROR_NAME, DynamoDBStoreEngine } from '../store/dynamodb-store-engine';
import type { DynamoDBStoreClient, DynamoDBStoreClientModule, DynamoDBStoreCommands } from '../store/dynamodb-store-engine';
import { SITE_ID_ENVIRONMENT_VARIABLE, DynamoDBStoreEngineFactory, documentClientOptions, loadDynamoDBStoreClientModule } from '../store/dynamodb-store-engine-factory';

/**
 * The production engine and its factory over a stubbed document client: the
 * commands are the real document commands, so their input proves what would
 * reach the table, and the client answers canned outputs.
 */

const REAL_COMMANDS: DynamoDBStoreCommands = { PutCommand, GetCommand, DeleteCommand, ScanCommand };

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

  it('gets by the key alone: none when the table has no item, the attributes when it has one', async () => {
    const client = new StubDocumentClient();
    const engine = makeEngine(client);

    client.respond = (): unknown => ({});
    expect((await engine.get({ name: 'email', value: 'nobody' })).unwrap().isNone()).toBe(true);

    client.respond = (): unknown => ({ Item: { email: 'ada@example.com', firstName: 'Ada' } });
    const found = (await engine.get({ name: 'email', value: 'ada@example.com' })).unwrap();
    expect(found.isSome()).toBe(true);
    expect(found.value).toEqual({ email: 'ada@example.com', firstName: 'Ada' });
    expect(client.sent[1]).toEqual({ name: 'GetCommand', input: { TableName: 'site-123-store-leads', Key: { email: 'ada@example.com' } } });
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

  it('builds the document client configured to drop undefined values and keep empty strings', async () => {
    const stub = stubModule();
    const factory = new DynamoDBStoreEngineFactory({ readSiteId: () => 'site-123', loadClientModule: async () => stub.module });

    await factory.engineOf(new StoreDefinitionReader().fromClass(LeadsStore));

    expect(stub.documentConfig).toEqual({
      marshallOptions: { removeUndefinedValues: true, convertEmptyValues: false },
      unmarshallOptions: { convertEmptyValues: false },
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
