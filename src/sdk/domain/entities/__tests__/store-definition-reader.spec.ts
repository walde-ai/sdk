import { describe, expect, it } from 'vitest';

import { WaldeConfigurationError, WaldeStoreAccessError, WaldeValidationError } from '@/sdk/domain/errors';
import { WaldeStore } from '../store';
import { StoreDefinitionReader } from '../store-definition-reader';
import { WaldeStoreVersion } from '../store-version';

function acceptingSchema(): { safeParse(input: unknown): { success: boolean; data?: unknown } } {
  return Object.freeze({
    safeParse: (input: unknown): { success: boolean; data?: unknown } => ({ success: true, data: input }),
  });
}

class Lead20261205 extends WaldeStoreVersion {
  static readonly schemaVersion = '2026-12-05';
  static readonly schema = acceptingSchema();
}

class Lead20261101 extends WaldeStoreVersion {
  static readonly schemaVersion = '2026-11-01';
  static readonly schema = acceptingSchema();

  static upgrade(document: unknown): unknown {
    return document;
  }
}

class LeadsStore extends WaldeStore {}

class VersionedLeadsStore extends WaldeStore {
  static readonly schema = WaldeStore.versions(Lead20261205, Lead20261101);
}

class ContactsStore extends WaldeStore {
  static readonly partitionKey = 'email';
  static readonly terminationProtection = WaldeStore.TERMINATION_PROTECTION_DISABLED;
}

const STORES = '/project/dev/cloud/src/stores';

/**
 * A store module whose class is named after its file (`orders.ts` exporting
 * `OrdersStore`), with the given static settings assigned on top of the
 * defaults. The class is declared inside the helper so it never shadows
 * another declaration: a bundler renames a shadowed class, and the reader
 * reads the class's own name.
 */
function ordersStoreWithSettings(settings: Record<string, unknown>): typeof WaldeStore {
  class OrdersStore extends WaldeStore {}
  Object.assign(OrdersStore, settings);
  return OrdersStore;
}

/**
 * Read the module `ordersStoreWithSettings` builds, the way the push reads a
 * store file. The returned function throws when the settings break a rule.
 */
function readOrdersStoreWith(settings: Record<string, unknown>): () => unknown {
  const namespace: Record<string, unknown> = { OrdersStore: ordersStoreWithSettings(settings) };
  return (): unknown => new StoreDefinitionReader().fromModule(namespace, `${STORES}/orders.ts`);
}

