import { describe, expect, it } from 'vitest';
import { z } from 'zod';

import { err, none, ok, some } from '@/std';
import type { Option, Result } from '@/std';
import { WaldeConfigurationError, WaldeStoreAccessError, WaldeStoreSchemaError, WaldeValidationError } from '@/sdk/domain/errors';
import type { WaldeError } from '@/sdk/domain/errors';
import type { IStoreEngine, IStoreEngineFactory, StoreEnginePage, StoreEngineScan } from '@/sdk/domain/ports/out/store-engine';
import { WaldeGrantSet } from '@/sdk/domain/entities/grant/walde-grant-set';
import { WaldeStore } from '@/sdk/domain/entities/store';
import { SCHEMA_VERSION_ATTRIBUTE, STORE_DOCUMENT_MAX_BYTES } from '@/sdk/domain/entities/store-definition';
import type { StoreAttributes, StoreDefinition, StoreKey } from '@/sdk/domain/entities/store-definition';
import { StoreDefinitionReader } from '@/sdk/domain/entities/store-definition-reader';
import { WaldeStoreVersion } from '@/sdk/domain/entities/store-version';
import { DeleteStoreDocument } from '../store/delete-store-document';
import { GetStoreDocument } from '../store/get-store-document';
import { PutStoreDocument } from '../store/put-store-document';
import type { StoreOperationDependencies } from '../store/resolve-store-engine';
import { ScanStore } from '../store/scan-store';
import { guardStoreAccess } from '../store/guard-store-access';

/**
 * The data plane over an in-memory engine: the four interactors, the access
 * guard and the schema versions, with real zod schemas — the SDK's own tests
 * are what the development dependency serves; the published package stays
 * free of zod. The engine records what reaches it, so a refusal "before any
 * engine" is provable.
 */

const upgrades: string[] = [];

function recordUpgrade(version: string): void {
  upgrades.push(version);
}

class Lead20261205 extends WaldeStoreVersion {
  static readonly schemaVersion = '2026-12-05';
  static readonly schema = z.strictObject({
    email: z.string().email(),
    firstName: z.string(),
    lastName: z.string(),
    subscribedAt: z.string(),
  });
}

class Lead20261101 extends WaldeStoreVersion {
  static readonly schemaVersion = '2026-11-01';
  static readonly schema = z.strictObject({ email: z.string().email(), name: z.string() });

  static upgrade(lead: { email: string; name: string }) {
    recordUpgrade('2026-11-01');
    return { email: lead.email, firstName: lead.name, lastName: '', subscribedAt: '' };
  }
}

class Lead20261001 extends WaldeStoreVersion {
  static readonly schemaVersion = '2026-10-01';
  static readonly schema = z.strictObject({ email: z.string().email(), fullName: z.string() });

  static upgrade(lead: { email: string; fullName: string }) {
    recordUpgrade('2026-10-01');
    return { email: lead.email, name: lead.fullName };
  }
}

/** Three versions, keyed by email: the store the read cases run against. */
class LeadsStore extends WaldeStore {
  static readonly partitionKey = 'email';
  static readonly schema = WaldeStore.versions(Lead20261205, Lead20261101, Lead20261001);
}

/** Keyed by `id`, accepting any document. */
class NotesStore extends WaldeStore {}

class SealedStore extends WaldeStore {}

class VaultStore extends WaldeStore {}

class Simple20261205 extends WaldeStoreVersion {
  static readonly schemaVersion = '2026-12-05';
  static readonly schema = z.strictObject({ id: z.string(), title: z.string() });
}

class ThrowingUpgrade20261101 extends WaldeStoreVersion {
  static readonly schemaVersion = '2026-11-01';
  static readonly schema = z.strictObject({ id: z.string(), name: z.string() });

  static upgrade(): never {
    throw new Error('cannot move a name into a title');
  }
}

class ThrowingUpgradeStore extends WaldeStore {
  static readonly schema = WaldeStore.versions(Simple20261205, ThrowingUpgrade20261101);
}

const reader = new StoreDefinitionReader();
const definitionOf = (storeClass: unknown): StoreDefinition => reader.fromClass(storeClass);
const grantsOf = (...permissions: unknown[]): WaldeGrantSet => WaldeGrantSet.fromPermissions(permissions, 'TestApi');

