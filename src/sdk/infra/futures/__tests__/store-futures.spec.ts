import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

import { DeleteCommand, GetCommand, PutCommand, QueryCommand, ScanCommand, TransactWriteCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { z } from 'zod';

import { WaldeConfigurationError, WaldeStoreAccessError, WaldeStoreSchemaError, WaldeValidationError } from '@/sdk/domain/errors';
import type { WaldeError } from '@/sdk/domain/errors';
import { WaldeApi } from '@/sdk/domain/entities/api';
import { WaldeGrantSet } from '@/sdk/domain/entities/grant/walde-grant-set';
import { WaldeStore } from '@/sdk/domain/entities/store';
import { StoreDefinitionReader } from '@/sdk/domain/entities/store-definition-reader';
import { WaldeStoreVersion } from '@/sdk/domain/entities/store-version';
import { DynamoDBStoreEngineFactory } from '@/sdk/infra/adapters/store/dynamodb-store-engine-factory';
import type { DynamoDBStoreClientModule } from '@/sdk/infra/adapters/store/dynamodb-store-engine-factory';
import { LocalFileStoreEngineFactory } from '@/sdk/infra/dev/local-file-store-engine-factory';
import { StoreFuture } from '../store-future';
import { StoreDeleteFuture } from '../store-delete-future';
import { StoreGetFuture } from '../store-get-future';
import { StorePutFuture } from '../store-put-future';
import { StoreScanFuture } from '../store-scan-future';
import { WaldeHandlerCloud } from '../walde-handler-cloud';
import { setDefaultWaldeStoreEngineFactory } from '@/sdk/make-walde-cloud';

/**
 * `this.cloud().store(...)` end to end over the file-backed engine: the eager
 * key validation at the seam, the engine of the installed factory, the default
 * factory's missing variable, and the grant guard bound to the handler client.
 */

class Lead20261205 extends WaldeStoreVersion {
  static readonly schemaVersion = '2026-12-05';
  static readonly schema = z.strictObject({ email: z.string().email(), firstName: z.string() });
}

class LeadsStore extends WaldeStore {
  static readonly partitionKey = 'email';
  static readonly schema = WaldeStore.versions(Lead20261205);
}

class NotesStore extends WaldeStore {}

class SealedStore extends WaldeStore {}

const alwaysValid = { safeParse: (input: unknown): { success: true; data: unknown } => ({ success: true, data: input }) };

class FullAccessHandler extends WaldeApi<undefined, void> {
  readonly inputSchema = alwaysValid;
  readonly permissions = [
    LeadsStore.grant().read().write(),
    NotesStore.grant().read().write(),
    SealedStore.grant().read(),
  ];

  async handler(): Promise<void> {}
}

const reader = new StoreDefinitionReader();

let root: string;
let siteId: string | undefined;

function installLocalEngine(): LocalFileStoreEngineFactory {
  const factory = new LocalFileStoreEngineFactory({
    root,
    definitions: [reader.fromClass(LeadsStore), reader.fromClass(NotesStore), reader.fromClass(SealedStore)],
  });
  setDefaultWaldeStoreEngineFactory(factory);
  return factory;
}

function filesOf(storeName: string): string[] {
  const directory = path.join(root, storeName);
  return fs.existsSync(directory) ? fs.readdirSync(directory).sort() : [];
}

/**
 * The DynamoDB client modules over one item whose replica lags one write
 * behind: a read that does not ask for consistency answers the item before
 * the last put, as DynamoDB may.
 */
function laggingReplicaModule(): DynamoDBStoreClientModule {
  let current: unknown;
  let replica: unknown;
  const client = {
    send: async (command: unknown): Promise<unknown> => {
      if (command instanceof PutCommand) {
        replica = current;
        current = command.input.Item;
        return {};
      }
      if (command instanceof GetCommand) {
        return { Item: command.input.ConsistentRead === true ? current : replica };
      }
      throw new Error('The lagging replica answers only a put and a get.');
    },
  };
  return {
    ...{ PutCommand, GetCommand, DeleteCommand, ScanCommand, UpdateCommand, QueryCommand, TransactWriteCommand },
    DynamoDBClient: class StubDynamoDBClient {},
    DynamoDBDocumentClient: { from: () => client },
  };
}

function handlerCloud(): WaldeHandlerCloud {
  return new FullAccessHandler().cloud() as unknown as WaldeHandlerCloud;
}

describe('WaldeHandlerCloud / this.cloud().store(...)', () => {
  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'walde-store-future-'));
    siteId = process.env.WALDE_SITE_ID;
    delete process.env.WALDE_SITE_ID;
    installLocalEngine();
  });

  afterEach(() => {
    setDefaultWaldeStoreEngineFactory(new DynamoDBStoreEngineFactory());
    if (siteId === undefined) {
      delete process.env.WALDE_SITE_ID;
    } else {
      process.env.WALDE_SITE_ID = siteId;
    }
    fs.rmSync(root, { recursive: true, force: true });
  });

  it('returns a StoreFuture for a class the project defines, and refuses to resolve it directly', async () => {
    const store = handlerCloud().store(LeadsStore);
    expect(store).toBeInstanceOf(StoreFuture);
    expect(store.storeDefinition.name).toBe('leads');

    const direct = await store.resolve();
    expect(direct.isErr()).toBe(true);
    expect(direct.unwrapErr()).toBeInstanceOf(WaldeValidationError);
    expect(direct.unwrapErr().message).toContain('Store "leads"');
  });

  it('refuses anything but a store class the project defines, naming the argument', () => {
    class NotAStore {}
    for (const argument of [WaldeStore, NotAStore, undefined, {}, () => undefined]) {
      const attempt = (): unknown => handlerCloud().store(argument as typeof LeadsStore);
      expect(attempt, typeof argument).toThrow(WaldeConfigurationError);
      expect(attempt, typeof argument).toThrow(/this\.cloud\(\)\.store/);
    }
  });

  it('validates every key when the future is created and throws WaldeValidationError on the spot', () => {
    const store = handlerCloud().store(LeadsStore);

    expect((): unknown => store.get({ email: 'ada@example.com' })).not.toThrow();
    const wrongName = (): unknown => store.get({ id: 'ada@example.com' } as never);
    expect(wrongName).toThrow(WaldeValidationError);
    expect(wrongName).toThrow('Store "leads" requires a key object with exactly one property named "email"');

    expect((): unknown => store.delete({} as never)).toThrow(WaldeValidationError);
    expect((): unknown => store.delete({ email: '' } as never)).toThrow(/non-empty string/);
    expect((): unknown => store.delete({ email: 'é'.repeat(513) } as never)).toThrow(/1024 UTF-8 bytes/);
    expect((): unknown => store.put({ firstName: 'Ada' } as never)).toThrow(/Store "leads" requires the key "email" to be a non-empty string/);
    expect((): unknown => store.put({ email: '', firstName: 'Ada' } as never)).toThrow(/non-empty string/);
    expect((): unknown => store.put(null as never)).toThrow(WaldeValidationError);
    // Nothing reached an engine.
    expect(filesOf('leads')).toEqual([]);
  });

  it('resolves the four operations through the engine of the installed factory', async () => {
    const store = handlerCloud().store(LeadsStore);

    const saved = await store.put({ email: 'ada@example.com', firstName: 'Ada' }).resolve();
    expect(saved.isOk()).toBe(true);
    expect(saved.value).toBeUndefined();
    expect(filesOf('leads')).toEqual(['ada%40example.com.json']);
    expect(JSON.parse(fs.readFileSync(path.join(root, 'leads/ada%40example.com.json'), 'utf8'))).toEqual({
      email: 'ada@example.com', firstName: 'Ada', schemaVersion: '2026-12-05',
    });

    const found = await store.get({ email: 'ada@example.com' }).resolve();
    expect(found.isOk()).toBe(true);
    expect(found.value.isSome()).toBe(true);
    expect(found.value.value).toEqual({ email: 'ada@example.com', firstName: 'Ada' });

    const page = await store.scan().resolve();
    expect(page.unwrap()).toEqual({ items: [{ email: 'ada@example.com', firstName: 'Ada' }], nextCursor: '' });

    const removed = await store.delete({ email: 'ada@example.com' }).resolve();
    expect(removed.isOk()).toBe(true);
    expect((await store.get({ email: 'ada@example.com' }).resolve()).value.isNone()).toBe(true);
  });

  it('gets the document the handler has just replaced, when a replica of the table still holds the previous one', async () => {
    setDefaultWaldeStoreEngineFactory(new DynamoDBStoreEngineFactory({ readSiteId: () => 'site-123', loadClientModule: async () => laggingReplicaModule() }));
    const store = handlerCloud().store(NotesStore);
    await store.put({ id: 'a', count: 1 }).resolve();
    await store.put({ id: 'a', count: 2 }).resolve();

    const found = await store.get({ id: 'a' }).resolve();

    expect(found.unwrap().value).toEqual({ id: 'a', count: 2 });
  });

  it('reads the factory when an operation resolves, so a future built before a factory was installed uses it', async () => {
    setDefaultWaldeStoreEngineFactory(new DynamoDBStoreEngineFactory());
    const put = handlerCloud().store(NotesStore).put({ id: 'a', title: 'first' });
    installLocalEngine();

    expect((await put.resolve()).isOk()).toBe(true);
    expect(filesOf('notes')).toEqual(['a.json']);
  });

  it('resolves to WaldeConfigurationError naming WALDE_SITE_ID under the default factory when the variable is missing', async () => {
    setDefaultWaldeStoreEngineFactory(new DynamoDBStoreEngineFactory());
    const store = handlerCloud().store(NotesStore);

    for (const operation of [store.put({ id: 'a' }), store.get({ id: 'a' }), store.delete({ id: 'a' }), store.scan()]) {
      const result = await operation.resolve();
      const error = result.unwrapErr() as WaldeError;
      expect(error).toBeInstanceOf(WaldeConfigurationError);
      expect(error.message).toContain('WALDE_SITE_ID');
      expect(error.message).toContain('deploy path injects');
    }
  });

  it('answers a refused write as a WaldeStoreSchemaError, never a throw', async () => {
    const result = await handlerCloud().store(LeadsStore).put({ email: 'ada@example.com', firstName: 42 } as never).resolve();
    expect(result.unwrapErr()).toBeInstanceOf(WaldeStoreSchemaError);
    expect(filesOf('leads')).toEqual([]);
  });

  it('chains limit and cursor on the scan, refusing a limit that is not an integer of at least one on the spot', async () => {
    const store = handlerCloud().store(NotesStore);
    for (let index = 1; index <= 3; index += 1) {
      await store.put({ id: `0${index}`, title: `t${index}` }).resolve();
    }

    for (const limit of [0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect((): unknown => store.scan().limit(limit), String(limit)).toThrow(WaldeValidationError);
      expect((): unknown => store.scan().limit(limit), String(limit)).toThrow('Store "notes"');
    }

    const first = await store.scan().limit(2).resolve();
    expect(first.unwrap().items.map((item) => (item as { id: string }).id)).toEqual(['01', '02']);
    expect(first.unwrap().nextCursor).not.toBe('');
    const second = await store.scan().limit(2).cursor(first.unwrap().nextCursor).resolve();
    expect(second.unwrap()).toEqual({ items: [{ id: '03', title: 't3' }], nextCursor: '' });
  });

  it('exposes the terminal futures of the four operations', () => {
    const store = handlerCloud().store(NotesStore);
    expect(store.put({ id: 'a' })).toBeInstanceOf(StorePutFuture);
    expect(store.get({ id: 'a' })).toBeInstanceOf(StoreGetFuture);
    expect(store.delete({ id: 'a' })).toBeInstanceOf(StoreDeleteFuture);
    expect(store.scan()).toBeInstanceOf(StoreScanFuture);
  });

  it('enforces the grant set bound to the handler client before touching any engine', async () => {
    const sealed = handlerCloud().store(SealedStore);

    // FullAccessHandler only granted read on SealedStore.
    const refusedWrite = await sealed.put({ id: 'a' }).resolve();
    expect(refusedWrite.unwrapErr()).toBeInstanceOf(WaldeStoreAccessError);
    expect(refusedWrite.unwrapErr().message).toBe(
      'The Cloud API handler FullAccessHandler does not grant write on the store "sealed". Add SealedStore.grant().write() to its readonly permissions.',
    );
    expect(filesOf('sealed')).toEqual([]);

    const allowedRead = await sealed.get({ id: 'a' }).resolve();
    expect(allowedRead.isOk()).toBe(true);
    expect(allowedRead.unwrap().isNone()).toBe(true);

    // A client bound directly to an empty grant set refuses reads too.
    const emptyClient = new WaldeHandlerCloud({
      grants: WaldeGrantSet.fromPermissions([], 'EmptyApi'),
      storeEngineFactory: () => installLocalEngine(),
      userPoolAdminEngineFactory: (): never => null as never,
      filesEngineFactory: (): never => null as never, filesTargetSigner: (): never => null as never, logger: (): never => null as never,
    });
    const refusedRead = await emptyClient.store(SealedStore).get({ id: 'a' }).resolve();
    expect(refusedRead.unwrapErr()).toBeInstanceOf(WaldeStoreAccessError);
  });
});