describe('StoreDefinitionReader.fromModule', () => {
  const reader = new StoreDefinitionReader();

  it('reads the store class among the version classes and constants a file exports', () => {
    const definition = reader.fromModule(
      { VersionedLeadsStore, Lead20261205, Lead20261101, LEAD_LIMIT: 10 },
      `${STORES}/versioned-leads.ts`
    );

    expect(definition.name).toBe('versioned-leads');
    expect(definition.partitionKey).toBe('id');
    expect(definition.terminationProtection).toBe(true);
    expect(definition.versions).toEqual([Lead20261205, Lead20261101]);
  });

  it('keeps the ANY marker for a store that declares no schema', () => {
    const definition = reader.fromModule({ LeadsStore }, `${STORES}/leads.ts`);
    expect(definition.versions).toBe(WaldeStore.ANY);
  });

  it('derives the store name from the file stem, in kebab case', () => {
    class ContactRequestsStore extends WaldeStore {}
    const definition = reader.fromModule({ ContactRequestsStore }, `${STORES}/contact-requests.ts`);
    expect(definition.name).toBe('contact-requests');
  });

  it('reads the settings a store overrides', () => {
    const definition = reader.fromModule({ ContactsStore }, `${STORES}/contacts.ts`);
    expect(definition.partitionKey).toBe('email');
    expect(definition.terminationProtection).toBe(false);
  });

  it('refuses a file that exports no store class, naming the file and rule 1', () => {
    const attempt = (): unknown => reader.fromModule({ Lead20261205 }, `${STORES}/leads.ts`);
    expect(attempt).toThrow(WaldeConfigurationError);
    expect(attempt).toThrow(/leads\.ts/);
    expect(attempt).toThrow(/rule 1/);
  });

  it('refuses a file that exports two store classes, naming rule 1', () => {
    class OtherStore extends WaldeStore {}
    const attempt = (): unknown => reader.fromModule({ LeadsStore, OtherStore }, `${STORES}/leads.ts`);
    expect(attempt).toThrow(/rule 1/);
    expect(attempt).toThrow(/exactly one/);
  });

  it('refuses a store class exported as the default export, naming rule 1', () => {
    const attempt = (): unknown => reader.fromModule({ default: LeadsStore }, `${STORES}/leads.ts`);
    expect(attempt).toThrow(/rule 1/);
    expect(attempt).toThrow(/default export/);
  });

  it('refuses a store class whose name is not the PascalCase file name followed by Store, naming rule 2', () => {
    class ContactRequestStore extends WaldeStore {}
    const attempt = (): unknown => reader.fromModule({ ContactRequestStore }, `${STORES}/contact-requests.ts`);
    expect(attempt).toThrow(/rule 2/);
    expect(attempt).toThrow(/ContactRequestsStore/);
    expect(attempt).toThrow(/contact-requests/);
  });

  it('refuses a file name outside the store name pattern', () => {
    class UpperStore extends WaldeStore {}
    const attempt = (): unknown => reader.fromModule({ UpperStore }, `${STORES}/Upper.ts`);
    expect(attempt).toThrow(WaldeConfigurationError);
    expect(attempt).toThrow(/Upper\.ts/);
    expect((): unknown => reader.fromModule({ LeadsStore }, `${STORES}/-leads.ts`)).toThrow(WaldeConfigurationError);
    expect((): unknown => reader.fromModule({ LeadsStore }, `${STORES}/leads-.ts`)).toThrow(WaldeConfigurationError);
    expect((): unknown => reader.fromModule({ LeadsStore }, `${STORES}/leads.tsx`)).toThrow(WaldeConfigurationError);
    expect((): unknown => reader.fromModule({ LeadsStore }, `${STORES}/${'a'.repeat(61)}.ts`)).toThrow(WaldeConfigurationError);
  });

  describe('each broken setting', () => {
    it('refuses a partition key that is not a string of one to sixty-four identifier characters, naming rule 3', () => {
      for (const partitionKey of ['', '1abc', 'user-id', 'a'.repeat(65), 'with space', 42, undefined]) {
        const attempt = readOrdersStoreWith({ partitionKey });
        expect(attempt, String(partitionKey)).toThrow(/rule 3/);
        expect(attempt, String(partitionKey)).toThrow(/partitionKey/);
        expect(attempt, String(partitionKey)).toThrow(/orders\.ts/);
      }
    });

    it('accepts a partition key that starts with an underscore and uses digits', () => {
      expect(readOrdersStoreWith({ partitionKey: '_customer_2' })()).toEqual(
        expect.objectContaining({ partitionKey: '_customer_2', name: 'orders' })
      );
    });

    it('refuses `schemaVersion` as the partition key of a store that declares schemas', () => {
      const attempt = readOrdersStoreWith({ partitionKey: 'schemaVersion', schema: WaldeStore.versions(Lead20261205) });
      expect(attempt).toThrow(/rule 3/);
      expect(attempt).toThrow(/schemaVersion/);
    });

    it('accepts `schemaVersion` as the partition key of a store without schemas', () => {
      expect(readOrdersStoreWith({ partitionKey: 'schemaVersion' })()).toEqual(
        expect.objectContaining({ partitionKey: 'schemaVersion' })
      );
    });

    it('refuses a read or write setting, whatever its value, naming rule 4 and the grant to use', () => {
      for (const setting of ['read', 'write']) {
        for (const value of ['open', 'restricted', 'OPEN', true, undefined]) {
          const attempt = readOrdersStoreWith({ [setting]: value });
          expect(attempt, `${setting}=${String(value)}`).toThrow(/rule 4/);
          expect(attempt, `${setting}=${String(value)}`).toThrow(setting);
          expect(attempt, `${setting}=${String(value)}`).toThrow(/OrdersStore\.grant\(\)/);
        }
      }
    });

    it('refuses a read or write setting an intermediate base class declares below WaldeStore, naming the concrete class', () => {
      class BaseWithRead extends WaldeStore {
        static readonly read = 'open';
      }
      class OrdersStore extends BaseWithRead {}
      const attempt = (): unknown => reader.fromModule({ OrdersStore }, `${STORES}/orders.ts`);
      expect(attempt).toThrow(/rule 4/);
      expect(attempt).toThrow(/static "read"/);
      expect(attempt).toThrow(/OrdersStore\.grant\(\)/);
    });

    it('refuses a termination protection outside the two constants, naming rule 5', () => {
      for (const value of ['enabled', 1, null, undefined]) {
        const attempt = readOrdersStoreWith({ terminationProtection: value });
        expect(attempt, String(value)).toThrow(/rule 5/);
        expect(attempt, String(value)).toThrow(/terminationProtection/);
      }
    });

    it('refuses a schema that is neither ANY nor a version list, naming rule 6', () => {
      for (const value of [[], 'any', { schemaVersion: '2026-12-05' }, undefined]) {
        const attempt = readOrdersStoreWith({ schema: value });
        expect(attempt, JSON.stringify(value)).toThrow(/rule 6/);
        expect(attempt, JSON.stringify(value)).toThrow(/schema/);
      }
    });

    it('refuses a version list holding something that is not a version class, naming rule 6', () => {
      const attempt = readOrdersStoreWith({ schema: [Lead20261205, LeadsStore] });
      expect(attempt).toThrow(/rule 6/);
      expect(attempt).toThrow(/WaldeStoreVersion/);
    });

    it('refuses a version list with an empty schemaVersion, naming rule 6', () => {
      class Nameless extends WaldeStoreVersion {
        static readonly schemaVersion = '';
        static readonly schema = acceptingSchema();
      }
      const attempt = readOrdersStoreWith({ schema: [Nameless] });
      expect(attempt).toThrow(/rule 6/);
      expect(attempt).toThrow(/schemaVersion/);
    });

    it('refuses a hand-written version list that bypasses WaldeStore.versions', () => {
      // Lead20261101 carries an upgrade although it is listed first.
      const attempt = readOrdersStoreWith({ schema: [Lead20261101] });
      expect(attempt).toThrow(/rule 6/);
      expect(attempt).toThrow(/upgrade/);
    });
  });
});