/** The value of an `Option` that must hold one, so a `none` fails the test loudly. */
function valueOf(option: Option<unknown>): unknown {
  if (option.isNone()) {
    throw new Error('expected the option to hold a document');
  }
  return option.value;
}

class FakeStoreEngine implements IStoreEngine {
  readonly items = new Map<string, StoreAttributes>();
  readonly calls: string[] = [];
  failure: Error | null = null;
  scanCalls: StoreEngineScan[] = [];

  private fail<T>(call: string): Result<T, WaldeError> | null {
    this.calls.push(call);
    if (this.failure === null) {
      return null;
    }
    const failure = this.failure;
    this.failure = null;
    return err(new WaldeConfigurationError(`engine failed: ${failure.message}`));
  }

  async put(key: StoreKey, attributes: StoreAttributes): Promise<Result<void, WaldeError>> {
    const failed = this.fail<void>('put');
    if (failed !== null) {
      return failed;
    }
    this.items.set(key.value, attributes);
    return ok(undefined);
  }

  async get(key: StoreKey): Promise<Result<Option<StoreAttributes>, WaldeError>> {
    const failed = this.fail<Option<StoreAttributes>>('get');
    if (failed !== null) {
      return failed;
    }
    const found = this.items.get(key.value);
    return ok(found === undefined ? none() : some(found));
  }

  async delete(key: StoreKey): Promise<Result<void, WaldeError>> {
    const failed = this.fail<void>('delete');
    if (failed !== null) {
      return failed;
    }
    this.items.delete(key.value);
    return ok(undefined);
  }

  async scan(input: StoreEngineScan): Promise<Result<StoreEnginePage, WaldeError>> {
    this.calls.push('scan');
    this.scanCalls.push(input);
    const entries = [...this.items.entries()].slice(0, input.limit);
    return ok({ items: entries.map(([, attributes]) => attributes), nextCursor: entries.length < this.items.size ? 'next' : '' });
  }
}

class FakeStoreEngineFactory implements IStoreEngineFactory {
  readonly engines = new Map<string, FakeStoreEngine>();
  readonly requested: string[] = [];
  refuseWith: WaldeError | null = null;

  engineOf(definition: StoreDefinition): Promise<Result<IStoreEngine, WaldeError>> {
    this.requested.push(definition.name);
    if (this.refuseWith !== null) {
      return Promise.resolve(err(this.refuseWith));
    }
    let engine = this.engines.get(definition.name);
    if (engine === undefined) {
      engine = new FakeStoreEngine();
      this.engines.set(definition.name, engine);
    }
    return Promise.resolve(ok(engine));
  }
}

function makeHarness(grants: WaldeGrantSet = grantsOf()): StoreOperationDependencies & {
  engineFactory: FakeStoreEngineFactory;
  put: PutStoreDocument;
  get: GetStoreDocument;
  delete: DeleteStoreDocument;
  scan: ScanStore;
} {
  const engineFactory = new FakeStoreEngineFactory();
  const dependencies: StoreOperationDependencies = { engineFactory, grants };
  return {
    engineFactory,
    grants,
    put: new PutStoreDocument(dependencies),
    get: new GetStoreDocument(dependencies),
    delete: new DeleteStoreDocument(dependencies),
    scan: new ScanStore(dependencies),
  };
}

type Operation = 'get' | 'scan' | 'put' | 'delete';

async function runOperation(input: {
  harness: ReturnType<typeof makeHarness>;
  definition: StoreDefinition;
  operation: Operation;
}): Promise<Result<unknown, WaldeError>> {
  const { harness, definition, operation } = input;
  const key = definition.validateKey({ [definition.partitionKey]: 'ada@example.com' });
  if (operation === 'get') {
    return await harness.get.execute({ definition, key });
  }
  if (operation === 'scan') {
    return await harness.scan.execute({ definition, scan: {} });
  }
  if (operation === 'put') {
    return await harness.put.execute({ definition, document: { [definition.partitionKey]: 'ada@example.com' } });
  }
  return await harness.delete.execute({ definition, key });
}

const READ_OPERATIONS: readonly Operation[] = ['get', 'scan'];
const WRITE_OPERATIONS: readonly Operation[] = ['put', 'delete'];
const ALL_OPERATIONS: readonly Operation[] = [...READ_OPERATIONS, ...WRITE_OPERATIONS];

