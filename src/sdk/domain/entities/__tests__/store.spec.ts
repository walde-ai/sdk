import { describe, expect, it } from 'vitest';

import { WaldeConfigurationError } from '@/sdk/domain/errors';
import { WaldeStore } from '../store';
import { WaldeStoreVersion } from '../store-version';

class EmptyStore extends WaldeStore {}

class OverrideStore extends WaldeStore {
  static readonly partitionKey = 'email';
  static readonly terminationProtection = WaldeStore.TERMINATION_PROTECTION_DISABLED;
}

describe('WaldeStore', () => {
  it('exposes the constants the authoring surface names and none for access modes', () => {
    expect(WaldeStore.TERMINATION_PROTECTION_ENABLED).toBe(true);
    expect(WaldeStore.TERMINATION_PROTECTION_DISABLED).toBe(false);
    expect(typeof WaldeStore.ANY).toBe('symbol');
    expect('OPEN' in WaldeStore).toBe(false);
    expect('RESTRICTED' in WaldeStore).toBe(false);
  });

  it('gives an empty subclass the safe defaults', () => {
    expect(EmptyStore.partitionKey).toBe('id');
    expect(EmptyStore.terminationProtection).toBe(WaldeStore.TERMINATION_PROTECTION_ENABLED);
    expect(EmptyStore.schema).toBe(WaldeStore.ANY);
    expect('read' in EmptyStore).toBe(false);
    expect('write' in EmptyStore).toBe(false);
  });

  it('lets a subclass override a setting with a literal', () => {
    expect(OverrideStore.partitionKey).toBe('email');
    expect(OverrideStore.terminationProtection).toBe(WaldeStore.TERMINATION_PROTECTION_DISABLED);
    // A setting the subclass leaves alone keeps the default.
    expect(OverrideStore.schema).toBe(WaldeStore.ANY);
  });

  it('does not treat the base class itself as a store', () => {
    expect(WaldeStore.prototype instanceof WaldeStore).toBe(false);
    expect(EmptyStore.prototype instanceof WaldeStore).toBe(true);
  });

  it('starts a grant with no capability through grant()', () => {
    const grant = EmptyStore.grant();
    expect(grant.kind).toBe('store');
    expect(grant.resource).toBe(EmptyStore);
    expect(grant.capabilities).toEqual([]);
    expect(Object.isFrozen(grant)).toBe(true);
    expect(Object.isFrozen(grant.capabilities)).toBe(true);
  });

  it('builds a new frozen grant per capability call, in canonical order and without repeats', () => {
    const read = EmptyStore.grant().read();
    expect(read.capabilities).toEqual(['read']);
    const readWrite = read.write();
    expect(readWrite.capabilities).toEqual(['read', 'write']);
    // The grant it started from is untouched.
    expect(read.capabilities).toEqual(['read']);
    // Canonical order holds whatever the call order.
    expect(EmptyStore.grant().write().read().capabilities).toEqual(['read', 'write']);
    // A repeated capability is de-duplicated.
    expect(EmptyStore.grant().read().write().read().capabilities).toEqual(['read', 'write']);
    expect(Object.isFrozen(readWrite)).toBe(true);
  });

  it('does not accept a capability the store kind does not offer', () => {
    expect('update' in EmptyStore.grant()).toBe(false);
  });
});

describe('WaldeStoreVersion', () => {
  class UnannotatedVersion extends WaldeStoreVersion {}

  it('initializes its two settings to values the reader refuses', () => {
    expect(WaldeStoreVersion.schemaVersion).toBe('');
    const parsed = WaldeStoreVersion.schema.safeParse({});
    expect(parsed.success).toBe(false);
    expect(UnannotatedVersion.schemaVersion).toBe('');
    expect(UnannotatedVersion.schema.safeParse({ anything: true }).success).toBe(false);
  });

  it('declares no upgrade, so a version class adds its own', () => {
    expect(Object.prototype.hasOwnProperty.call(WaldeStoreVersion, 'upgrade')).toBe(false);
    expect('upgrade' in WaldeStoreVersion).toBe(false);
  });

  it('refuses a non-object input without throwing', () => {
    expect(WaldeStoreVersion.schema.safeParse(undefined).success).toBe(false);
    expect(WaldeStoreVersion.schema.safeParse(null).success).toBe(false);
  });
});

describe('WaldeStore error naming', () => {
  it('is a WaldeConfigurationError the push surfaces', () => {
    const error = new WaldeConfigurationError('Store file leads.ts breaks rule 1');
    expect(error).toBeInstanceOf(WaldeConfigurationError);
    expect(error.message).toContain('leads.ts');
  });
});