describe('StoreDefinitionReader.fromClass', () => {
  const reader = new StoreDefinitionReader();

  it('derives the store name from the class name by removing Store and writing kebab case', () => {
    class ContactRequestsStore extends WaldeStore {}
    expect(reader.fromClass(LeadsStore).name).toBe('leads');
    expect(reader.fromClass(ContactRequestsStore).name).toBe('contact-requests');
    expect(reader.fromClass(VersionedLeadsStore).versions).toEqual([Lead20261205, Lead20261101]);
  });

  it('refuses an argument that is not a store class, naming it', () => {
    class NotAStore {}
    for (const argument of [NotAStore, WaldeStore, {}, undefined, () => undefined]) {
      const attempt = (): unknown => reader.fromClass(argument);
      expect(attempt, typeof argument).toThrow(WaldeConfigurationError);
      expect(attempt, typeof argument).toThrow(/this\.cloud\(\)\.store/);
    }
  });

  it('refuses a class whose name does not end in Store', () => {
    class Leads extends WaldeStore {}
    expect((): unknown => reader.fromClass(Leads)).toThrow(/Leads/);
  });

  it('refuses a class that derives a store name outside the pattern', () => {
    class Store extends WaldeStore {}
    expect((): unknown => reader.fromClass(Store)).toThrow(WaldeConfigurationError);
  });

  it('checks the settings of the class, naming the class and the rule', () => {
    class PublicStore extends WaldeStore {
      static readonly write = 'open';
    }
    const attempt = (): unknown => reader.fromClass(PublicStore);
    expect(attempt).toThrow(/rule 4/);
    expect(attempt).toThrow(/write/);
    expect(attempt).toThrow(/PublicStore/);
  });
});

describe('StoreDefinition.validateKey', () => {
  const reader = new StoreDefinitionReader();

  it('accepts an object with exactly the partition key and returns the key pair', () => {
    const definition = reader.fromClass(LeadsStore);
    expect(definition.validateKey({ id: 'abc' })).toEqual({ name: 'id', value: 'abc' });
  });

  it('names the store and the problem on every key violation', () => {
    const definition = reader.fromClass(ContactsStore);
    expect(definition.validateKey({ email: 'ada@example.com' })).toEqual({ name: 'email', value: 'ada@example.com' });
    const violations: unknown[] = [
      { id: 'abc' },
      { email: '' },
      { email: 42 },
      { email: 'a', extra: 'b' },
      {},
      'email@x',
      null,
      undefined,
      ['email'],
      { email: 'é'.repeat(513) },
    ];
    for (const key of violations) {
      const attempt = (): unknown => definition.validateKey(key);
      expect(attempt, JSON.stringify(key)).toThrow(WaldeValidationError);
      expect(attempt, JSON.stringify(key)).toThrow(/Store "contacts"/);
    }
  });

  it('accepts a key of exactly 1,024 UTF-8 bytes', () => {
    const definition = reader.fromClass(LeadsStore);
    expect(definition.validateKey({ id: 'a'.repeat(1024) }).value).toHaveLength(1024);
    expect(definition.validateKey({ id: 'é'.repeat(512) }).value).toHaveLength(512);
  });
});
