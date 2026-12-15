import { describe, expect, it } from 'vitest';

import { WaldeApi } from '@/sdk/domain/entities/api';
import { WaldeConfigurationError } from '@/sdk/domain/errors';
import { WaldeStore } from '@/sdk/domain/entities/store';
import { readApiPermissions } from '../cloud/read-api-permissions';

const alwaysValid = { safeParse: (input: unknown): { success: true; data: unknown } => ({ success: true, data: input }) };

class LeadsStore extends WaldeStore {}
class NotesStore extends WaldeStore {}

class GrantingApi extends WaldeApi<undefined, void> {
  readonly inputSchema = alwaysValid;
  readonly permissions = [NotesStore.grant().read(), LeadsStore.grant().read().write()];

  async handler(): Promise<void> {}
}

describe('readApiPermissions', () => {
  it('returns one merged, sorted entry per granted store', () => {
    const entries = readApiPermissions(new GrantingApi());
    expect(entries).toEqual([
      { kind: 'store', name: 'leads', capabilities: ['read', 'write'] },
      { kind: 'store', name: 'notes', capabilities: ['read'] },
    ]);
    expect(Object.isFrozen(entries[0])).toBe(true);
    expect(Object.isFrozen(entries[0].capabilities)).toBe(true);
  });

  it('grants nothing for a duck-typed handler that never extended WaldeApi', () => {
    class PlainHandler {
      readonly inputSchema = alwaysValid;

      async handler(): Promise<void> {}
    }
    expect(readApiPermissions(new PlainHandler() as unknown as WaldeApi<unknown, unknown>)).toEqual([]);
  });

  it('grants nothing for a handler that declares no permissions', () => {
    class SilentApi extends WaldeApi<undefined, void> {
      readonly inputSchema = alwaysValid;

      async handler(): Promise<void> {}
    }
    expect(readApiPermissions(new SilentApi())).toEqual([]);
  });

  it('refuses a handler that still carries a stores member, naming the handler', () => {
    class LegacyApi extends WaldeApi<undefined, void> {
      readonly inputSchema = alwaysValid;
      readonly stores = [{ store: LeadsStore, access: 'read-write' }];

      async handler(): Promise<void> {}
    }
    const attempt = (): unknown => readApiPermissions(new LegacyApi());
    expect(attempt).toThrow(WaldeConfigurationError);
    expect(attempt).toThrow(
      'The Cloud API handler LegacyApi declares "stores", which the SDK no longer reads. Delete it and declare readonly permissions instead. Replace it with: readonly permissions = [LeadsStore.grant().read().write()];',
    );
  });

  it('refuses a stores member with no exact replacement when the array holds anything else', () => {
    class OddLegacyApi extends WaldeApi<undefined, void> {
      readonly inputSchema = alwaysValid;
      readonly stores = [{ access: 'read' }, 'UseStore(LeadsStore, UseStore.READ)'];

      async handler(): Promise<void> {}
    }
    const attempt = (): unknown => readApiPermissions(new OddLegacyApi());
    expect(attempt).toThrow(WaldeConfigurationError);
    expect(attempt).toThrow('The Cloud API handler OddLegacyApi declares "stores", which the SDK no longer reads. Delete it and declare readonly permissions instead.');
    expect(attempt).not.toThrow('Replace it with:');
  });

  it('refuses an invalid permissions value, naming the handler', () => {
    class BrokenApi extends WaldeApi<undefined, void> {
      readonly inputSchema = alwaysValid;
      readonly permissions = [LeadsStore];

      async handler(): Promise<void> {}
    }
    expect((): unknown => readApiPermissions(new BrokenApi())).toThrow(WaldeConfigurationError);
    expect((): unknown => readApiPermissions(new BrokenApi())).toThrow('The Cloud API handler BrokenApi has an invalid entry in "permissions"');
  });

  it('translates every legacy access constant', () => {
    const cases: Array<[unknown, string]> = [
      ['read', 'LeadsStore.grant().read()'],
      ['write', 'LeadsStore.grant().write()'],
      ['read-write', 'LeadsStore.grant().read().write()'],
    ];
    for (const [access, grant] of cases) {
      const handler = { constructor: { name: 'LegacyApi' }, stores: [{ store: LeadsStore, access }] } as unknown as WaldeApi<unknown, unknown>;
      const attempt = (): unknown => readApiPermissions(handler);
      expect(attempt).toThrow(WaldeConfigurationError);
      expect(attempt).toThrow(`readonly permissions = [${grant}];`);
    }
  });
});