describe('the access guard over every capability and grant', () => {
  async function expectOutcome(input: {
    store: unknown;
    operation: Operation;
    grants: WaldeGrantSet;
  }): Promise<Result<unknown, WaldeError>> {
    const harness = makeHarness(input.grants);
    return await runOperation({ harness, definition: definitionOf(input.store), operation: input.operation });
  }

  it('refuses every operation of every store to a handler that grants nothing, before any engine is asked', async () => {
    for (const store of [NotesStore, SealedStore, LeadsStore]) {
      for (const operation of ALL_OPERATIONS) {
        const result = await expectOutcome({ store, operation, grants: grantsOf() });
        expect(result.unwrapErr(), `${String(store)}/${operation}`).toBeInstanceOf(WaldeStoreAccessError);
      }
    }
    const harness = makeHarness(grantsOf());
    const result = await harness.put.execute({ definition: definitionOf(NotesStore), document: { id: 'ada@example.com' } });
    expect(result.unwrapErr()).toBeInstanceOf(WaldeStoreAccessError);
    expect(harness.engineFactory.requested).toEqual([]);
    expect(harness.engineFactory.engines.size).toBe(0);
  });

  it('applies the refusal per capability', async () => {
    const readOnly = grantsOf(NotesStore.grant().read());
    for (const operation of READ_OPERATIONS) {
      expect((await expectOutcome({ store: NotesStore, operation, grants: readOnly })).isOk(), operation).toBe(true);
    }
    for (const operation of WRITE_OPERATIONS) {
      expect((await expectOutcome({ store: NotesStore, operation, grants: readOnly })).unwrapErr(), operation).toBeInstanceOf(WaldeStoreAccessError);
    }

    const writeOnly = grantsOf(NotesStore.grant().write());
    for (const operation of WRITE_OPERATIONS) {
      expect((await expectOutcome({ store: NotesStore, operation, grants: writeOnly })).isOk(), operation).toBe(true);
    }
    for (const operation of READ_OPERATIONS) {
      expect((await expectOutcome({ store: NotesStore, operation, grants: writeOnly })).unwrapErr(), operation).toBeInstanceOf(WaldeStoreAccessError);
    }
  });

  it('covers an operation only through a grant on that exact store class that includes the capability', async () => {
    for (const operation of READ_OPERATIONS) {
      expect((await expectOutcome({ store: SealedStore, operation, grants: grantsOf(NotesStore.grant().read().write()) })).unwrapErr()).toBeInstanceOf(WaldeStoreAccessError);
      expect((await expectOutcome({ store: SealedStore, operation, grants: grantsOf(SealedStore.grant().read()) })).isOk()).toBe(true);
      expect((await expectOutcome({ store: SealedStore, operation, grants: grantsOf(SealedStore.grant().write()) })).unwrapErr()).toBeInstanceOf(WaldeStoreAccessError);
    }
    for (const operation of WRITE_OPERATIONS) {
      expect((await expectOutcome({ store: SealedStore, operation, grants: grantsOf(SealedStore.grant().write()) })).isOk()).toBe(true);
      expect((await expectOutcome({ store: SealedStore, operation, grants: grantsOf(SealedStore.grant().read()) })).unwrapErr()).toBeInstanceOf(WaldeStoreAccessError);
    }
    for (const operation of ALL_OPERATIONS) {
      expect((await expectOutcome({ store: SealedStore, operation, grants: grantsOf(SealedStore.grant().read().write()) })).isOk(), operation).toBe(true);
    }
  });

  it('merges two grants of one store into the union of their capabilities', async () => {
    const merged = grantsOf(SealedStore.grant().read(), SealedStore.grant().write());
    for (const operation of ALL_OPERATIONS) {
      expect((await expectOutcome({ store: SealedStore, operation, grants: merged })).isOk(), operation).toBe(true);
    }
  });

  it('names the handler, the store, the capability and the grant to add', async () => {
    const grants = grantsOf();
    const error = guardStoreAccess({ definition: definitionOf(SealedStore), capability: 'write', grants });
    expect(error?.message).toBe(
      'The Cloud API handler TestApi does not grant write on the store "sealed". Add SealedStore.grant().write() to its readonly permissions.',
    );
    expect(error?.details).toEqual({
      handler: 'TestApi',
      store: 'sealed',
      storeClass: 'SealedStore',
      capability: 'write',
      grantedCapabilities: [],
    });
  });

  it('lists the capabilities the handler already holds on the store', async () => {
    const grants = grantsOf(VaultStore.grant().read());
    const error = guardStoreAccess({ definition: definitionOf(VaultStore), capability: 'write', grants }) as WaldeStoreAccessError;
    expect(error.message).toBe(
      'The Cloud API handler TestApi does not grant write on the store "vault". Add VaultStore.grant().write() to its readonly permissions.',
    );
    expect(error.details).toEqual({
      handler: 'TestApi',
      store: 'vault',
      storeClass: 'VaultStore',
      capability: 'write',
      grantedCapabilities: ['read'],
    });
  });

  it('matches a grant by the store class it names, never by a like shape', async () => {
    // Two stores that are structurally identical are still two classes: a
    // grant of the second does not open the first. This is what the runtime
    // guard covers where the compiler's structural typing cannot.
    const first = class FirstStore extends WaldeStore {};
    const second = class SecondStore extends WaldeStore {};
    const firstGrant = grantsOf(first.grant().read().write());
    expect((await expectOutcome({ store: second, operation: 'delete', grants: firstGrant })).unwrapErr()).toBeInstanceOf(WaldeStoreAccessError);
    expect((await expectOutcome({ store: first, operation: 'delete', grants: firstGrant })).isOk()).toBe(true);
  });

  it('answers null when the grant covers the operation', () => {
    const grants = grantsOf(SealedStore.grant().read().write());
    for (const capability of ['read', 'write'] as const) {
      expect(guardStoreAccess({ definition: definitionOf(SealedStore), capability, grants })).toBeNull();
    }
  });
});

describe('put, get and delete over the fake engine', () => {
  const everything = (): WaldeGrantSet => grantsOf(LeadsStore.grant().read().write(), NotesStore.grant().read().write(), SealedStore.grant().read().write());

  it('put writes the document the current version parsed, with the SDK-owned schemaVersion beside it', async () => {
    const harness = makeHarness(everything());
    const definition = definitionOf(LeadsStore);
    const result = await harness.put.execute({
      definition,
      document: { email: 'ada@example.com', firstName: 'Ada', lastName: 'Lovelace', subscribedAt: '2026-12-05T10:00:00.000Z' },
    });

    expect(result.isOk()).toBe(true);
    expect(harness.engineFactory.engines.get('leads')?.items.get('ada@example.com')).toEqual({
      email: 'ada@example.com',
      firstName: 'Ada',
      lastName: 'Lovelace',
      subscribedAt: '2026-12-05T10:00:00.000Z',
      [SCHEMA_VERSION_ATTRIBUTE]: '2026-12-05',
    });
  });

  it('a write the current version refuses reaches no engine and names the store, the key and the issues', async () => {
    const harness = makeHarness(everything());
    const definition = definitionOf(LeadsStore);
    const error = (await harness.put.execute({
      definition,
      document: { email: 'not-an-email', firstName: 42, lastName: null },
    })).unwrapErr() as WaldeStoreSchemaError;

    expect(error).toBeInstanceOf(WaldeStoreSchemaError);
    expect(error.message).toContain('Store "leads"');
    expect(error.message).toContain('"not-an-email"');
    expect(error.message).toMatch(/email \(/);
    expect(error.message).toMatch(/firstName \(/);
    expect(error.message).toMatch(/subscribedAt \(/);
    expect(error.details?.issues).toHaveLength(4);
    expect(harness.engineFactory.engines.get('leads')?.calls ?? []).toEqual([]);
  });

  it('a strict schema refuses an attribute it does not declare, so schemaVersion can never be written by hand', async () => {
    const harness = makeHarness(everything());
    const definition = definitionOf(LeadsStore);
    const result = await harness.put.execute({
      definition,
      document: { email: 'ada@example.com', firstName: 'Ada', lastName: 'Lovelace', subscribedAt: 'x', [SCHEMA_VERSION_ATTRIBUTE]: '2020-01-01' },
    });
    expect(result.unwrapErr()).toBeInstanceOf(WaldeStoreSchemaError);
  });

  it('a put replaces the document that carries the same key', async () => {
    const harness = makeHarness(everything());
    const definition = definitionOf(NotesStore);
    await harness.put.execute({ definition, document: { id: 'a', title: 'first' } });
    await harness.put.execute({ definition, document: { id: 'a', title: 'second' } });
    const engine = harness.engineFactory.engines.get('notes')!;
    expect([...engine.items.keys()]).toEqual(['a']);
    expect(engine.items.get('a')).toEqual({ id: 'a', title: 'second' });
  });

  it('get resolves to none when the key does not exist and to the document when it does', async () => {
    const harness = makeHarness(everything());
    const definition = definitionOf(NotesStore);
    const missing = await harness.get.execute({ definition, key: definition.validateKey({ id: 'nobody' }) });
    expect(missing.unwrap().isNone()).toBe(true);

    await harness.put.execute({ definition, document: { id: 'a', title: 'first' } });
    const found = await harness.get.execute({ definition, key: definition.validateKey({ id: 'a' }) });
    expect(found.unwrap().isSome()).toBe(true);
    expect(found.unwrap().value).toEqual({ id: 'a', title: 'first' });
  });

  it('delete succeeds on a missing key and removes the document', async () => {
    const harness = makeHarness(everything());
    const definition = definitionOf(NotesStore);
    const key = definition.validateKey({ id: 'a' });
    expect((await harness.delete.execute({ definition, key })).isOk()).toBe(true);
    await harness.put.execute({ definition, document: { id: 'a', title: 'first' } });
    expect((await harness.delete.execute({ definition, key })).isOk()).toBe(true);
    expect((await harness.get.execute({ definition, key })).unwrap().isNone()).toBe(true);
  });

  it('a document larger than 400 KB resolves to WaldeValidationError and reaches no engine', async () => {
    const harness = makeHarness(everything());
    const definition = definitionOf(NotesStore);
    const result = await harness.put.execute({ definition, document: { id: 'big', blob: 'x'.repeat(STORE_DOCUMENT_MAX_BYTES) } });
    expect(result.unwrapErr()).toBeInstanceOf(WaldeValidationError);
    expect(harness.engineFactory.engines.get('notes')?.calls ?? []).toEqual([]);
  });

  it('a document that is not a plain object resolves to WaldeValidationError', async () => {
    const harness = makeHarness(everything());
    const definition = definitionOf(NotesStore);
    for (const document of [[], null, 'text', 42, undefined]) {
      expect((await harness.put.execute({ definition, document })).unwrapErr(), String(document)).toBeInstanceOf(WaldeValidationError);
    }
  });

  it('a document without the key attribute resolves to WaldeValidationError naming the key', async () => {
    const harness = makeHarness(everything());
    const definition = definitionOf(NotesStore);
    const result = await harness.put.execute({ definition, document: { title: 'no key' } });
    expect(result.unwrapErr()).toBeInstanceOf(WaldeValidationError);
    expect(result.unwrapErr().message).toContain('"id"');
    expect(harness.engineFactory.engines.get('notes')?.calls ?? []).toEqual([]);
  });

  it('an empty, non-string or oversized key is a validation error, and a key of exactly 1,024 bytes is accepted', async () => {
    const harness = makeHarness(everything());
    const definition = definitionOf(NotesStore);
    for (const id of ['', 'x'.repeat(1025), 'é'.repeat(513), 42, null]) {
      const result = await harness.put.execute({ definition, document: { id } });
      expect(result.unwrapErr(), String(id).slice(0, 8)).toBeInstanceOf(WaldeValidationError);
      expect(result.unwrapErr().message).toContain('"id"');
    }
    expect(harness.engineFactory.engines.get('notes')?.calls ?? []).toEqual([]);

    expect((await harness.put.execute({ definition, document: { id: 'a'.repeat(1024) } })).isOk()).toBe(true);
    expect(harness.engineFactory.engines.get('notes')?.items.has('a'.repeat(1024))).toBe(true);
  });

  it('an engine failure resolves to the error the engine answered', async () => {
    const harness = makeHarness(everything());
    const definition = definitionOf(NotesStore);
    const engine = new FakeStoreEngine();
    engine.failure = new Error('table is being deleted');
    harness.engineFactory.engines.set('notes', engine);

    const result = await harness.put.execute({ definition, document: { id: 'a' } });
    expect(result.unwrapErr().message).toBe('engine failed: table is being deleted');
  });

  it('a factory that cannot resolve the engine resolves to its error', async () => {
    const harness = makeHarness(everything());
    harness.engineFactory.refuseWith = new WaldeConfigurationError('WALDE_SITE_ID is not configured');
    const definition = definitionOf(NotesStore);
    const result = await harness.get.execute({ definition, key: definition.validateKey({ id: 'a' }) });
    expect(result.unwrapErr().message).toBe('WALDE_SITE_ID is not configured');
  });
});

describe('the three read cases over three versions', () => {
  const readWriteLeads = (): WaldeGrantSet => grantsOf(LeadsStore.grant().read().write(), ThrowingUpgradeStore.grant().read().write());

  function harnessWithStoredItem(attributes: StoreAttributes): ReturnType<typeof makeHarness> {
    const harness = makeHarness(readWriteLeads());
    const engine = new FakeStoreEngine();
    engine.items.set('ada@example.com', attributes);
    harness.engineFactory.engines.set('leads', engine);
    upgrades.length = 0;
    return harness;
  }

  async function readLeads(harness: ReturnType<typeof makeHarness>): Promise<Result<Option<unknown>, WaldeError>> {
    const definition = definitionOf(LeadsStore);
    return await harness.get.execute({ definition, key: definition.validateKey({ email: 'ada@example.com' }) });
  }

  it('a document of the current version runs no upgrade', async () => {
    const harness = harnessWithStoredItem({ email: 'ada@example.com', firstName: 'Ada', lastName: 'Lovelace', subscribedAt: 'x', [SCHEMA_VERSION_ATTRIBUTE]: '2026-12-05' });
    expect(valueOf((await readLeads(harness)).unwrap())).toEqual({ email: 'ada@example.com', firstName: 'Ada', lastName: 'Lovelace', subscribedAt: 'x' });
    expect(upgrades).toEqual([]);
  });

  it('a document of the middle version runs one upgrade', async () => {
    const harness = harnessWithStoredItem({ email: 'ada@example.com', name: 'Ada', [SCHEMA_VERSION_ATTRIBUTE]: '2026-11-01' });
    expect(valueOf((await readLeads(harness)).unwrap())).toEqual({ email: 'ada@example.com', firstName: 'Ada', lastName: '', subscribedAt: '' });
    expect(upgrades).toEqual(['2026-11-01']);
  });

  it('a document of the oldest version runs two upgrades, in order from the bottom', async () => {
    const harness = harnessWithStoredItem({ email: 'ada@example.com', fullName: 'Ada Lovelace', [SCHEMA_VERSION_ATTRIBUTE]: '2026-10-01' });
    expect(valueOf((await readLeads(harness)).unwrap())).toEqual({ email: 'ada@example.com', firstName: 'Ada Lovelace', lastName: '', subscribedAt: '' });
    expect(upgrades).toEqual(['2026-10-01', '2026-11-01']);
  });

  it('a document of a listed version that its schema refuses is a schema error naming the version and the key', async () => {
    const harness = harnessWithStoredItem({ email: 'ada@example.com', [SCHEMA_VERSION_ATTRIBUTE]: '2026-11-01' });
    const error = (await readLeads(harness)).unwrapErr() as WaldeStoreSchemaError;
    expect(error).toBeInstanceOf(WaldeStoreSchemaError);
    expect(error.message).toContain('Store "leads"');
    expect(error.message).toContain('"ada@example.com"');
    expect(error.message).toContain('"2026-11-01"');
    expect(error.message).toMatch(/name \(/);
    expect(upgrades).toEqual([]);
  });

  it('a legacy document that only the oldest schema accepts is upgraded from that version', async () => {
    const harness = harnessWithStoredItem({ email: 'ada@example.com', fullName: 'Ada Lovelace' });
    expect(valueOf((await readLeads(harness)).unwrap())).toEqual({ email: 'ada@example.com', firstName: 'Ada Lovelace', lastName: '', subscribedAt: '' });
    expect(upgrades).toEqual(['2026-10-01', '2026-11-01']);
  });

  it('a legacy document is tried from the oldest upward: the oldest schema that accepts it wins', async () => {
    const harness = harnessWithStoredItem({ email: 'ada@example.com', name: 'Ada' });
    expect(valueOf((await readLeads(harness)).unwrap())).toEqual({ email: 'ada@example.com', firstName: 'Ada', lastName: '', subscribedAt: '' });
    expect(upgrades).toEqual(['2026-11-01']);
  });

  it('a legacy document no version accepts is a schema error naming the key', async () => {
    const harness = harnessWithStoredItem({ email: 'ada@example.com', nothing: true });
    const error = (await readLeads(harness)).unwrapErr() as WaldeStoreSchemaError;
    expect(error.message).toContain('Store "leads"');
    expect(error.message).toContain('"ada@example.com"');
    expect(error.message).toContain('none of the declared versions accepts it');
    expect(error.details).toMatchObject({ legacy: true });
  });

  it('an upgrade that throws is a schema error naming the version and the key', async () => {
    const harness = makeHarness(readWriteLeads());
    const engine = new FakeStoreEngine();
    engine.items.set('a', { id: 'a', name: 'Ada', [SCHEMA_VERSION_ATTRIBUTE]: '2026-11-01' });
    harness.engineFactory.engines.set('throwing-upgrade', engine);
    const definition = definitionOf(ThrowingUpgradeStore);
    const error = (await harness.get.execute({ definition, key: definition.validateKey({ id: 'a' }) })).unwrapErr() as WaldeStoreSchemaError;
    expect(error).toBeInstanceOf(WaldeStoreSchemaError);
    expect(error.message).toContain('Store "throwing-upgrade"');
    expect(error.message).toContain('"2026-11-01"');
    expect(error.message).toContain('cannot move a name into a title');
  });

  it('an unknown stored version is a schema error naming the version and the key', async () => {
    const harness = harnessWithStoredItem({ email: 'ada@example.com', firstName: 'x', [SCHEMA_VERSION_ATTRIBUTE]: '2027-01-01' });
    const error = (await readLeads(harness)).unwrapErr() as WaldeStoreSchemaError;
    expect(error).toBeInstanceOf(WaldeStoreSchemaError);
    expect(error.message).toContain('"2027-01-01"');
    expect(error.message).toContain('"ada@example.com"');
    expect(error.message).toContain('"2026-12-05", "2026-11-01", "2026-10-01"');
    expect(error.details).toMatchObject({ schemaVersion: '2027-01-01' });
  });

  it('the store page applies the same rules to every item', async () => {
    const harness = makeHarness(readWriteLeads());
    const engine = new FakeStoreEngine();
    engine.items.set('current@example.com', { email: 'current@example.com', firstName: 'C', lastName: '', subscribedAt: '', [SCHEMA_VERSION_ATTRIBUTE]: '2026-12-05' });
    engine.items.set('old@example.com', { email: 'old@example.com', name: 'O', [SCHEMA_VERSION_ATTRIBUTE]: '2026-11-01' });
    harness.engineFactory.engines.set('leads', engine);
    const page = await harness.scan.execute({ definition: definitionOf(LeadsStore), scan: {} });
    expect(page.unwrap().items).toEqual([
      { email: 'current@example.com', firstName: 'C', lastName: '', subscribedAt: '' },
      { email: 'old@example.com', firstName: 'O', lastName: '', subscribedAt: '' },
    ]);
  });

  it('one invalid item fails the page with its key named', async () => {
    const harness = makeHarness(readWriteLeads());
    const engine = new FakeStoreEngine();
    engine.items.set('good@example.com', { email: 'good@example.com', firstName: 'G', lastName: '', subscribedAt: '', [SCHEMA_VERSION_ATTRIBUTE]: '2026-12-05' });
    engine.items.set('bad@example.com', { email: 'bad@example.com', [SCHEMA_VERSION_ATTRIBUTE]: '2026-12-05' });
    harness.engineFactory.engines.set('leads', engine);
    const error = (await harness.scan.execute({ definition: definitionOf(LeadsStore), scan: {} })).unwrapErr() as WaldeStoreSchemaError;
    expect(error.message).toContain('"bad@example.com"');
    expect(error.message).not.toContain('"good@example.com"');
  });

  it('an item without a string key attribute fails the page', async () => {
    const harness = makeHarness(readWriteLeads());
    const engine = new FakeStoreEngine();
    engine.items.set('x', { firstName: 'G' });
    harness.engineFactory.engines.set('leads', engine);
    const error = (await harness.scan.execute({ definition: definitionOf(LeadsStore), scan: {} })).unwrapErr();
    expect(error).toBeInstanceOf(WaldeStoreSchemaError);
    expect(error.message).toContain('"email"');
  });

  it('passes the limit and the cursor to the engine and returns the next cursor', async () => {
    const harness = makeHarness(grantsOf(NotesStore.grant().read().write()));
    const engine = new FakeStoreEngine();
    for (const id of ['a', 'b', 'c']) {
      engine.items.set(id, { id, title: id });
    }
    harness.engineFactory.engines.set('notes', engine);
    const definition = definitionOf(NotesStore);
    const page = await harness.scan.execute({ definition, scan: { limit: 2 } });
    expect(page.unwrap()).toEqual({ items: [{ id: 'a', title: 'a' }, { id: 'b', title: 'b' }], nextCursor: 'next' });
    expect(engine.scanCalls).toEqual([{ limit: 2 }]);
    expect((await harness.scan.execute({ definition, scan: { cursor: 'next' } })).unwrap()).toEqual({
      items: [{ id: 'a', title: 'a' }, { id: 'b', title: 'b' }, { id: 'c', title: 'c' }],
      nextCursor: '',
    });
    expect(engine.scanCalls[1]).toEqual({ cursor: 'next' });
  });
});

describe('the ANY path', () => {
  const notesReadWrite = (): WaldeGrantSet => grantsOf(NotesStore.grant().read().write());

  it('validates nothing and writes no schemaVersion: the attribute is an ordinary one there', async () => {
    const harness = makeHarness(notesReadWrite());
    const definition = definitionOf(NotesStore);
    const document = { id: 'a', anything: { nested: [1, true] }, [SCHEMA_VERSION_ATTRIBUTE]: '2020-01-01' };
    expect((await harness.put.execute({ definition, document })).isOk()).toBe(true);
    expect(harness.engineFactory.engines.get('notes')?.items.get('a')).toEqual(document);
  });

  it('interprets nothing on a read', async () => {
    const harness = makeHarness(notesReadWrite());
    const engine = new FakeStoreEngine();
    engine.items.set('a', { id: 'a', whatever: true, [SCHEMA_VERSION_ATTRIBUTE]: 'anything' });
    harness.engineFactory.engines.set('notes', engine);
    const definition = definitionOf(NotesStore);
    const found = (await harness.get.execute({ definition, key: definition.validateKey({ id: 'a' }) })).unwrap();
    expect(valueOf(found)).toEqual({ id: 'a', whatever: true, [SCHEMA_VERSION_ATTRIBUTE]: 'anything' });
  });
});

describe('StoreDefinition.validateWrite in isolation', () => {
  it('lists at most ten issues and counts the rest', () => {
    const definition = definitionOf(LeadsStore);
    const error = definition.validateWrite({}).unwrapErr() as WaldeStoreSchemaError;
    expect(error.details?.issues).toHaveLength(4);
    expect(error.message).not.toContain('+');

    class Wide20261205 extends WaldeStoreVersion {
      static readonly schemaVersion = '2026-12-05';
      static readonly schema = z.strictObject(Object.fromEntries(Array.from({ length: 14 }, (_, index) => [`field${index}`, z.string()])));
    }
    class WideStore extends WaldeStore {
      static readonly schema = WaldeStore.versions(Wide20261205);
    }
    const wide = definitionOf(WideStore).validateWrite({}).unwrapErr() as WaldeStoreSchemaError;
    expect(wide.details?.issues).toHaveLength(10);
    expect(wide.message).toContain('+4 more issues');
  });

  it('refuses a document that does not serialize to JSON', () => {
    const definition = definitionOf(NotesStore);
    const circular: Record<string, unknown> = { id: 'loop' };
    circular.self = circular;
    expect(definition.validateWrite(circular).unwrapErr()).toBeInstanceOf(WaldeValidationError);
  });

  it('accepts bigint attributes, which DynamoDB stores as Numbers exact to 38 digits', () => {
    const definition = definitionOf(NotesStore);
    expect(definition.validateWrite({ id: 'big', n: 10n ** 30n }).unwrap()).toEqual({ id: 'big', n: 10n ** 30n });
  });

  it('a document of exactly the limit is accepted and one byte more is refused', () => {
    const definition = definitionOf(NotesStore);
    // `{"id":"a","blob":""}` is 20 bytes; the blob fills the rest.
    const filler = STORE_DOCUMENT_MAX_BYTES - 20;
    expect(definition.validateWrite({ id: 'a', blob: 'x'.repeat(filler) }).isOk()).toBe(true);
    const refused = definition.validateWrite({ id: 'a', blob: 'x'.repeat(filler + 1) }).unwrapErr();
    expect(refused).toBeInstanceOf(WaldeValidationError);
    expect(refused.message).toContain(String(STORE_DOCUMENT_MAX_BYTES + 1));
  });
});
